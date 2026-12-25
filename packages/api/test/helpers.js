// Runs against a real Postgres (DATABASE_URL). The tests empty it, so it must be named "test".
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import request from 'supertest';

if (!/\/test(\?|$)/.test(process.env.DATABASE_URL || '')) {
  throw new Error('Tests empty the database: DATABASE_URL must point to one named "test".');
}
process.env.SESSION_SECRET ||= 'a-secret-for-tests-only-0123456789abcdef';
process.env.ENCRYPTION_KEY ||= '0'.repeat(64);
process.env.WEB_URL = 'https://one.example.test';
delete process.env.RESEND_API_KEY;

export const { prisma } = await import('../src/db.js');
export const { createApp } = await import('../src/app.js');
export const provision = await import('../src/utils/provision.js');
export const permissions = await import('../src/utils/permissions.js');
export const app = createApp();

export const PASSWORD = 'correct horse battery';
const hash = await bcrypt.hash(PASSWORD, 4);

export async function reset() {
  await prisma.session.deleteMany();
  await prisma.user.deleteMany();
  await prisma.organization.deleteMany();
  await prisma.vulnerability.deleteMany();
  await provision.ensureBaseData();
}

// Two companies, each with two teams of two projects
export async function makeOrganization(hostname) {
  const organization = await provision.createOrganization({ name: `Org ${hostname}`, hostname, companyName: 'c1' });
  const companies = [
    organization.companies[0],
    await prisma.company.create({ data: { name: 'c2', organizationId: organization.id } }),
  ];
  const tree = { organization, roleIds: organization.roleIds, companies: [] };
  for (const company of companies) {
    const teams = [];
    for (const name of ['t1', 't2']) {
      const team = await prisma.team.create({
        data: { name, companyId: company.id, projects: { create: [{ name: 'p1' }, { name: 'p2' }] } },
        include: { projects: { orderBy: { name: 'asc' } } },
      });
      teams.push(team);
    }
    tree.companies.push({ ...company, teams });
  }
  const [company] = tree.companies;
  return { ...tree, company, team: company.teams[0], project: company.teams[0].projects[0] };
}

/** Every resource of an organization as [type, id, ids of itself and its parents] */
export function resourcesOf(tree) {
  const rows = [['organization', tree.organization.id, [tree.organization.id]]];
  for (const c of tree.companies) {
    rows.push(['company', c.id, [tree.organization.id, c.id]]);
    for (const t of c.teams) {
      rows.push(['team', t.id, [tree.organization.id, c.id, t.id]]);
      for (const p of t.projects) rows.push(['project', p.id, [tree.organization.id, c.id, t.id, p.id]]);
    }
  }
  return rows;
}

let counter = 0;
export function makeUser(data = {}) {
  counter += 1;
  return prisma.user.create({ data: { email: `user${counter}@example.test`, password: hash, emailVerified: true, ...data } });
}

export const grant = (userId, level, id, roleId) => prisma.membership.create({ data: { userId, [`${level}Id`]: id, roleId } });

/** A browser at one organization's address */
export function agentAt(hostname) {
  const agent = request.agent(app);
  agent.set('X-Forwarded-Host', `${hostname}.example.test`);
  return agent;
}

/** A signed-in browser at one organization's address */
export async function signIn(user, hostname) {
  const agent = agentAt(hostname);
  const res = await agent.post('/api/v1/auth/login').send({ email: user.email, password: PASSWORD });
  assert.equal(res.status, 200, `sign-in failed: ${JSON.stringify(res.body)}`);
  return agent;
}

export const at = (hostname) => ({
  get: (url) => request(app).get(url).set('X-Forwarded-Host', `${hostname}.example.test`),
  post: (url) => request(app).post(url).set('X-Forwarded-Host', `${hostname}.example.test`),
});
