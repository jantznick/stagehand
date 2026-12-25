// Set-up from the server's command line, for an install without open sign-up:
//   npm run admin --workspace=api -- create-org <hostname> <name>
//   npm run admin --workspace=api -- add-user <hostname> <email> [Admin|Editor|Reader]
//   npm run admin --workspace=api -- set-sso <hostname>      (reads the OIDC_* settings)
//   npm run admin --workspace=api -- create-token <hostname> <scopes> <name>    (scopes: read,judge,import)
import crypto from 'crypto';
import { config } from './config.js';
import { prisma } from './db.js';
import { encrypt } from './utils/crypto.js';
import { createToken } from './middleware/registerAccess.js';
import { createOrganization, ensureBaseData } from './utils/provision.js';

const findOrganization = async (hostname) => {
  const organization = await prisma.organization.findUnique({ where: { hostname }, include: { roles: true } });
  if (!organization) throw new Error(`No organization with host name "${hostname}".`);
  return organization;
};
const env = (name) => {
  if (!process.env[name]) throw new Error(`${name} is not set.`);
  return process.env[name];
};

const commands = {
  async 'create-org'(hostname, ...name) {
    if (!/^[a-z0-9-]+$/.test(hostname || '') || name.length === 0) throw new Error('Usage: create-org <hostname> <name>');
    const organization = await createOrganization({ name: name.join(' '), hostname, plan: 'Enterprise', accountType: 'ENTERPRISE', companyName: name.join(' ') });
    console.log(`Created "${organization.name}", signed in at ${hostname}.<your domain>.`);
  },

  // Prints a link to choose a password. Someone who signs in with SSO doesn't need it.
  async 'add-user'(hostname, rawEmail, roleName = 'Admin') {
    const email = String(rawEmail || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+$/.test(email)) throw new Error('Usage: add-user <hostname> <email> [Admin|Editor|Reader]');
    const organization = await findOrganization(hostname);
    const role = organization.roles.find((r) => r.name === roleName);
    if (!role) throw new Error(`No role "${roleName}" in this organization.`);
    const token = crypto.randomBytes(32).toString('hex');
    await prisma.user.create({
      data: {
        email,
        memberships: { create: { roleId: role.id, organizationId: organization.id } },
        invitation: { create: { email, token, expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000) } },
      },
    });
    console.log(`Added ${email} as ${roleName}.`);
    console.log(`Link to choose a password, good for 24 hours: ${config.webUrl}/register?invite_token=${token}`);
  },

  async 'set-sso'(hostname) {
    const organization = await findOrganization(hostname);
    const data = {
      isEnabled: true,
      issuer: env('OIDC_ISSUER'),
      clientId: env('OIDC_CLIENT_ID'),
      clientSecret: encrypt(env('OIDC_CLIENT_SECRET')),
      authorizationUrl: env('OIDC_AUTHORIZATION_URL'),
      tokenUrl: env('OIDC_TOKEN_URL'),
      userInfoUrl: env('OIDC_USERINFO_URL'),
      buttonText: process.env.OIDC_BUTTON_TEXT || 'Sign in with SSO',
    };
    await prisma.oIDCConfiguration.upsert({
      where: { organizationId: organization.id },
      update: data,
      create: { ...data, organizationId: organization.id },
    });
    console.log(`Single sign-on is on for "${organization.name}". Only people already added can use it.`);
  },

  // Prints the token once. It can be revoked in the organization's settings.
  async 'create-token'(hostname, scopes, ...name) {
    const organization = await findOrganization(hostname);
    const { token } = await createToken({ organizationId: organization.id, name: name.join(' '), scopes: String(scopes || '').split(','), createdBy: 'command line' });
    console.log(token);
  },
};

const [name, ...args] = process.argv.slice(2);
try {
  if (!commands[name]) throw new Error(`Commands: ${Object.keys(commands).join(', ')}`);
  await ensureBaseData();
  await commands[name](...args);
} catch (error) {
  console.error(error.code === 'P2002' ? 'That already exists.' : error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
