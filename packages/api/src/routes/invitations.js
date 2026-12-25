// Invitation routes - OpenAPI documentation moved to packages/api/src/openapi/

import { Router } from 'express';
import crypto from 'crypto';
import React from 'react';
import { PRODUCT_NAME } from 'product';
import { config } from '../config.js';
import { prisma } from '../db.js';
import { protect } from '../middleware/authMiddleware.js';
import { checkPermission, membershipResource } from '../utils/permissions.js';
import { sendEmail } from '../utils/email.js';
import UserInvitation from '../../../emails/emails/UserInvitation.jsx';

const router = Router();
router.use(protect);

// POST /api/v1/invitations/resend - Resend an invitation to a pending user
router.post('/resend', async (req, res) => {
    const { userId } = req.body;
    if (typeof userId !== 'string' || !userId) {
        return res.status(400).json({ error: 'User ID is required.' });
    }

    try {
        const user = await prisma.user.findUnique({ where: { id: userId }, include: { memberships: true } });

        // The link sets the account's password, so it is only for someone who has never signed in, and only
        // from a person who manages every place that account can reach.
        const places = user && !user.password && !user.emailVerified ? user.memberships.map(membershipResource) : [];
        const allowed = await Promise.all(places.map((p) => p && checkPermission(req.user, `${p.level}:members:manage`, p.level, p.id)));
        if (allowed.length === 0 || !allowed.every(Boolean)) {
            return res.status(404).json({ error: 'A pending invitation for this user was not found.' });
        }

        const token = crypto.randomBytes(32).toString('hex');
        await prisma.$transaction([
            prisma.invitation.deleteMany({ where: { userId: user.id } }),
            prisma.invitation.create({
                data: { userId: user.id, email: user.email, token, expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000) },
            }),
        ]);

        const invitationLink = `${config.webUrl}/register?invite_token=${token}`;
        if (config.emailEnabled) {
            await sendEmail({
                to: user.email,
                subject: `You've been invited to ${PRODUCT_NAME}`,
                react: React.createElement(UserInvitation, {
                    inviterName: req.user.email,
                    organizationName: PRODUCT_NAME,
                    inviteLink: invitationLink,
                }),
            });
        }
        res.status(200).json({ message: 'Invitation renewed', invitationLink });
    } catch (error) {
        console.error('Resend invitation error:', error);
        res.status(500).json({ error: 'Failed to resend invitation.' });
    }
});

export default router;
