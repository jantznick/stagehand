import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { at, grant, makeOrganization, makeUser, prisma, reset, signIn } from './helpers.js';

const { addKnownVulnerability } = await import('../src/utils/findings.js');
const CVE = 'CVE-2020-0001';
let one; let two; let ids;
let owner; let ownerUser; let outsider; let outsiderUser;

before(async () => {
  await reset();
  one = await makeOrganization('one');
  two = await makeOrganization('two');
  ownerUser = await makeUser();
  outsiderUser = await makeUser();
  await grant(ownerUser.id, 'organization', one.organization.id, one.roleIds.Admin);
  await grant(outsiderUser.id, 'organization', two.organization.id, two.roleIds.Admin);
  owner = await signIn(ownerUser, 'one');
  outsider = await signIn(outsiderUser, 'two');

  await prisma.vulnerability.create({ data: { vulnerabilityId: CVE, title: 'Example', description: 'Example', severity: 'HIGH' } });
  await addKnownVulnerability(one.project.id, CVE, { source: 'test', notes: 'private', addedBy: 'someone' });
  const secrets = { encryptedAccessToken: 'token-text' };
  const scm = await prisma.sCMIntegration.create({ data: { provider: 'GITHUB', ...secrets, createdById: ownerUser.id, organizationId: one.organization.id } });
  const tool = await prisma.securityToolIntegration.create({ data: { provider: 'Snyk', type: 'SCA', encryptedCredentials: 'token-text', createdById: ownerUser.id, organizationId: one.organization.id } });
  const job = await prisma.bulkUploadJob.create({ data: { projectId: one.project.id, initiatedById: ownerUser.id, originalFilename: 'a.csv', storedFilepath: 'x', status: 'COMPLETED' } });
  const contact = await prisma.contact.create({
    data: { name: 'Casey', email: 'casey@example.test', organizationId: one.organization.id, applications: { create: { projectId: one.project.id, contactType: 'Lead' } } },
  });
  const domain = await prisma.autoJoinDomain.create({ data: { domain: 'one.test', roleId: one.roleIds.Reader, verificationCode: 'v', organizationId: one.organization.id } });
  const tech = await prisma.projectTechnology.create({ data: { source: 'test', project: { connect: { id: one.project.id } }, technology: { create: { name: 'Zig', type: 'LANGUAGE' } } } }).catch(async () => (
    prisma.projectTechnology.create({ data: { source: 'test', projectId: one.project.id, technologyId: (await prisma.technology.findFirst({ where: { name: 'Zig' } })).id } })));
  const rel = await prisma.projectRelationship.create({ data: { type: 'USES', sourceProjectId: one.project.id, targetProjectId: one.team.projects[1].id } });
  const membership = await prisma.membership.findFirst({ where: { userId: ownerUser.id } });
  ids = { scm: scm.id, tool: tool.id, job: job.id, contact: contact.id, domain: domain.id, tech: tech.id, rel: rel.id, membership: membership.id };
});
after(() => prisma.$disconnect());

test('findings: the people of the project see them, someone else does not', async () => {
  const own = await owner.get(`/api/v1/projects/${one.project.id}/findings`);
  assert.equal(own.status, 200);
  assert.equal(own.body.length, 1);
  assert.equal(own.body[0].record.rule, CVE);

  const other = await outsider.get(`/api/v1/projects/${one.project.id}/findings`);
  assert.equal(other.status, 403);
  assert.ok(!JSON.stringify(other.body).includes('private'));
  assert.equal((await at('one').get(`/api/v1/projects/${one.project.id}/findings`)).status, 401);
});

test('findings: a role on one project does not show the project next to it', async () => {
  const user = await makeUser();
  await grant(user.id, 'project', one.team.projects[1].id, one.roleIds.Admin);
  const agent = await signIn(user, 'one');
  assert.equal((await agent.get(`/api/v1/projects/${one.team.projects[1].id}/findings`)).status, 200);
  assert.equal((await agent.get(`/api/v1/projects/${one.project.id}/findings`)).status, 403);
  assert.equal((await agent.get(`/api/v1/projects/findings/bulk-upload/${ids.job}`)).status, 404);
  // The link between the two is left out too
  const graph = await agent.get(`/api/v1/projects/${one.team.projects[1].id}/graph`);
  assert.deepEqual([graph.body.nodes.length, graph.body.edges.length], [1, 0]);
});

test('findings: a reader can look but not add', async () => {
  const user = await makeUser();
  await grant(user.id, 'team', one.team.id, one.roleIds.Reader);
  const agent = await signIn(user, 'one');
  const url = `/api/v1/projects/${one.project.id}/findings`;
  assert.equal((await agent.get(url)).status, 200);
  assert.equal((await agent.post(url).send({ vulnerabilityId: CVE })).status, 403);
  assert.equal((await agent.post(`${url}/bulk-upload`).attach('file', Buffer.from('vulnerabilityId\n'), 'a.csv')).status, 403);
  assert.equal((await owner.post(`/api/v1/projects/${one.team.projects[1].id}/findings`).send({ vulnerabilityId: CVE, metadata: { notes: 'n' } })).status, 201);
});

test('everything of one organization is closed to an admin of another', async () => {
  const { project, team, company, organization } = one;
  const p = `/api/v1/projects/${project.id}`;
  const role = two.roleIds.Admin;
  const requests = [
    ['get', p], ['put', p, { name: 'x' }], ['delete', p],
    ['get', `${p}/members`], ['get', `${p}/graph`], ['get', `${p}/technologies`], ['get', `${p}/repo-stats`],
    ['get', `${p}/findings`], ['post', `${p}/findings`, { vulnerabilityId: CVE }], ['post', `${p}/findings/bulk-upload`],
    ['get', `/api/v1/projects/findings/bulk-upload/${ids.job}`],
    ['post', `${p}/contacts`, { email: 'a@b.c', name: 'a', role: 'r' }],
    ['put', `${p}/contacts/${ids.contact}`, { name: 'x', oldContactType: 'Lead', newContactType: 'Lead' }],
    ['delete', `${p}/contacts/${ids.contact}/Lead`],
    ['post', `${p}/technologies`, { name: 'x', type: 'TOOL' }], ['put', `${p}/technologies/${ids.tech}`, { version: '1' }],
    ['delete', `${p}/technologies/${ids.tech}`],
    ['post', `${p}/link-repo`, { repositoryUrl: 'https://github.com/a/b', scmIntegrationId: ids.scm }],
    ['post', `${p}/link-security-tool`, { securityToolIntegrationId: ids.tool, provider: 'Snyk', toolSpecificId: 'x' }],
    ['get', `/api/v1/projects/graph?companyId=${company.id}`],
    ...['organization', 'company', 'team', 'project'].flatMap((type) => {
      const id = { organization, company, team, project }[type].id;
      return [
        ['get', `/api/v1/projects/by-resource?resourceType=${type}&resourceId=${id}`],
        ['get', `/api/v1/hierarchy/${type}/${id}/projects`],
        ['get', `/api/v1/memberships?${type}Id=${id}`],
        ['post', '/api/v1/memberships', { email: outsiderUser.email, role: 'Admin', roleId: role, resourceType: type, resourceId: id }],
        ['get', `/api/v1/integrations?resourceType=${type}&resourceId=${id}`],
        ['get', `/api/v1/security-tools?resourceType=${type}&resourceId=${id}`],
        ['post', '/api/v1/integrations/github/auth-start', { resourceType: type, resourceId: id }],
      ];
    }),
    ['post', '/api/v1/projects', { name: 'x', teamId: team.id }],
    ['get', `/api/v1/teams/${team.id}`], ['put', `/api/v1/teams/${team.id}`, { name: 'x' }], ['delete', `/api/v1/teams/${team.id}`],
    ['post', '/api/v1/teams', { name: 'x', companyId: company.id }],
    ['get', `/api/v1/companies/${company.id}`], ['get', `/api/v1/companies/${company.id}/domains`],
    ['post', `/api/v1/companies/${company.id}/domains`, { domain: 'x.test', roleId: role }],
    ['post', '/api/v1/companies', { name: 'x', organizationId: organization.id }],
    ['get', `/api/v1/organizations/${organization.id}`], ['put', `/api/v1/organizations/${organization.id}`, { name: 'x' }],
    ['get', `/api/v1/organizations/${organization.id}/domains`],
    ['post', `/api/v1/organizations/${organization.id}/domains`, { domain: 'x.test', roleId: role }],
    ['post', `/api/v1/organizations/${organization.id}/domains/${ids.domain}/verify`],
    ['delete', `/api/v1/organizations/${organization.id}/domains/${ids.domain}`],
    ['get', `/api/v1/organizations/${organization.id}/oidc`],
    ['post', `/api/v1/organizations/${organization.id}/oidc`, { issuer: 'a', clientId: 'a', clientSecret: 'a', authorizationUrl: 'a', tokenUrl: 'a', userInfoUrl: 'a' }],
    ['put', `/api/v1/organizations/${organization.id}/oidc`, { isEnabled: true }],
    ['delete', `/api/v1/organizations/${organization.id}/oidc`],
    ['put', `/api/v1/memberships/${ids.membership}`, { roleId: role }], ['delete', `/api/v1/memberships/${ids.membership}`],
    ['get', `/api/v1/integrations/${ids.scm}/repositories`], ['get', `/api/v1/integrations/${ids.scm}/sync-logs`],
    ['post', `/api/v1/integrations/${ids.scm}/sync`, { projectIds: [project.id] }], ['delete', `/api/v1/integrations/${ids.scm}`],
    ['get', `/api/v1/security-tools/${ids.tool}/snyk/projects`], ['get', `/api/v1/security-tools/${ids.tool}/sync-logs`],
    ['post', `/api/v1/security-tools/${ids.tool}/sync`, { projectIds: [project.id] }],
    ['post', `/api/v1/relationships?companyId=${company.id}`, { sourceProjectId: project.id, targetProjectId: project.id, type: 'USES' }],
    ['delete', `/api/v1/relationships/${ids.rel}?companyId=${two.company.id}`],
    ['get', '/api/v1/admin/organizations'],
  ];
  // The addresses are real: the owner gets an answer from each one that only reads
  const needsMore = /repo-stats|repositories|snyk|oidc|admin/;
  for (const [method, url] of requests.filter(([m, u]) => m === 'get' && !needsMore.test(u))) {
    assert.equal((await owner[method](url)).status, 200, `owner: ${url}`);
  }
  const before = await snapshot();
  for (const [method, url, body] of requests) {
    const res = await outsider[method](url).send(body);
    const refused = [403, 404].includes(res.status) || (url.endsWith('auth-start') && res.status === 503);
    assert.ok(refused, `${method} ${url} answered ${res.status}: ${JSON.stringify(res.body)}`);
  }
  assert.deepEqual(await snapshot(), before, 'nothing changed');
});

const snapshot = async () => Promise.all(['organization', 'company', 'team', 'project', 'finding', 'membership', 'contact',
  'projectContact', 'projectTechnology', 'projectRelationship', 'sCMIntegration', 'securityToolIntegration', 'autoJoinDomain',
  'oIDCConfiguration', 'bulkUploadJob'].map((model) => prisma[model].findMany({ orderBy: model.startsWith('projectContact') ? { contactId: 'asc' } : { id: 'asc' } })));

test('lists only hold what the person may read', async () => {
  const body = async (agent, url) => (await agent.get(url)).body;
  const own = [one.organization, ...one.companies, ...one.companies.flatMap((c) => c.teams), ...one.companies.flatMap((c) => c.teams.flatMap((t) => t.projects))].map((r) => r.id);
  const lists = {
    '/api/v1/hierarchy': two.organization.id, '/api/v1/projects': two.project.id, '/api/v1/teams': two.team.id, '/api/v1/companies': two.company.id,
  };
  for (const [url, theirs] of Object.entries(lists)) {
    const text = JSON.stringify(await body(outsider, url));
    assert.ok(own.every((id) => !text.includes(id)), `${url} shows another organization`);
    assert.ok(text.includes(theirs), `${url} shows the person's own`);
  }
  const user = await makeUser();
  await grant(user.id, 'project', one.project.id, one.roleIds.Reader);
  const [tree] = await body(await signIn(user, 'one'), '/api/v1/hierarchy');
  assert.deepEqual(tree.companies.map((c) => c.teams.map((t) => t.projects.map((x) => x.id))), [[[one.project.id]]]);
});

test("a tool of another organization can't be linked, or used on projects outside its place", async () => {
  const p = `/api/v1/projects/${two.project.id}`;
  assert.equal((await outsider.post(`${p}/link-repo`).send({ repositoryUrl: 'https://github.com/a/b', scmIntegrationId: ids.scm })).status, 404);
  assert.equal((await outsider.post(`${p}/link-security-tool`).send({ securityToolIntegrationId: ids.tool, provider: 'Snyk', toolSpecificId: 'x' })).status, 404);
  for (const url of [`/api/v1/integrations/${ids.scm}/sync`, `/api/v1/security-tools/${ids.tool}/sync`]) {
    assert.equal((await owner.post(url).send({ projectIds: [one.project.id, two.project.id] })).status, 403);
  }
});

test('stored tokens never leave the server', async () => {
  for (const path of ['integrations', 'security-tools']) {
    const res = await owner.get(`/api/v1/${path}?resourceType=organization&resourceId=${one.organization.id}`);
    assert.equal(res.body.length, 1);
    assert.ok(!JSON.stringify(res.body).includes('token-text'));
  }
});

test('contacts stay inside their organization', async () => {
  const url = `/api/v1/projects/${two.project.id}/contacts`;
  assert.equal((await outsider.post(url).send({ email: 'casey@example.test', name: 'Other', role: 'Lead' })).status, 201);
  assert.equal((await outsider.put(`${url}/${ids.contact}`).send({ name: 'Renamed', oldContactType: 'Lead', newContactType: 'Lead' })).status, 404);
  assert.equal((await prisma.contact.findUnique({ where: { id: ids.contact } })).name, 'Casey');
  // Whether an address has an account elsewhere is not shown
  await outsider.post(url).send({ email: ownerUser.email, name: 'N', role: 'PM' });
  const project = (await outsider.get(`/api/v1/projects/${two.project.id}`)).body;
  assert.equal(project.contacts.find((c) => c.contact.email === ownerUser.email).user, null);
});

test('a new project and a new member work, with roles from the right organization', async () => {
  const created = await owner.post('/api/v1/projects').send({ name: 'new', teamId: one.team.id });
  assert.equal(created.status, 201);
  const add = (body) => owner.post('/api/v1/memberships').send({ email: 'new@example.test', resourceType: 'project', resourceId: created.body.id, ...body });
  assert.equal((await add({ roleId: two.roleIds.Reader })).status, 400);
  const added = await add({ role: 'READER' });
  assert.equal(added.status, 201);
  assert.equal(added.body.user.status, 'PENDING');
  assert.match(added.body.invitationLink, /invite_token=/);
  const list = await owner.get(`/api/v1/memberships?projectId=${created.body.id}`);
  assert.deepEqual(list.body.map((m) => m.effectiveRole).sort(), ['ADMIN', 'READER']);
  assert.equal((await owner.delete(`/api/v1/projects/${created.body.id}`)).status, 204);
});
