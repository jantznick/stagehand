import { existsSync, readFileSync } from 'fs';
import { join, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import 'express-async-errors'; // a failed async route answers 500 instead of stopping the process
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import session from 'express-session';
import passport from 'passport';
import { PrismaSessionStore } from '@quixo3/prisma-session-store';
import swaggerUi from 'swagger-ui-express';
import { PRODUCT_NAME } from 'product';

import { config } from './config.js';
import { prisma } from './db.js';
import configurePassport from './utils/passport.js';
import authRoutes from './routes/auth.js';
import companyRoutes from './routes/company.js';
import teamRoutes from './routes/teams.js';
import projectRoutes from './routes/projects.js';
import hierarchyRoutes from './routes/hierarchy.js';
import organizationRoutes from './routes/organizations.js';
import membershipRoutes from './routes/memberships.js';
import invitationRoutes from './routes/invitations.js';
import oidcRoutes from './routes/oidc.js';
import technologyRoutes from './routes/technologies.js';
import relationshipRoutes from './routes/relationships.js';
import integrationRoutes from './routes/integrations.js';
import securityToolRoutes from './routes/securityTools.js';
import registerRoutes from './routes/register.js';
import findingsRoutes, { uploadJobRoutes } from './routes/findings.js';
import vulnerabilitiesRoutes from './routes/vulnerabilities.js';
import adminRoutes from './routes/admin.js';
import { instanceResolver } from './middleware/instanceResolver.js';

const here = dirname(fileURLToPath(import.meta.url));

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  // One reverse proxy in front: needed for secure cookies and the caller's address.
  app.set('trust proxy', 1);

  configurePassport();

  // Before anything that looks at the host name, so a health check works from inside the container.
  app.get('/api/v1/health', async (req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.json({ status: 'ok' });
    } catch {
      res.status(503).json({ status: 'database unavailable' });
    }
  });

  app.use(helmet({
    contentSecurityPolicy: { directives: { 'script-src': ["'self'"], 'img-src': ["'self'", 'data:'] } },
  }));

  const api = express.Router();
  api.use(cookieParser());
  // The register import reads its own, larger body, after the permission check.
  const json = express.json({ limit: '1mb' });
  api.use((req, res, next) => (req.path === '/import/register' ? next() : json(req, res, next)));
  api.use(express.urlencoded({ extended: false }));
  api.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  api.use(session({
    secret: config.sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: {
      secure: config.production,
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 1000 * 60 * 60 * 24 * 7, // 1 week
    },
    store: new PrismaSessionStore(prisma, { checkPeriod: 10 * 60 * 1000, dbRecordIdIsSessionId: true }),
  }));

  // Resolve the instance from the hostname before any other routes
  api.use(instanceResolver);
  api.use(passport.initialize());
  api.use(passport.session());

  const openApiSpec = JSON.parse(readFileSync(join(here, 'openapi', 'openapi-spec.json'), 'utf8'));
  api.use('/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec, {
    explorer: true,
    customCss: '.swagger-ui .topbar { display: none }',
    customSiteTitle: `${PRODUCT_NAME} API Documentation`,
  }));

  api.use('/auth', authRoutes);
  api.use('/companies', companyRoutes);
  api.use('/teams', teamRoutes);
  api.use('/projects/findings/bulk-upload', uploadJobRoutes);
  api.use('/projects/:projectId/findings', findingsRoutes);
  api.use('/projects', projectRoutes);
  api.use('/hierarchy', hierarchyRoutes);
  api.use('/organizations', organizationRoutes);
  api.use('/memberships', membershipRoutes);
  api.use('/invitations', invitationRoutes);
  api.use('/', registerRoutes);
  api.use('/', oidcRoutes);
  api.use('/technologies', technologyRoutes);
  api.use('/relationships', relationshipRoutes);
  api.use('/integrations', integrationRoutes);
  api.use('/security-tools', securityToolRoutes);
  api.use('/vulnerabilities', vulnerabilitiesRoutes);
  api.use('/admin', adminRoutes);
  api.use((req, res) => res.status(404).json({ error: 'Not found.' }));

  app.use('/api/v1', api);

  // The built web app, when this process also serves it.
  if (config.webDist) {
    const dist = resolve(config.webDist);
    if (!existsSync(join(dist, 'index.html'))) throw new Error(`WEB_DIST has no index.html: ${dist}`);
    app.use('/assets', express.static(join(dist, 'assets'), { immutable: true, maxAge: '1y' }));
    app.use(express.static(dist, { index: false }));
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/')) return next();
      const admin = String(req.hostname).split('.')[0] === 'admin';
      res.set('Cache-Control', 'no-cache');
      return res.sendFile(join(dist, admin ? 'admin.html' : 'index.html'));
    });
  }

  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const status = err.status || err.statusCode || 500;
    if (status >= 500) console.error('Unhandled error:', err);
    return res.status(status).json({ error: status >= 500 ? 'Internal server error.' : err.message });
  });

  return app;
}
