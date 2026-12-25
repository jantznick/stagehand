import { prisma } from '../db.js';

// A list of hostnames/subdomains to ignore (e.g., for admin panels or marketing sites)
const IGNORED_HOSTNAMES = ['www', 'app', 'api', 'admin', 'status', 'localhost'];

/**
 * Finds the organization from the first part of the host name ("acme" in acme.example.com)
 * and attaches it, with its features, to `req.organization`. It says which sign-in page this is;
 * it never grants access: that is always checkPermission.
 */
export const instanceResolver = async (req, res, next) => {
    try {
        // req.hostname follows X-Forwarded-Host from the one trusted proxy.
        const subdomain = String(req.hostname || '').split('.')[0].toLowerCase();
        if (!subdomain || IGNORED_HOSTNAMES.includes(subdomain)) return next();

        const organization = await prisma.organization.findUnique({
            where: { hostname: subdomain },
            include: { plan: { include: { features: true } }, features: { include: { feature: true } } },
        });
        if (!organization) {
            return res.status(404).json({ error: 'Organization instance not found.' });
        }

        // The plan's features, then the organization's own overrides.
        const features = {};
        for (const feature of organization.plan?.features || []) features[feature.key] = 'ACTIVE';
        for (const own of organization.features) features[own.feature.key] = own.status;

        req.organization = {
            id: organization.id,
            name: organization.name,
            hostname: organization.hostname,
            plan: organization.plan ? { id: organization.plan.id, name: organization.plan.name } : null,
            features,
        };
        return next();
    } catch (error) {
        console.error('Error in instanceResolver middleware:', error);
        return res.status(500).json({ error: 'Internal Server Error' });
    }
};
