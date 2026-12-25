// Made-up organizations and people for development. It empties the database first,
// so it refuses to run in production or on a database that has people in it (unless --reset).
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { prisma } from '../src/db.js';
import { createOrganization, ensureBaseData } from '../src/utils/provision.js';

if (process.env.NODE_ENV === 'production') throw new Error('The development seed does not run in production.');
if ((await prisma.user.count()) > 0) {
  if (!process.argv.includes('--reset')) throw new Error('This database has people in it. Add --reset to empty it first.');
  await prisma.user.deleteMany();
  await prisma.organization.deleteMany();
}

const password = process.env.SEED_PASSWORD || crypto.randomBytes(9).toString('base64url');
const hash = await bcrypt.hash(password, 10);
await ensureBaseData();

const team = (name, projects) => ({
  name,
  projects: {
    create: Array.from({ length: projects }, (_, i) => ({
      name: `${name} Project ${i + 1}`,
      description: `Example project ${i + 1} of team ${name}.`,
      repositoryUrl: `https://github.com/example-corp/${name.toLowerCase().replace(/ /g, '-')}-${i + 1}`,
    })),
  },
});

async function seedOrganization({ name, hostname, plan, accountType, companies, people }) {
  const organization = await createOrganization({ name, hostname, plan, accountType, companyName: companies[0].name });
  const places = { [name]: { organizationId: organization.id } };
  for (const [index, company] of companies.entries()) {
    const data = { teams: { create: company.teams.map((t) => team(t, 2)) } };
    const include = { teams: true };
    const row = index === 0
      ? await prisma.company.update({ where: { id: organization.defaultCompanyId }, data, include })
      : await prisma.company.create({ data: { name: company.name, organizationId: organization.id, ...data }, include });
    places[company.name] = { companyId: row.id };
    for (const t of row.teams) places[t.name] = { teamId: t.id };
  }
  for (const { email, access, isSuperAdmin = false } of people) {
    await prisma.user.create({
      data: {
        email,
        password: hash,
        emailVerified: true,
        isSuperAdmin,
        memberships: { create: access.map(([place, role]) => ({ ...places[place], roleId: organization.roleIds[role] })) },
      },
    });
  }
}

await seedOrganization({
  name: 'Acme Corp', hostname: 'acme', plan: 'Enterprise', accountType: 'ENTERPRISE',
  companies: [
    { name: 'Nexus Cloud Services', teams: ['Compute', 'Storage'] },
    { name: 'Quantum Innovations', teams: ['AI Research', 'Simulations'] },
  ],
  people: [
    { email: 'admin@acme.example', access: [['Acme Corp', 'Admin']] },
    { email: 'editor@acme.example', access: [['Nexus Cloud Services', 'Editor']] },
    { email: 'dev@acme.example', access: [['Compute', 'Editor'], ['Simulations', 'Reader']] },
  ],
});
await seedOrganization({
  name: 'Momentum Inc.', hostname: 'momentum', plan: 'Premium',
  companies: [{ name: 'Velocity Web Solutions', teams: ['E-Commerce', 'Marketing Sites'] }],
  people: [
    { email: 'admin@momentum.example', access: [['Momentum Inc.', 'Admin']] },
    { email: 'reader@momentum.example', access: [['Velocity Web Solutions', 'Reader']] },
  ],
});
await prisma.user.create({ data: { email: 'root@example.com', password: hash, emailVerified: true, isSuperAdmin: true } });

console.log(`Seeded. Everyone's password: ${password}`);
await prisma.$disconnect();
