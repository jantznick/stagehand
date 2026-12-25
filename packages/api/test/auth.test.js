import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import http from 'node:http';
import { PASSWORD, agentAt, at, grant, makeOrganization, makeUser, prisma, reset, signIn } from './helpers.js';

const { encrypt } = await import('../src/utils/crypto.js');
const { findOrCreateSsoUser } = await import('../src/utils/passport.js');
let one; let two;

before(async () => {
  await reset();
  one = await makeOrganization('one');
  two = await makeOrganization('two');
});
after(() => prisma.$disconnect());

test('the server does not start without its secrets', () => {
  for (const missing of ['SESSION_SECRET', 'ENCRYPTION_KEY']) {
    const result = spawnSync(process.execPath, ['--import', 'tsx', 'src/index.js'], {
      env: { ...process.env, [missing]: '', PORT: '0' }, encoding: 'utf8', timeout: 20000,
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, new RegExp(`${missing} is not set`));
  }
});

test('people sign in at an organization they belong to, at any level', async () => {
  const user = await makeUser();
  await grant(user.id, 'project', one.project.id, one.roleIds.Reader);
  const agent = await signIn(user, 'one');
  const session = await agent.get('/api/v1/auth/session');
  assert.equal(session.body.organization.id, one.organization.id);
  assert.ok(!('password' in session.body.user));
  const elsewhere = await at('two').post('/api/v1/auth/login').send({ email: user.email, password: PASSWORD });
  assert.equal(elsewhere.status, 403);
  assert.equal((await at('one').post('/api/v1/auth/login').send({ email: user.email, password: 'wrong' })).status, 401);
  assert.equal((await at('nowhere').get('/api/v1/auth/session')).status, 404);
});

test('sign-up makes an organization of its own; the code must be the right one', async () => {
  const agent = (await import('supertest')).default.agent((await import('./helpers.js')).app);
  agent.set('X-Forwarded-Host', 'app.example.test');
  const res = await agent.post('/api/v1/auth/register').send({ email: 'Fresh@Example.test', password: PASSWORD });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal(res.body.email, 'fresh@example.test');
  assert.equal((await agent.get('/api/v1/hierarchy')).status, 403);
  assert.equal((await agent.post('/api/v1/auth/verify-email').send({ token: { not: 'x' } })).status, 400);
  assert.equal((await agent.post('/api/v1/auth/verify-email').send({ token: '000000' })).status, 400);
  const { verificationToken } = await prisma.user.findUnique({ where: { email: 'fresh@example.test' } });
  assert.equal((await agent.post('/api/v1/auth/verify-email').send({ token: verificationToken })).status, 200);
  const tree = await agent.get('/api/v1/hierarchy');
  assert.equal(tree.body.length, 1);
  assert.ok(![one, two].some((t) => t.organization.id === tree.body[0].id));
});

test('single sign-on speaks only for its own organization', async () => {
  const sso = (organizationId, extra = {}) => prisma.oIDCConfiguration.create({
    data: { organizationId, issuer: `https://${organizationId}.test`, clientId: 'c', clientSecret: encrypt('s'), authorizationUrl: 'a', tokenUrl: 't', userInfoUrl: 'u', isEnabled: true, ...extra },
  });
  await sso(one.organization.id);
  await sso(two.organization.id, { defaultRoleId: two.roleIds.Reader });
  const [own, both, root] = [await makeUser(), await makeUser(), await makeUser({ isSuperAdmin: true })];
  await grant(own.id, 'organization', one.organization.id, one.roleIds.Admin);
  await grant(both.id, 'organization', one.organization.id, one.roleIds.Reader);
  await grant(both.id, 'organization', two.organization.id, two.roleIds.Reader);
  await grant(root.id, 'organization', two.organization.id, two.roleIds.Reader);

  assert.equal((await findOrCreateSsoUser(one.organization.id, own.email)).id, own.id);
  assert.equal(await findOrCreateSsoUser(two.organization.id, own.email), null);
  assert.equal(await findOrCreateSsoUser(two.organization.id, both.email), null);
  assert.equal(await findOrCreateSsoUser(two.organization.id, root.email), null);
  assert.equal(await findOrCreateSsoUser(one.organization.id, 'stranger@example.test'), null, 'no default role, no new account');
  const created = await findOrCreateSsoUser(two.organization.id, 'joiner@example.test');
  assert.deepEqual((await prisma.membership.findMany({ where: { userId: created.id } })).map((m) => m.roleId), [two.roleIds.Reader]);

  const start = await at('one').get('/api/v1/auth/oidc');
  assert.equal(start.status, 302);
  await prisma.oIDCConfiguration.update({ where: { organizationId: one.organization.id }, data: { isEnabled: false } });
  assert.equal((await at('one').get('/api/v1/auth/oidc')).status, 404);
});

test('signing in with single sign-on, there and back', async () => {
  const member = await makeUser();
  await grant(member.id, 'organization', one.organization.id, one.roleIds.Reader);
  let email;
  const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const provider = http.createServer((req, res) => {
    const now = Math.floor(Date.now() / 1000);
    const claims = { iss: 'https://login.test', sub: 'x', aud: 'c', iat: now, exp: now + 60 };
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(req.url.startsWith('/token')
      ? { access_token: 'a', token_type: 'Bearer', id_token: `${part({ alg: 'RS256' })}.${part(claims)}.x` }
      : { sub: 'x', email }));
  });
  await new Promise((resolve) => { provider.listen(0, '127.0.0.1', resolve); });
  const url = `http://127.0.0.1:${provider.address().port}`;
  const data = { isEnabled: true, issuer: 'https://login.test', clientId: 'c', clientSecret: encrypt('s'), authorizationUrl: `${url}/authorize`, tokenUrl: `${url}/token`, userInfoUrl: `${url}/userinfo` };
  await prisma.oIDCConfiguration.upsert({ where: { organizationId: one.organization.id }, update: data, create: { ...data, organizationId: one.organization.id } });

  const attempt = async (who, state) => {
    email = who;
    const agent = agentAt('one');
    const start = await agent.get('/api/v1/auth/oidc');
    const given = state ?? new URL(start.headers.location).searchParams.get('state');
    const back = await agent.get('/api/v1/auth/oidc/callback').query({ code: 'x', state: given });
    return [back.headers.location, (await agent.get('/api/v1/auth/session')).status];
  };
  try {
    assert.deepEqual(await attempt(member.email), ['/dashboard', 200]);
    assert.deepEqual(await attempt('stranger@example.test'), ['/login?error=oidc_failed', 401]);
    assert.deepEqual(await attempt(member.email, 'made-up'), ['/login?error=oidc_failed', 401]);
  } finally {
    provider.close();
  }
});

test('an invitation link comes only from someone who manages every place it opens', async () => {
  const [admin, other] = [await makeUser(), await makeUser()];
  await grant(admin.id, 'project', one.project.id, one.roleIds.Admin);
  await grant(other.id, 'organization', two.organization.id, two.roleIds.Admin);
  const agent = await signIn(admin, 'one');
  const stranger = await signIn(other, 'two');

  const invited = await agent.post('/api/v1/memberships').send({ email: 'invitee@example.test', role: 'READER', resourceType: 'project', resourceId: one.project.id });
  const userId = invited.body.user.id;
  const elsewhere = await stranger.post('/api/v1/memberships').send({ email: 'invitee@example.test', role: 'READER', resourceType: 'organization', resourceId: two.organization.id });
  assert.equal(elsewhere.status, 409);
  assert.equal((await stranger.post('/api/v1/invitations/resend').send({ userId })).status, 404);
  const renewed = await agent.post('/api/v1/invitations/resend').send({ userId });
  assert.equal(renewed.status, 200);

  await grant(userId, 'organization', one.organization.id, one.roleIds.Reader);
  assert.equal((await agent.post('/api/v1/invitations/resend').send({ userId })).status, 404, 'now it reaches further than this admin does');

  const token = new URL(renewed.body.invitationLink).searchParams.get('invite_token');
  assert.equal((await at('one').post('/api/v1/auth/accept-invitation').send({ token, password: PASSWORD })).status, 200);
  assert.equal((await at('one').post('/api/v1/auth/accept-invitation').send({ token, password: PASSWORD })).status, 400);
  assert.equal((await agent.post('/api/v1/invitations/resend').send({ userId: other.id })).status, 404, 'not for someone who has an account');
});
