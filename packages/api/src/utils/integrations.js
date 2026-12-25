import { LEVELS, getResourceAncestry } from './permissions.js';

/** The place an integration belongs to, as { type, id }, or null. */
export function integrationResource(integration) {
    const type = LEVELS.find((level) => integration[`${level}Id`]);
    return type ? { type, id: integration[`${type}Id`] } : null;
}

/** Whether an integration's place is the project itself or above it. */
export async function isIntegrationAbove(integration, projectId) {
    const place = integrationResource(integration);
    const ancestry = place && await getResourceAncestry('project', projectId);
    return Boolean(ancestry) && ancestry[place.type] === place.id;
}

/** Whether every project is inside a place. */
export async function areProjectsWithin(projectIds, place) {
    const ancestries = await Promise.all(projectIds.map((id) => getResourceAncestry('project', id)));
    return ancestries.every((a) => a && a[place.type] === place.id);
}

/** An integration as the API shows it: tokens and credentials stay on the server, encrypted or not. */
export function withoutSecrets({ encryptedAccessToken, encryptedRefreshToken, encryptedCredentials, ...rest }) {
    return rest;
}
