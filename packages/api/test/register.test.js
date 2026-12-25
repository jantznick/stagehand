// The findings register. Every finding in here is made up.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';

process.env.IMPORT_REFUSE = 'secret-lab, other';
const { agentAt, app, grant, makeOrganization, makeUser, prisma, reset, signIn } = await import('./helpers.js');
const { addDays, toDate, today } = await import('../src/register/model.js');
const { dependabotRecord, snykRecord } = await import('../src/utils/findings.js');
const { takeScan } = await import('../src/register/intake.js');

const WHY = 'Read the code: this path is never used.';
let one; let two; let admin; let editor; let bot;

const finding = (id, extra = {}) => ({
  id, source: 'deps', target: 'shop', rule: 'CVE-2030-0001', severity: 'HIGH', title: 'Made-up hole in left-widget', package: 'left-widget', version: '1.0.0',
  file: 'package-lock.json', dev_only: false, watch: '1.0.0', verdict: 'untriaged', first_seen: '2030-01-01', last_seen: '2030-01-01', status: 'open', ...extra,
});
const judged = (id, extra = {}) => finding(id, {
  verdict: 'mitigated', why: WHY, decided_by: 'scanner agent', decided_at: today(), judged_watch: '1.0.0', recheck: '', ticket: null, by_rule: null, due: null, ...extra,
});
const file = (findings, rules = []) => ({ version: 1, findings, rules });
const rule = (name, extra = {}) => ({ name, verdict: 'not-reachable', why: 'Made-up reason that is long enough.', by: 'scanner agent', match: { package: '^left-' }, ticket: null, at: today(), ...extra });

const program = (scopes, hostname = 'one') => {
  let token;
  const call = (method, url) => request(app)[method](`/api/v1${url}`).set('X-Forwarded-Host', `${hostname}.example.test`).set('Authorization', `Bearer ${token}`);
  return { ready: async () => { token = (await admin.post('/api/v1/tokens').send({ name: 'scanner agent', scopes })).body.token; }, call, token: () => token };
};
const send = async (body, status = 200) => {
  const res = await bot.call('post', '/import/register').send(body);
  assert.equal(res.status, status, JSON.stringify(res.body));
  return res.body;
};
const get = async (url, who = admin) => (await who.get(`/api/v1${url}`)).body;
const judge = (body, who = admin) => who.post('/api/v1/verdicts').send({ why: WHY, ...body });
const issues = async (q = '') => (await get(`/issues${q}`)).issues;

before(async () => {
  await reset();
  one = await makeOrganization('one');
  two = await makeOrganization('two');
  const people = [await makeUser(), await makeUser()];
  await grant(people[0].id, 'organization', one.organization.id, one.roleIds.Admin);
  await grant(people[1].id, 'organization', one.organization.id, one.roleIds.Editor);
  admin = await signIn(people[0], 'one');
  editor = await signIn(people[1], 'one');
  bot = program(['read', 'judge', 'import']);
  await bot.ready();
});
beforeEach(async () => {
  await prisma.asset.deleteMany();
  await prisma.rule.deleteMany();
  await prisma.registerImport.deleteMany();
});
after(() => prisma.$disconnect());

test('import: totals match, unknown fields are kept, the same file twice changes nothing', async () => {
  const body = file([
    judged('a', { odd_field: { nested: [1, null] } }), finding('b', { file: 'web/package-lock.json' }),
    judged('c', { source: 'code', rule: 'no-eval', severity: 'CRITICAL', verdict: 'fix', due: addDays(today(), 1) }), finding('d', { target: 'image:shop-web', rule: 'openssl', status: 'gone', gone_at: '2030-01-02' }),
  ]);
  const first = await send(body);
  assert.deepEqual([first.new, first.refused, first.gone], [4, 0, 0]);
  const snapshot = async () => JSON.stringify([await prisma.finding.findMany({ orderBy: { id: 'asc' } }), await prisma.issue.findMany({ orderBy: { id: 'asc' } }), await prisma.verdict.findMany({ orderBy: { id: 'asc' } }), await prisma.rule.findMany()]);
  const once = await snapshot();
  assert.deepEqual(await send(body), { received: 4, refused: 0, new: 0, changed: 0, gone: 0, verdicts: 0, rules: 0 });
  assert.equal(await snapshot(), once);

  const total = await get('/summary');
  assert.deepEqual([total.open, total.gone, total.issues], [3, 1, 2]);
  assert.deepEqual(total.verdicts, { mitigated: 1, untriaged: 1, fix: 1 });
  assert.deepEqual(total.by_source, { deps: 2, code: 1 });
  assert.deepEqual(total.by_severity, { HIGH: 2, CRITICAL: 1 });

  const back = (await get('/export')).findings.find((f) => f.id === 'a');
  assert.deepEqual(back.odd_field, { nested: [1, null] });
  for (const [field, value] of Object.entries(body.findings[0])) assert.deepEqual(back[field], value, field);
});

test('import: a wrong file changes nothing at all', async () => {
  await send(file([finding('a')]));
  for (const wrong of [{ version: 2, findings: [] }, [], file([finding('b'), { id: 'c' }]), file([finding('b', { verdict: 'whatever' })]), file([judged('b', { why: '' })]),
    file([finding('b', { last_seen: 'soon' })]), file([finding('b')], [rule('r', { match: { package: '(' } })]), file([finding('b')], [rule('r', { why: 'short' })])]) {
    await send(wrong, 400);
  }
  assert.equal((await get('/summary')).open, 1);
  assert.equal(await prisma.rule.count(), 0);
});

test('import: names on the refuse list never come in, however they are written', async () => {
  const result = await send(file([finding('a'), ...['secret-lab', 'image:Secret_Lab-web', 'local:/srv/secret lab', '/srv/clones/secret-lab/.env'].map((target, i) => finding(`s${i}`, { target }))]));
  assert.deepEqual([result.new, result.refused], [1, 4]);
  assert.equal(await prisma.asset.count(), 1);
});

test('import: only a source that is in the file can close findings, and they can come back', async () => {
  await send(file([finding('a'), judged('b', { rule: 'CVE-2030-0002', verdict: 'fix' }), finding('c', { source: 'code', rule: 'no-eval' })]));
  assert.equal((await send(file([finding('a')]))).gone, 1);
  const total = await get('/summary');
  assert.deepEqual(total.by_source, { deps: 1, code: 1 });
  assert.equal((await send(file([]))).gone, 0);

  await send(file([finding('a'), judged('b', { rule: 'CVE-2030-0002', verdict: 'fix' })]));
  assert.match((await issues('?recheck=1'))[0].recheck, /came back/);
});

test('grouping: one CVE in one asset is judged once, everything else on its own', async () => {
  await send(file([
    finding('a'), finding('b', { file: 'web/package-lock.json' }), finding('c', { target: 'image:shop' }), finding('d', { rule: 'CVE-2030-0002' }),
    finding('e', { source: 'code', rule: 'no-eval', file: 'a.js' }), finding('f', { source: 'code', rule: 'no-eval', file: 'b.js' }),
  ]));
  const all = await issues();
  assert.equal(all.length, 5);
  const both = all.find((i) => i.openFindings === 2);
  assert.equal(both.rule, 'CVE-2030-0001');

  const res = await judge({ issues: [both.id], verdict: 'false-positive' });
  assert.deepEqual([res.status, res.body.findings, res.body.issues], [201, 2, 1]);
  assert.deepEqual((await get('/summary')).verdicts, { 'false-positive': 2, untriaged: 4 });

  // One finding of the group can differ; the issue then shows what needs attention first
  assert.equal((await judge({ findings: ['b'], verdict: 'fix' })).status, 201);
  const mixed = await get(`/issues/${both.id}`);
  assert.deepEqual([mixed.verdict, mixed.mixed, mixed.history.length], ['fix', true, 2]);
  assert.deepEqual(mixed.findings.map((f) => [f.externalId, f.verdict]), [['a', 'false-positive'], ['b', 'fix']]);
});

test('a verdict needs a known word and a real reason, and is never overwritten', async () => {
  await send(file([finding('a')]));
  const [{ id }] = await issues();
  for (const wrong of [{ verdict: 'fine' }, { verdict: 'untriaged' }, { verdict: 'fix', why: 'because' }, { verdict: 'fix', why: '                    ' }, { verdict: 'mitigated', expiresOn: '2020-01-01' }, { verdict: 'mitigated', expiresOn: '2030-02-31' }]) {
    assert.equal((await judge({ issues: [id], ...wrong })).status, 400, JSON.stringify(wrong));
  }
  assert.equal((await judge({ issues: ['nope'], verdict: 'fix' })).status, 404);
  await judge({ issues: [id], verdict: 'fix', ticket: 12 });
  await judge({ issues: [id], verdict: 'mitigated' });
  const { history } = await get(`/issues/${id}`);
  assert.deepEqual(history.map((h) => [h.verdict, h.ticket]), [['mitigated', null], ['fix', '12']]);
});

test('deadlines: a day for critical, a week for high, counted from the verdict and not moved by new words', async () => {
  await send(file([finding('a', { severity: 'CRITICAL' }), finding('b', { rule: 'CVE-2030-0002' }), finding('c', { rule: 'CVE-2030-0003', severity: 'MEDIUM' })]));
  assert.deepEqual((await issues()).map((i) => i.dueOn), [null, null, null]);
  await judge({ findings: ['a', 'b', 'c'], verdict: 'fix' });
  assert.deepEqual((await issues()).map((i) => i.dueOn), [addDays(today(), 1), addDays(today(), 7), null]);

  const late = addDays(today(), -1);
  await prisma.finding.updateMany({ where: { externalId: 'b' }, data: { dueOn: toDate(late) } });
  await judge({ findings: ['b'], verdict: 'fix', why: 'The same, in other words than before.' });
  const [overdue, ...others] = await issues('?overdue=1');
  assert.deepEqual([overdue.rule, overdue.dueOn, others.length], ['CVE-2030-0002', late, 0]);
  assert.equal((await get('/summary')).overdue, 1);
  await judge({ findings: ['b'], verdict: 'not-reachable' });
  assert.equal((await get('/summary')).overdue, 0);
});

test('a change in what the verdict was based on asks for a new look', async () => {
  const body = (watch) => file([judged('a', { watch }), judged('b', { rule: 'CVE-2030-0002', watch, verdict: 'fix' }), finding('c', { rule: 'CVE-2030-0003', watch })]);
  await send(body('1.0.0'));
  await judge({ findings: ['c'], verdict: 'false-positive' });
  assert.equal((await get('/summary')).recheck, 0);
  await send(body('1.0.1'));
  const again = await issues('?recheck=1');
  assert.deepEqual(again.map((i) => i.rule).sort(), ['CVE-2030-0001', 'CVE-2030-0003']);
  assert.match(again[0].recheck, /changed/);
  await judge({ issues: again.map((i) => i.id), verdict: 'not-reachable' });
  assert.equal((await get('/summary')).recheck, 0);
  await send(body('1.0.1'));
  assert.equal((await get('/summary')).recheck, 0);
});

test('a verdict expires after 180 days, or on its own date', async () => {
  await send(file([judged('a', { decided_at: addDays(today(), -180) }), judged('b', { rule: 'CVE-2030-0002', decided_at: addDays(today(), -181) }), finding('c', { rule: 'CVE-2030-0003' }), judged('d', { rule: 'CVE-2030-0004', verdict: 'fix', decided_at: addDays(today(), -400) })]));
  assert.deepEqual((await issues('?recheck=1')).map((i) => i.rule), ['CVE-2030-0002']);
  assert.equal((await get('/summary')).recheck, 1);
  const soon = addDays(today(), 1);
  await judge({ findings: ['c'], verdict: 'mitigated', expiresOn: soon });
  assert.equal((await issues('?q=CVE-2030-0003'))[0].expiresOn, soon);
});

test('accepting a high or critical risk only counts from a signed-in person who may', async () => {
  await send(file([finding('a'), finding('b', { rule: 'CVE-2030-0002', severity: 'LOW' }), judged('c', { rule: 'CVE-2030-0003', verdict: 'accepted-risk', decided_by: 'nick', severity: 'CRITICAL' })]));
  // The file can claim any name: it doesn't count
  assert.deepEqual((await issues('?waiting=1')).map((i) => [i.rule, i.dueOn]), [['CVE-2030-0003', addDays(today(), 1)]]);

  const accept = { verdict: 'accepted-risk', why: WHY };
  const byProgram = await bot.call('post', '/verdicts').send({ ...accept, findings: ['a', 'b'], userId: 'x', approvesRisk: true, origin: 'user' });
  assert.deepEqual([byProgram.status, byProgram.body.waiting], [201, true]);
  assert.equal((await get('/summary')).waiting, 2);
  const [waiting] = await issues('?q=CVE-2030-0001');
  assert.deepEqual([waiting.waiting, waiting.dueOn], [true, addDays(today(), 7)]);
  assert.equal((await issues('?q=CVE-2030-0002'))[0].waiting, false);

  assert.equal((await judge({ ...accept, issues: [waiting.id] }, editor)).body.waiting, true);
  assert.equal((await get('/summary')).waiting, 2);

  // A rule doesn't count either, not even one a person made
  await admin.put('/api/v1/rules/all').send({ ...accept, match: { severity: '.' } });
  await send(file([finding('new', { source: 'code', rule: 'CVE-2030-0009' })]));
  assert.equal((await issues('?q=CVE-2030-0009'))[0].waiting, true);

  assert.equal((await judge({ ...accept, issues: [waiting.id] })).body.waiting, false);
  const done = await get(`/issues/${waiting.id}`);
  assert.deepEqual([done.waiting, done.dueOn, done.history[0].approvesRisk], [false, null, true]);
});

test('rules: the first match judges what nobody judged by hand, and what it judged follows it', async () => {
  await send(file([finding('a'), finding('b', { rule: 'CVE-2030-0002', package: 'other', dev_only: true }), finding('c', { rule: 'CVE-2030-0003' })]));
  await judge({ findings: ['c'], verdict: 'fix' });
  const put = (name, body, who = admin) => who.put(`/api/v1/rules/${name}`).send(body);
  const base = { why: 'Made-up reason that is long enough.' };
  assert.equal((await put('left', { ...base, verdict: 'not-reachable', match: { package: '^LEFT-' } })).body.findings, 1);
  assert.equal((await put('dev', { ...base, verdict: 'mitigated', match: { dev_only: 'True' } })).body.findings, 1);
  assert.deepEqual((await get('/summary')).verdicts, { 'not-reachable': 1, mitigated: 1, fix: 1 });
  await put('left', { ...base, verdict: 'false-positive', match: { package: '^left-' } });
  assert.equal((await issues('?verdict=false-positive')).length, 1);
  assert.equal((await admin.delete('/api/v1/rules/left')).body.findings, 1);
  assert.deepEqual((await get('/summary')).verdicts, { untriaged: 1, mitigated: 1, fix: 1 });
  assert.equal((await put('x', { ...base, verdict: 'fix', match: { package: '.' } }, editor)).status, 403);
  assert.equal((await put('x', { ...base, verdict: 'fix', match: {} })).status, 400);
});

test('rules in the file come along, change with it, and cover a new version without a new look', async () => {
  const body = (watch, extra) => file([judged('a', { watch, judged_watch: watch, verdict: 'not-reachable', why: rule('left').why, by_rule: 'left' })], [rule('left', extra)]);
  await send(body('1.0.0'));
  const { id } = (await issues())[0];
  await send(body('1.0.1'));
  const same = await get(`/issues/${id}`);
  assert.deepEqual([same.recheck, same.history.length, same.history[0].ruleName], [null, 1, 'left']);
  await send(body('1.0.1', { verdict: 'mitigated' }));
  assert.equal((await get(`/issues/${id}`)).verdict, 'mitigated');
  assert.deepEqual((await get('/rules')).map((r) => r.name), ['left']);
  await send(file([finding('a')]));
  assert.deepEqual([(await get('/rules')).length, (await issues())[0].verdict], [0, 'untriaged']);
});

test('an import brings new verdicts but never replaces one a person gave here', async () => {
  await send(file([finding('a'), finding('b', { rule: 'CVE-2030-0002' })]));
  await judge({ findings: ['a'], verdict: 'false-positive' });
  await send(file([judged('a', { verdict: 'fix' }), judged('b', { rule: 'CVE-2030-0002', verdict: 'fix' })]));
  assert.deepEqual((await issues()).map((i) => [i.rule, i.verdict]).sort(), [['CVE-2030-0001', 'false-positive'], ['CVE-2030-0002', 'fix']]);
});

test('order: severity, then public before home-only, then running before development-only', async () => {
  const [open, closed] = one.team.projects;
  await prisma.project.update({ where: { id: open.id }, data: { isExternallyExposed: true } });
  await send(file([
    finding('1', { rule: 'CVE-2030-0001', target: 'home', dev_only: true }), finding('2', { rule: 'CVE-2030-0002', target: 'home' }), finding('3', { rule: 'CVE-2030-0003', target: 'public', dev_only: true }),
    finding('4', { rule: 'CVE-2030-0004', target: 'nowhere', severity: 'CRITICAL', dev_only: true }), finding('5', { rule: 'CVE-2030-0005', target: 'public' }), finding('6', { rule: 'CVE-2030-0006', target: 'public', severity: 'LOW' }),
  ]));
  for (const asset of await get('/assets?app=none')) {
    const projectId = { public: open.id, home: closed.id }[asset.name];
    if (projectId) assert.equal((await admin.patch(`/api/v1/assets/${asset.id}`).send({ projectId })).status, 200);
  }
  assert.deepEqual((await issues()).map((i) => i.rule.at(-1)), ['4', '5', '3', '2', '1', '6']);
  assert.equal((await issues(`?app=${open.id}`)).length, 3);
  assert.equal((await issues('?app=none')).length, 1);
  assert.deepEqual((await issues('?severity=CRITICAL,LOW')).length, 2);
});

test('people see only the findings of their own apps', async () => {
  const [mine, theirs] = one.team.projects;
  await send(file([finding('a', { target: 'mine' }), finding('b', { target: 'theirs' }), finding('c', { target: 'loose' })]));
  await prisma.asset.updateMany({ where: { name: 'mine' }, data: { projectId: mine.id } });
  await prisma.asset.updateMany({ where: { name: 'theirs' }, data: { projectId: theirs.id } });
  const all = await issues();
  const [member, stranger] = [await makeUser(), await makeUser()];
  await grant(member.id, 'project', mine.id, one.roleIds.Reader);
  await grant(stranger.id, 'organization', two.organization.id, two.roleIds.Admin);
  const reader = await signIn(member, 'one');

  assert.deepEqual((await get('/issues', reader)).issues.map((i) => i.asset.name), ['mine']);
  assert.deepEqual([(await get('/summary', reader)).open, (await get('/export', reader)).findings.length], [1, 1]);
  assert.equal((await get('/issues?app=none', reader)).total, 0);
  const own = all.find((i) => i.asset.name === 'mine');
  assert.equal((await judge({ issues: [own.id], verdict: 'fix' }, reader)).status, 403);
  for (const other of all.filter((i) => i !== own)) {
    assert.equal((await reader.get(`/api/v1/issues/${other.id}`)).status, 404);
    assert.equal((await judge({ issues: [other.id], verdict: 'fix' }, reader)).status, 404);
  }
  for (const url of ['/assets', '/rules', '/tokens']) assert.equal((await reader.get(`/api/v1${url}`)).status, 403, url);

  // An admin of another organization, at their own address and at this one
  for (const hostname of ['two', 'one']) {
    const agent = agentAt(hostname);
    await agent.post('/api/v1/auth/login').send({ email: stranger.email, password: 'correct horse battery' });
    if (hostname === 'one') { // signed in over there, asking over here
      await agent.set('X-Forwarded-Host', 'two.example.test').post('/api/v1/auth/login').send({ email: stranger.email, password: 'correct horse battery' });
      agent.set('X-Forwarded-Host', 'one.example.test');
    }
    assert.ok(!((await get('/issues', agent)).total > 0));
    assert.ok(!((await get('/export', agent)).findings?.length > 0));
    for (const issue of all) assert.ok([401, 404].includes((await agent.get(`/api/v1/issues/${issue.id}`)).status));
    assert.ok([401, 403, 404].includes((await judge({ issues: [own.id], verdict: 'fix' }, agent)).status));
    assert.notEqual((await agent.post('/api/v1/import/register').send(file([]))).status, hostname === 'one' ? 200 : 0);
  }
  assert.equal((await request(app).get('/api/v1/issues').set('X-Forwarded-Host', 'one.example.test')).status, 401);
});

test('tokens: only what they are for, only their organization, gone once revoked, never shown again', async () => {
  await send(file([finding('a')]));
  const reader = program(['read']);
  await reader.ready();
  assert.equal((await reader.call('get', '/issues')).status, 200);
  assert.equal((await reader.call('post', '/verdicts').send({ findings: ['a'], verdict: 'fix', why: WHY })).status, 403);
  assert.equal((await reader.call('post', '/import/register').send(file([]))).status, 403);
  assert.equal((await reader.call('put', '/rules/x').send(rule('x'))).status, 403);
  const importer = program(['import']);
  await importer.ready();
  for (const url of ['/issues', '/summary', '/export', '/rules', '/assets']) assert.equal((await importer.call('get', url)).status, 403, url);

  // Not for anything else, whatever the scopes
  for (const [method, url] of [['get', '/tokens'], ['post', '/tokens'], ['delete', '/tokens/x'], ['patch', '/assets/x']]) assert.equal((await bot.call(method, url).send({})).status, 403, url);
  for (const url of ['/hierarchy', `/organizations/${one.organization.id}`, `/projects/${one.project.id}`, '/auth/session']) assert.equal((await bot.call('get', url)).status, 401, url);
  const elsewhere = request(app).get('/api/v1/issues').set('X-Forwarded-Host', 'two.example.test').set('Authorization', `Bearer ${bot.token()}`);
  assert.equal((await elsewhere).status, 401);

  const listed = await admin.get('/api/v1/tokens');
  assert.ok(listed.body.length >= 3 && !listed.text.includes(reader.token()) && !listed.text.includes('hash'));
  assert.ok(!JSON.stringify(await prisma.apiToken.findMany()).includes(reader.token()));
  assert.equal((await editor.get('/api/v1/tokens')).status, 403);
  const { id } = listed.body[1];
  await admin.delete(`/api/v1/tokens/${id}`);
  assert.equal((await reader.call('get', '/issues')).status, 401);
});

test('export: CSV that a spreadsheet can open safely', async () => {
  await send(file([judged('a', { title: '=HYPERLINK("x"), "quoted"' })]));
  const res = await admin.get('/api/v1/export?format=csv');
  assert.match(res.headers['content-type'], /text\/csv/);
  const [head, line] = res.text.split('\r\n');
  assert.ok(head.startsWith('id,source,app,target,rule'));
  assert.ok(line.includes('"\'=HYPERLINK(""x""), ""quoted"""'));
});

test('a sync speaks only for its own findings in its own place, and keeps verdicts', async () => {
  const project = { ...one.project, organizationId: one.organization.id };
  const alert = (n) => dependabotRecord({ security_advisory: { cve_id: `CVE-2030-100${n}`, ghsa_id: 'GHSA-x', severity: 'high', summary: 'Made up', updated_at: '2030-01-01' }, dependency: { package: { name: `p${n}` }, manifest_path: 'a.lock', scope: 'runtime' }, html_url: 'https://example.test' });
  await send(file([finding('a', { target: 'shop' })]));
  await takeScan(project, 'dependabot', 'shop', [alert(1), alert(2)]);
  await takeScan(project, 'dependabot', 'elsewhere', [alert(1)]);
  await judge({ issues: [(await issues('?q=CVE-2030-1001')).find((i) => i.asset.name === 'shop').id], verdict: 'false-positive' });
  assert.equal((await takeScan(project, 'dependabot', 'shop', [alert(1)])).gone, 1);
  const total = await get('/summary');
  assert.deepEqual([total.by_source, total.verdicts], [{ deps: 1, dependabot: 2 }, { untriaged: 2, 'false-positive': 1 }]);
  assert.equal((await get(`/issues?app=${one.project.id}`)).total, 3);
  assert.equal(snykRecord({ id: 'SNYK-1', issueData: { severity: 'low', title: 't', identifiers: { CVE: [] } }, pkgName: 'p', pkgVersions: ['1'] }).rule, 'SNYK-1');
});
