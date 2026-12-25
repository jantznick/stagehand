import { prisma } from '../db.js';

/**
 * Who may do what.
 *
 * A membership gives a role on one place in the tree organization > company > team > project.
 * The role's permissions apply there and to everything below it, never above or beside it.
 *   - userId set:  the person holds the role on the one place the row names.
 *   - userId empty, teamId set: everyone in that team (TeamMember) holds the role on the
 *     organization, company or project the row names, or on the team itself if it names none.
 * A role only counts inside the organization that owns it.
 */
export const LEVELS = ['organization', 'company', 'team', 'project'];

const isId = (value) => typeof value === 'string' && value.length > 0;
export const isResourceType = (type) => LEVELS.includes(type);

/** The place a membership row gives access to, as { level, id }, or null. */
export function membershipResource(m) {
    const order = m.userId ? ['organization', 'company', 'team', 'project'] : ['organization', 'company', 'project', 'team'];
    for (const level of order) {
        if (m[`${level}Id`]) return { level, id: m[`${level}Id`] };
    }
    return null;
}

/** Ids of the resource and everything above it, or null if it doesn't exist. */
export async function getResourceAncestry(resourceType, resourceId) {
    if (!isResourceType(resourceType) || !isId(resourceId)) return null;

    if (resourceType === 'organization') {
        const organization = await prisma.organization.findUnique({ where: { id: resourceId }, select: { id: true } });
        return organization && { organization: organization.id };
    }
    if (resourceType === 'company') {
        const company = await prisma.company.findUnique({ where: { id: resourceId }, select: { id: true, organizationId: true } });
        return company && { company: company.id, organization: company.organizationId };
    }
    if (resourceType === 'team') {
        const team = await prisma.team.findUnique({
            where: { id: resourceId },
            select: { id: true, company: { select: { id: true, organizationId: true } } },
        });
        return team && { team: team.id, company: team.company.id, organization: team.company.organizationId };
    }
    const project = await prisma.project.findUnique({
        where: { id: resourceId },
        select: { id: true, team: { select: { id: true, company: { select: { id: true, organizationId: true } } } } },
    });
    return project && {
        project: project.id,
        team: project.team.id,
        company: project.team.company.id,
        organization: project.team.company.organizationId,
    };
}

/** Everything a user was given, directly or through a team: [{ level, id, organizationId, actions }]. */
async function getGrants(user) {
    if (!isId(user?.id)) return [];

    const memberOf = await prisma.teamMember.findMany({ where: { userId: user.id }, select: { teamId: true } });
    const teamIds = memberOf.map((m) => m.teamId);

    const rows = await prisma.membership.findMany({
        where: {
            OR: [
                { userId: user.id },
                ...(teamIds.length > 0 ? [{ userId: null, teamId: { in: teamIds } }] : []),
            ],
        },
        include: {
            role: { select: { organizationId: true, permissions: { select: { action: true } } } },
            team: { select: { company: { select: { organizationId: true } } } },
        },
    });

    return rows.flatMap((row) => {
        const resource = membershipResource(row);
        if (!resource) return [];
        // A team can't carry a role from another organization.
        if (!row.userId && row.team.company.organizationId !== row.role.organizationId) return [];
        return [{
            ...resource,
            organizationId: row.role.organizationId,
            actions: new Set(row.role.permissions.map((p) => p.action)),
        }];
    });
}

/** All actions a user may take on one resource. */
export async function getEffectiveActions(user, resourceType, resourceId) {
    const ancestry = await getResourceAncestry(resourceType, resourceId);
    if (!ancestry) return new Set();
    const grants = await getGrants(user);
    return new Set(grants
        .filter((g) => g.organizationId === ancestry.organization && g.id === ancestry[g.level])
        .flatMap((g) => [...g.actions]));
}

/**
 * Whether a user may take one action on a resource.
 * @param {object} user - req.user
 * @param {string} requiredPermission - for example 'project:update'
 * @param {string} resourceType - 'organization', 'company', 'team' or 'project'
 * @param {string} resourceId
 */
export async function checkPermission(user, requiredPermission, resourceType, resourceId) {
    return (await getEffectiveActions(user, resourceType, resourceId)).has(requiredPermission);
}

// How to find rows of one type below a given place.
const BELOW = {
    organization: { organization: (id) => ({ id }) },
    company: { organization: (id) => ({ organizationId: id }), company: (id) => ({ id }) },
    team: {
        organization: (id) => ({ company: { organizationId: id } }),
        company: (id) => ({ companyId: id }),
        team: (id) => ({ id }),
    },
    project: {
        organization: (id) => ({ team: { company: { organizationId: id } } }),
        company: (id) => ({ team: { companyId: id } }),
        team: (id) => ({ teamId: id }),
        project: (id) => ({ id }),
    },
};

/** Ids of every resource of one type that a user may read. */
export async function getVisibleResourceIds(user, resourceType) {
    if (!isResourceType(resourceType)) return [];
    const below = BELOW[resourceType];
    const grants = (await getGrants(user)).filter((g) => g.actions.has(`${resourceType}:read`) && below[g.level]);
    if (grants.length === 0) return [];

    const rows = await prisma[resourceType].findMany({
        where: { OR: grants.map((g) => ({ AND: [below[g.level](g.id), below.organization(g.organizationId)] })) },
        select: { id: true },
    });
    return rows.map((r) => r.id);
}

/** Whether a user has any access at all inside an organization. */
export async function isOrganizationMember(user, organizationId) {
    return (await getMemberOrganizationIds(user)).includes(organizationId);
}

/** Every organization a user has any access in. */
export async function getMemberOrganizationIds(user) {
    const ids = new Set();
    for (const grant of await getGrants(user)) {
        const ancestry = await getResourceAncestry(grant.level, grant.id);
        if (ancestry && ancestry.organization === grant.organizationId) ids.add(ancestry.organization);
    }
    return [...ids];
}

/**
 * The role to hand out on a resource, given by id or by name ("Reader", "EDITOR").
 * Null unless it belongs to the resource's own organization and gives nothing the acting user lacks there.
 */
export async function resolveGrantableRole(user, resourceType, resourceId, { roleId, role } = {}) {
    const ancestry = await getResourceAncestry(resourceType, resourceId);
    if (!ancestry || (!isId(roleId) && !isId(role))) return null;
    const found = await prisma.role.findFirst({
        where: {
            organizationId: ancestry.organization,
            ...(isId(roleId) ? { id: roleId } : { name: { equals: role, mode: 'insensitive' } }),
        },
        include: { permissions: { select: { action: true } } },
    });
    if (!found) return null;
    const own = await getEffectiveActions(user, resourceType, resourceId);
    return found.permissions.every((p) => own.has(p.action)) ? found : null;
}
