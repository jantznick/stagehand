import { prisma } from '../db.js';

// Everything the app can check for. New permissions reach existing databases at the next start.
export const PERMISSIONS = [
    ['organization:read', 'View organization details'],
    ['organization:update', 'Update organization settings'],
    ['organization:delete', 'Delete organization'],
    ['organization:members:manage', 'Manage organization members'],
    ['company:read', 'View company details'],
    ['company:create', 'Create new companies'],
    ['company:update', 'Update company settings'],
    ['company:delete', 'Delete companies'],
    ['company:members:manage', 'Manage company members'],
    ['team:read', 'View team details'],
    ['team:create', 'Create new teams'],
    ['team:update', 'Update team settings'],
    ['team:delete', 'Delete teams'],
    ['team:members:manage', 'Manage team members'],
    ['project:read', 'View project details and findings'],
    ['project:create', 'Create new projects'],
    ['project:update', 'Update project settings and findings'],
    ['project:delete', 'Delete projects'],
    ['project:members:manage', 'Manage project members'],
    ['risk:accept', 'Accept high and critical risks'],
    ['integration:read', 'View integrations'],
    ['integration:create', 'Add integrations'],
    ['integration:sync', 'Run an integration'],
    ['integration:delete', 'Remove integrations'],
];

const READ = PERMISSIONS.map(([action]) => action).filter((a) => a.endsWith(':read'));

// The three roles every organization starts with.
export const DEFAULT_ROLES = {
    Admin: { description: 'Full access to all resources and settings.', actions: PERMISSIONS.map(([action]) => action) },
    Editor: {
        description: 'Can view and edit resources, but not manage settings.',
        actions: [...READ, 'team:create', 'team:update', 'project:create', 'project:update', 'integration:sync'],
    },
    Reader: { description: 'Can view resources, but cannot make any changes.', actions: READ },
};

const FEATURES = {
    'oidc-sso': 'Enable OIDC Single Sign-On',
    'custom-roles': 'Define custom roles and permissions',
};
const PLANS = {
    Basic: { description: 'For small teams getting started.', features: [] },
    Premium: { description: 'For growing businesses that need advanced features.', features: [] },
    Enterprise: {
        description: 'For large organizations with complex security and compliance needs.',
        features: ['oidc-sso', 'custom-roles'],
    },
};

const roleData = ({ description, actions }) => ({
    description,
    isEditable: false,
    permissions: { connect: actions.map((action) => ({ action })) },
});

/** Permissions, plans and the built-in roles. Safe to run at every start; never touches people or projects. */
export async function ensureBaseData() {
    for (const [action, description] of PERMISSIONS) {
        const type = action.split(':')[0];
        const data = { resourceType: type[0].toUpperCase() + type.slice(1), description };
        await prisma.permission.upsert({ where: { action }, update: data, create: { action, ...data } });
    }
    for (const [key, description] of Object.entries(FEATURES)) {
        await prisma.feature.upsert({ where: { key }, update: {}, create: { key, description } });
    }
    for (const [name, plan] of Object.entries(PLANS)) {
        await prisma.plan.upsert({
            where: { name },
            update: {},
            create: { name, description: plan.description, features: { connect: plan.features.map((key) => ({ key })) } },
        });
    }
    for (const [name, def] of Object.entries(DEFAULT_ROLES)) {
        for (const { id } of await prisma.role.findMany({ where: { name, isEditable: false }, select: { id: true } })) {
            await prisma.role.update({ where: { id }, data: { permissions: { set: def.actions.map((action) => ({ action })) } } });
        }
    }
}

/** A new organization with a first company and the built-in roles. */
export async function createOrganization({ name, hostname, plan = 'Basic', companyName = 'Default Company', accountType = 'STANDARD' }, db = prisma) {
    const organization = await db.organization.create({
        data: {
            name,
            hostname,
            accountType,
            plan: { connect: { name: plan } },
            companies: { create: { name: companyName } },
            roles: { create: Object.entries(DEFAULT_ROLES).map(([role, def]) => ({ name: role, ...roleData(def) })) },
        },
        include: { companies: true, roles: true },
    });
    await db.organization.update({ where: { id: organization.id }, data: { defaultCompanyId: organization.companies[0].id } });
    return {
        ...organization,
        defaultCompanyId: organization.companies[0].id,
        roleIds: Object.fromEntries(organization.roles.map((r) => [r.name, r.id])),
    };
}
