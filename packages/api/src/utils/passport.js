import passport from 'passport';
import { Strategy as OidcStrategy } from 'passport-openidconnect';
import { prisma } from '../db.js';
import { config } from '../config.js';
import { decrypt } from './crypto.js';
import { getMemberOrganizationIds } from './permissions.js';

/**
 * The person an organization's identity provider vouches for.
 *
 * Each organization brings its own provider, so a provider may only speak for its own people:
 * someone new gets the organization's default role; someone known is let in only if this is the
 * one organization they belong to. Anyone else signs in another way.
 */
export async function findOrCreateSsoUser(organizationId, rawEmail) {
  const email = String(rawEmail || '').trim().toLowerCase();
  if (!email) throw new Error('Email not found in OIDC profile');

  const user = await prisma.user.findUnique({ where: { email } });
  if (user) {
    const organizations = await getMemberOrganizationIds(user);
    if (user.isSuperAdmin || organizations.length !== 1 || organizations[0] !== organizationId) return null;
    if (user.emailVerified) return user;
    // A password set before the address was confirmed may not be theirs.
    await prisma.invitation.deleteMany({ where: { userId: user.id } });
    return prisma.user.update({ where: { id: user.id }, data: { emailVerified: true, password: null } });
  }

  const oidc = await prisma.oIDCConfiguration.findUnique({ where: { organizationId } });
  const role = oidc?.defaultRoleId
    && await prisma.role.findFirst({ where: { id: oidc.defaultRoleId, organizationId } });
  if (!role) return null;
  return prisma.user.create({
    data: { email, emailVerified: true, memberships: { create: { roleId: role.id, organizationId } } },
  });
}

// Builds the sign-in strategy for the organization this host belongs to.
export const dynamicOidcStrategy = async (req, res, next) => {
  try {
    const organizationId = req.organization?.id;
    const oidc = organizationId && await prisma.oIDCConfiguration.findUnique({ where: { organizationId } });
    if (!oidc || !oidc.isEnabled) {
      return res.status(404).send('Single sign-on is not set up for this organization.');
    }

    req.oidcStrategy = new OidcStrategy(
      {
        issuer: oidc.issuer,
        clientID: oidc.clientId,
        clientSecret: decrypt(oidc.clientSecret),
        authorizationURL: oidc.authorizationUrl,
        tokenURL: oidc.tokenUrl,
        userInfoURL: oidc.userInfoUrl,
        // The state is kept in the session per organization, so a sign-in can't be finished elsewhere.
        sessionKey: `oidc:${organizationId}`,
        callbackURL: `${config.apiUrl}/api/v1/auth/oidc/callback`,
        scope: 'profile email', // the library adds openid
        skipUserProfile: false, // the email may only be in the userinfo answer
      },
      async (issuer, profile, done) => {
        try {
          const user = await findOrCreateSsoUser(organizationId, profile.emails?.[0]?.value);
          return user ? done(null, user) : done(null, false, { message: 'This account is not part of the organization.' });
        } catch (err) {
          return done(err);
        }
      },
    );
    return next();
  } catch (error) {
    console.error('OIDC Strategy Error:', error);
    return res.status(500).send('Internal server error during OIDC setup.');
  }
};

export default function configurePassport() {
  passport.serializeUser((user, done) => {
    done(null, user.id);
  });

  passport.deserializeUser(async (id, done) => {
    try {
      // Roles are not carried along here: checkPermission reads them fresh each time.
      const user = await prisma.user.findUnique({ where: { id } });

      if (user) {
        const { password, ...userWithoutPassword } = user;
        done(null, userWithoutPassword);
      } else {
        done(null, false);
      }
    } catch (err) {
      done(err);
    }
  });
} 