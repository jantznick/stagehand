// Membership routes - OpenAPI documentation moved to packages/api/src/openapi/

import { Router } from 'express';
import crypto from 'crypto';
import React from 'react';
import { PRODUCT_NAME } from 'product';
import { config } from '../config.js';
import { prisma } from '../db.js';
import { protect } from '../middleware/authMiddleware.js';
import {
    LEVELS, checkPermission, getEffectiveActions, getMemberOrganizationIds, getResourceAncestry,
    isResourceType, membershipResource, resolveGrantableRole,
} from '../utils/permissions.js';
import { getMembershipDetails } from '../utils/membership.js';
import { sendEmail } from '../utils/email.js';
import UserInvitation from '../../../emails/emails/UserInvitation.jsx';

const router = Router();
router.use(protect);

const include = {
    user: { select: { id: true, email: true, emailVerified: true } },
    role: { select: { id: true, name: true } },
};

// How the web app shows a member
const present = ({ user, role, ...m }) => ({
    ...m,
    role,
    effectiveRole: role.name.toUpperCase(),
    roleSourceId: membershipResource(m)?.id,
    user: { id: user.id, email: user.email, status: user.emailVerified ? 'ACTIVE' : 'PENDING' },
});

// The membership and the place it is about, if the signed-in person manages members there.
async function manageable(req, res) {
    const membership = await prisma.membership.findUnique({ where: { id: req.params.membershipId } });
    const resource = membership && membershipResource(membership);
    if (!resource || !(await checkPermission(req.user, `${resource.level}:members:manage`, resource.level, resource.id))) {
        res.status(404).json({ error: 'Membership not found, or you are not authorized to manage it.' });
        return null;
    }
    return { membership, resource };
}

// Get members for a resource
router.get('/', async (req, res) => {
    const resourceType = LEVELS.find((level) => req.query[`${level}Id`]);
    if (!resourceType) return res.status(400).json({ error: 'A resource ID must be provided.' });
    const resourceId = req.query[`${resourceType}Id`];

    try {
        const actions = await getEffectiveActions(req.user, resourceType, resourceId);
        if (!actions.has(`${resourceType}:read`)) {
            return res.status(403).json({ error: 'You are not authorized to view members of this resource.' });
        }

        const members = (await prisma.membership.findMany({
            where: { [`${resourceType}Id`]: resourceId, userId: { not: null } },
            include,
            orderBy: { createdAt: 'asc' },
        })).map(present);

        // Someone who manages this place from higher up is not in the list; the page needs to know they may.
        if (actions.has(`${resourceType}:members:manage`) && !members.some((m) => m.user.id === req.user.id)) {
            members.push({
                id: null,
                user: { id: req.user.id, email: req.user.email, status: 'ACTIVE' },
                effectiveRole: 'ADMIN',
                roleSource: 'Access from a higher level',
            });
        }
        res.json(members);
    } catch (error) {
        console.error(`Error fetching members for ${resourceType}:`, error);
        res.status(500).json({ error: 'An error occurred while fetching members.' });
    }
});

// Add a member to a resource
router.post('/', async (req, res) => {
    const { roleId, role, resourceId, resourceType } = req.body;
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';

    if (!/^[^\s@]+@[^\s@]+$/.test(email) || !(roleId || role) || !resourceId || !isResourceType(resourceType)) {
        return res.status(400).json({ error: 'Email, role, resourceId, and resourceType are required.' });
    }

    try {
        if (!(await checkPermission(req.user, `${resourceType}:members:manage`, resourceType, resourceId))) {
            return res.status(403).json({ error: 'You are not authorized to add members to this resource.' });
        }
        const grant = await resolveGrantableRole(req.user, resourceType, resourceId, { roleId, role });
        if (!grant) return res.status(400).json({ error: 'That role cannot be given here.' });

        const existing = await prisma.user.findUnique({ where: { email } });
        // The invitation link sets an account's password, so an account that is still waiting for its first
        // sign-in in one organization isn't given access in another.
        if (existing && !existing.emailVerified && !existing.password) {
            const { organization } = await getResourceAncestry(resourceType, resourceId);
            if ((await getMemberOrganizationIds(existing)).some((id) => id !== organization)) {
                return res.status(409).json({ error: 'This person has to finish signing up first. Try again after that.' });
            }
        }
        const token = existing ? null : crypto.randomBytes(32).toString('hex');
        const membership = await prisma.membership.create({
            data: {
                role: { connect: { id: grant.id } },
                [resourceType]: { connect: { id: resourceId } },
                user: existing
                    ? { connect: { id: existing.id } }
                    : { create: { email, invitation: { create: { email, token, expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000) } } } },
            },
            include,
        });

        const invitationLink = token && `${config.webUrl}/register?invite_token=${token}`;
        if (invitationLink && config.emailEnabled) {
            const itemName = (await getMembershipDetails(resourceType, resourceId)) || PRODUCT_NAME;
            await sendEmail({
                to: email,
                subject: `You've been invited to join ${itemName}`,
                react: React.createElement(UserInvitation, {
                    inviterName: req.user.email,
                    organizationName: itemName,
                    inviteLink: invitationLink,
                }),
            });
        }
        res.status(201).json({ ...present(membership), invitationLink });
    } catch (error) {
        if (error.code === 'P2002') {
            return res.status(409).json({ error: 'This person is already a member here.' });
        }
        console.error('Error adding member:', error);
        res.status(500).json({ error: 'An error occurred while adding the member.' });
    }
});

// Remove a member from a resource
router.delete('/:membershipId', async (req, res) => {
    try {
        const found = await manageable(req, res);
        if (!found) return;
        await prisma.membership.delete({ where: { id: found.membership.id } });
        res.status(204).send();
    } catch (error) {
        console.error('Error removing member:', error);
        res.status(500).json({ error: 'An error occurred while removing the member.' });
    }
});

// Update a member's role
router.put('/:membershipId', async (req, res) => {
    const { roleId, role } = req.body;
    if (!roleId && !role) return res.status(400).json({ error: 'A role is required.' });

    try {
        const found = await manageable(req, res);
        if (!found) return;
        const grant = await resolveGrantableRole(req.user, found.resource.level, found.resource.id, { roleId, role });
        if (!grant) return res.status(400).json({ error: 'That role cannot be given here.' });

        const updated = await prisma.membership.update({
            where: { id: found.membership.id },
            data: { roleId: grant.id },
            include,
        });
        res.json(updated.user ? present(updated) : updated);
    } catch (error) {
        console.error('Error updating member role:', error);
        res.status(500).json({ error: 'An error occurred while updating the member role.' });
    }
});

export default router;
