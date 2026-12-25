// Team routes - OpenAPI documentation moved to packages/api/src/openapi/

import { Router } from 'express';
import { prisma } from '../db.js';
import { protect } from '../middleware/authMiddleware.js';
import { checkPermission, getVisibleResourceIds } from '../utils/permissions.js';

const router = Router();

// All routes in this file are protected
router.use(protect);

// Team management endpoints
router.get('/:id', async (req, res) => {
    const { id } = req.params;

    // Authorization: Check if the user has at least READER access to the team
    const canView = await checkPermission(req.user, 'team:read', 'team', id);
    if (!canView) {
        return res.status(403).json({ error: 'You are not authorized to view this team.' });
    }

    try {
        const team = await prisma.team.findUnique({
            where: { id },
            include: { projects: true },
        });

        if (!team) {
            return res.status(404).json({ error: 'Team not found.' });
        }

        if (!(await checkPermission(req.user, 'project:read', 'team', id))) team.projects = [];
        res.status(200).json(team);

    } catch (error) {
        console.error('Get team error:', error);
        res.status(500).json({ error: 'Failed to get team.' });
    }
});

// GET /api/v1/teams - List all teams a user has access to
router.get('/', async (req, res) => {
    try {
        const visibleTeamIds = await getVisibleResourceIds(req.user, 'team');
        const teams = await prisma.team.findMany({
            where: { id: { in: visibleTeamIds } }
        });
        res.status(200).json(teams);
    } catch (error) {
        console.error('Get teams error:', error);
        res.status(500).json({ error: 'Failed to retrieve teams.' });
    }
});

// POST /api/v1/teams - Create a new team
router.post('/', async (req, res) => {
    const { name, description, companyId } = req.body;

    if (!name || !companyId) {
        return res.status(400).json({ error: 'Name and companyId are required.' });
    }

    // Authorization: User must have permission to create teams in the parent company.
    const canCreate = await checkPermission(req.user, 'team:create', 'company', companyId);
    if (!canCreate) {
        return res.status(403).json({ error: 'You are not authorized to create a team in this company.' });
    }
    
    try {
        const company = await prisma.company.findUnique({ where: { id: companyId } });
        if (!company) {
            return res.status(404).json({ error: 'Company not found.' });
        }

        const newTeam = await prisma.team.create({
            data: { name, description, companyId }
        });

        // The creator automatically becomes an ADMIN of the new team.
        const adminRole = await prisma.role.findFirst({
            where: {
                name: 'Admin',
                organizationId: company.organizationId
            }
        });

        if (adminRole) {
            await prisma.membership.create({
                data: {
                    userId: req.user.id,
                    teamId: newTeam.id,
                    roleId: adminRole.id
                }
            });
        }

        res.status(201).json(newTeam);

    } catch (error) {
        console.error('Create team error:', error);
        res.status(500).json({ error: 'Failed to create team.' });
    }
});

// PUT /api/v1/teams/:id - Update a team
router.put('/:id', async (req, res) => {
    const { id } = req.params;
    const { name, description } = req.body;

    // Authorization: User must have permission to update the team.
    const canUpdate = await checkPermission(req.user, 'team:update', 'team', id);
    if (!canUpdate) {
        return res.status(403).json({ error: 'You are not authorized to update this team.' });
    }

    try {
        const updatedTeam = await prisma.team.update({
            where: { id },
            data: { name, description }
        });
        res.status(200).json(updatedTeam);
    } catch (error) {
        console.error('Update team error:', error);
        res.status(500).json({ error: 'Failed to update team.' });
    }
});

// DELETE /api/v1/teams/:id - Delete a team
router.delete('/:id', async (req, res) => {
    const { id } = req.params;

    // Authorization: User must have permission to delete the team.
    const canDelete = await checkPermission(req.user, 'team:delete', 'team', id);
    if (!canDelete) {
        return res.status(403).json({ error: 'You are not authorized to delete this team.' });
    }

    try {
        await prisma.team.delete({ where: { id } });
        res.status(204).send();
    } catch (error) {
        console.error('Delete team error:', error);
        res.status(500).json({ error: 'Failed to delete team.' });
    }
});

export default router; 