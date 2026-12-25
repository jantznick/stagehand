import { createHash, randomBytes } from 'crypto';
import { prisma } from '../db.js';
import { getEffectiveActions, getVisibleResourceIds, checkPermission } from '../utils/permissions.js';
import { InputError } from '../register/model.js';
import { protect } from './authMiddleware.js';

export const TOKEN_SCOPES = ['read', 'judge', 'import'];
const hashToken = (token) => createHash('sha256').update(token).digest('hex');

// What each kind of request asks of a signed-in person.
const ACTIONS = { read: 'project:read', judge: 'project:update', import: 'organization:update', manage: 'organization:update' };

async function tokenAccess(req, header) {
  const token = await prisma.apiToken.findUnique({ where: { hash: hashToken(header) } });
  if (!token || token.revokedAt || (req.organization && req.organization.id !== token.organizationId)) return null;
  if (!token.lastUsedAt || Date.now() - token.lastUsedAt.getTime() > 60_000) {
    await prisma.apiToken.update({ where: { id: token.id }, data: { lastUsedAt: new Date() } });
  }
  return {
    organizationId: token.organizationId,
    who: { origin: 'token', decidedBy: token.name, userId: null },
    everything: true,
    projectIds: [],
    may: async (kind) => token.scopes.includes(kind),
    mayAcceptRisk: async () => false, // never a program, whatever its scopes
  };
}

async function personAccess(req) {
  const { user, organization } = req;
  if (!organization) return null;
  const actions = await getEffectiveActions(user, 'organization', organization.id);
  const ofOrganization = new Set(await prisma.project.findMany({ where: { team: { company: { organizationId: organization.id } } }, select: { id: true } }).then((rows) => rows.map((r) => r.id)));
  const allowed = (action, projectId) => (projectId ? checkPermission(user, action, 'project', projectId) : actions.has(action));
  return {
    organizationId: organization.id,
    who: { origin: 'user', decidedBy: user.email, userId: user.id },
    everything: actions.has(ACTIONS.read),
    projectIds: (await getVisibleResourceIds(user, 'project')).filter((id) => ofOrganization.has(id)),
    // Without a project: for the organization as a whole, which includes what isn't linked to an app.
    may: (kind, projectId) => allowed(ACTIONS[kind], projectId),
    mayAcceptRisk: (projectId) => allowed('risk:accept', projectId),
  };
}

/** Lets in a signed-in person or a program with a token, and puts what they may do on req.access. */
export async function registerAccess(req, res, next) {
  const [, header] = String(req.get('authorization') || '').match(/^Bearer\s+(\S+)$/i) || [];
  if (header) {
    req.access = await tokenAccess(req, header);
    if (!req.access) return res.status(401).json({ error: 'This token is not valid here.' });
    return next();
  }
  return protect(req, res, async (error) => {
    if (error) return next(error);
    try {
      req.access = await personAccess(req);
      if (!req.access) return res.status(404).json({ error: 'Organization instance not found.' });
      return next();
    } catch (e) {
      return next(e);
    }
  });
}

/** For things that concern the whole organization. */
export const allow = (kind) => async (req, res, next) => {
  if (await req.access.may(kind)) return next();
  return res.status(403).json({ error: 'You do not have permission to do this.' });
};

/** Only a signed-in person: a program can't hand out tokens. */
export const peopleOnly = (req, res, next) => (req.access.who.origin === 'user' ? next() : res.status(403).json({ error: 'Only a signed-in person can do this.' }));

/** Reading: a person sees what their roles show; a program needs the scope. */
export const mayRead = async (req, res, next) => (req.access.who.origin === 'user' ? next() : allow('read')(req, res, next));

export const tokenView = ({ id, name, scopes, createdBy, createdAt, lastUsedAt, revokedAt }) => ({ id, name, scopes, createdBy, createdAt, lastUsedAt, revokedAt });

/** Makes a token. This is the only time it can be read. */
export async function createToken({ organizationId, name, scopes, createdBy }) {
  if (typeof name !== 'string' || !name.trim() || name.length > 100) throw new InputError('Give the token a name (100 characters at most).');
  if (!Array.isArray(scopes) || scopes.length === 0 || !scopes.every((s) => TOKEN_SCOPES.includes(s))) throw new InputError(`Choose what it may do: ${TOKEN_SCOPES.join(', ')}.`);
  const token = `tok_${randomBytes(32).toString('base64url')}`;
  const row = await prisma.apiToken.create({ data: { organizationId, name: name.trim(), scopes: [...new Set(scopes)], createdBy, hash: hashToken(token) } });
  return { ...tokenView(row), token };
}
