// Hierarchy routes - OpenAPI documentation moved to packages/api/src/openapi/

// Hierarchy management endpoints

import { Router } from 'express';
import { prisma } from '../db.js';
import { protect } from '../middleware/authMiddleware.js';
import { getDescendants } from '../utils/hierarchy.js';
import { checkPermission, getVisibleResourceIds } from '../utils/permissions.js';

const router = Router();

router.use(protect);

const nameOnlyUnless = (readableIds) => (row) => (readableIds.includes(row.id) ? row : { ...row, description: null });

router.get('/', async (req, res) => {
    try {
        // What the person may read, by role. This is what decides; the rest only draws the tree.
        const [orgIds, companyIds, teamIds, projectIds] = await Promise.all(
            ['organization', 'company', 'team', 'project'].map((type) => getVisibleResourceIds(req.user, type)),
        );

        // The levels above something visible are added by name only, so the tree has its branches.
        const parents = async (model, ids, field) => (ids.length === 0 ? [] : (await prisma[model].findMany({
            where: { id: { in: ids } }, select: { [field]: true },
        })).map((row) => row[field]));
        const finalProjectIds = projectIds;
        const finalTeamIds = [...new Set([...teamIds, ...await parents('project', projectIds, 'teamId')])];
        const finalCompanyIds = [...new Set([...companyIds, ...await parents('team', finalTeamIds, 'companyId')])];
        const finalOrgIds = [...new Set([...orgIds, ...await parents('company', finalCompanyIds, 'organizationId')])];

        const memberships = await prisma.membership.findMany({
            where: { userId: req.user.id }, select: { teamId: true, projectId: true },
        });
        const directTeamIds = new Set(memberships.map((m) => m.teamId).filter(Boolean));
        const directProjectIds = new Set(memberships.map((m) => m.projectId).filter(Boolean));

        // 6. Fetch all the necessary data in one batch.
        const [allOrgs, allCompanies, allTeams, allProjects] = await Promise.all([
            prisma.organization.findMany({
                where: { id: { in: finalOrgIds } },
                select: { id: true, name: true, description: true, accountType: true, defaultCompanyId: true, hierarchyDisplayNames: true },
            }).then((rows) => rows.map(nameOnlyUnless(orgIds))),
            prisma.company.findMany({ where: { id: { in: finalCompanyIds } } }).then((rows) => rows.map(nameOnlyUnless(companyIds))),
            prisma.team.findMany({ where: { id: { in: finalTeamIds } } }).then((rows) => rows.map(nameOnlyUnless(teamIds))),
            prisma.project.findMany({ where: { id: { in: finalProjectIds } } })
        ]);

        // 7. Build the final hierarchy. Because we only fetched exactly what's needed,
        // this process automatically excludes any items (like sibling teams) the user shouldn't see.
        const projectMap = new Map(allProjects.map(p => [p.id, { 
            ...p, 
            type: 'project',
            isMember: directProjectIds.has(p.id) 
        }]));
        
        const teamMap = new Map(allTeams.map(t => {
            const projects = allProjects.filter(p => p.teamId === t.id);
            return [t.id, { 
                ...t, 
                type: 'team', 
                projects: projects.map(p => projectMap.get(p.id)).filter(Boolean),
                isMember: directTeamIds.has(t.id)
            }];
        }));

        const companyMap = new Map(allCompanies.map(c => {
            const teams = allTeams.filter(t => t.companyId === c.id);
            return [c.id, { ...c, type: 'company', teams: teams.map(t => teamMap.get(t.id)).filter(Boolean) }];
        }));

        const hierarchy = allOrgs.map(o => {
            const companies = allCompanies.filter(c => c.organizationId === o.id);
            return { ...o, type: 'organization', companies: companies.map(c => companyMap.get(c.id)).filter(Boolean) };
        });
        
        res.status(200).json(hierarchy);

    } catch (error) {
        console.error('Get hierarchy error:', error);
        res.status(500).json({ error: 'Failed to retrieve hierarchy.' });
    }
});

/**
 * @route GET /api/v1/:resourceType/:resourceId/projects
 * @desc Get a flat list of all projects within a given resource's hierarchy
 * @access Private
 */
router.get('/:resourceType/:resourceId/projects', async (req, res) => {
    const { resourceType, resourceId } = req.params;

    // The list is of projects, so reading projects is what counts
    const canView = await checkPermission(req.user, 'project:read', resourceType, resourceId);
    if (!canView) {
        return res.status(403).json({ error: `You are not authorized to view this ${resourceType}.` });
    }

    try {
        const descendantIds = await getDescendants(resourceType, resourceId);
        
        let allProjectIds = [];

        if (resourceType === 'project') {
            allProjectIds = [resourceId];
        } else if (resourceType === 'team') {
            allProjectIds = descendantIds.projectIds;
        } else if (resourceType === 'company') {
            allProjectIds = descendantIds.projectIds;
        } else if (resourceType === 'organization') {
            allProjectIds = descendantIds.projectIds;
        }

        const projects = await prisma.project.findMany({
            where: {
                id: { in: allProjectIds }
            },
            select: {
                id: true,
                name: true,
                repositoryUrl: true,
                securityToolIntegrationId: true,
            },
            orderBy: {
                name: 'asc'
            }
        });

        res.status(200).json(projects);

    } catch (error) {
        console.error(`Get projects for ${resourceType} error:`, error);
        res.status(500).json({ error: 'Failed to retrieve projects.' });
    }
});

export default router; 