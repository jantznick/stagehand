// Findings from outside tools and from hand, turned into the register's records.
import { Octokit } from 'octokit';
import { prisma } from '../db.js';
import { addOne, takeScan } from '../register/intake.js';
import { InputError } from '../register/model.js';
import { decrypt } from './crypto.js';
import { lookupVulnerability, validateVulnerabilityId } from './vulnerabilityLookup.js';

/**
 * Parses a GitHub repository URL to extract the owner and repo name.
 * @param {string} url - The full URL of the repository.
 * @returns {{owner: string, repo: string}|null}
 */
const parseRepoUrl = (url) => {
  if (!url) return null;
  try {
    const parsedUrl = new URL(url);
    if (parsedUrl.hostname !== 'github.com') return null;
    const pathParts = parsedUrl.pathname.split('/').filter(Boolean);
    if (pathParts.length < 2) return null;
    const [owner, repo] = pathParts;
    return { owner, repo: repo.replace('.git', '') };
  } catch (error) {
    console.error('Invalid repository URL:', url, error);
    return null;
  }
};

async function loadProject(projectId) {
  const project = await prisma.project.findUnique({ where: { id: projectId }, include: { team: { include: { company: true } } } });
  if (!project) throw new InputError('Project not found.', 404);
  return { ...project, organizationId: project.team.company.organizationId };
}

/** Adds one finding for a CVE or GHSA number, with what the public databases say about it. Null if it is already there. */
export async function addKnownVulnerability(projectId, vulnerabilityId, { source, package: component, notes, addedBy }) {
  let vulnerability = await prisma.vulnerability.findUnique({ where: { vulnerabilityId } });
  if (!vulnerability) {
    if (!validateVulnerabilityId(vulnerabilityId)) throw new InputError('Vulnerability not found. Use a CVE or GHSA number.', 404);
    vulnerability = await prisma.vulnerability.create({ data: await lookupVulnerability(vulnerabilityId) });
  }
  const text = (value, max) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined);
  const record = {
    source: text(source, 100), rule: vulnerability.vulnerabilityId, severity: vulnerability.severity, title: vulnerability.title.slice(0, 200),
    package: text(component, 200), notes: text(notes, 5000), added_by: addedBy,
  };
  return addOne(await loadProject(projectId), JSON.parse(JSON.stringify(record)));
}

/** Runs one sync and writes down how it went. `collect` gives a project's { source, target, records }, or null to skip it. */
async function sync(link, projectIds, collect) {
  const log = await prisma.integrationSyncLog.create({ data: { ...link, status: 'IN_PROGRESS', startTime: new Date() } });
  const finish = (data) => prisma.integrationSyncLog.update({ where: { id: log.id }, data: { ...data, endTime: new Date() } });
  try {
    const [done, failed] = [[], []];
    let [findingsAdded, findingsUpdated] = [0, 0];
    for (const projectId of projectIds) {
      const project = await loadProject(projectId);
      try {
        const scan = await collect(project);
        if (!scan) continue;
        const result = await takeScan(project, scan.source, scan.target, scan.records);
        findingsAdded += result.new;
        findingsUpdated += result.changed;
        done.push(project.name);
      } catch (error) {
        console.error(`Sync of project ${projectId} failed:`, error.message);
        failed.push(`${project.name}: ${error.message}`);
      }
    }
    await finish({
      status: failed.length > 0 ? 'FAILURE' : 'SUCCESS', findingsAdded, findingsUpdated, syncedProjectsJson: done,
      errorMessage: failed.length > 0 ? failed.join('\n') : null,
    });
  } catch (error) {
    console.error('Sync failed:', error);
    await finish({ status: 'FAILURE', errorMessage: error.message });
  }
}

export const dependabotRecord = ({ security_advisory: advisory, security_vulnerability: vulnerability, dependency, html_url: url }) => ({
  rule: advisory.cve_id || advisory.ghsa_id,
  severity: advisory.severity,
  title: advisory.summary,
  package: dependency?.package?.name,
  file: dependency?.manifest_path,
  dev_only: dependency?.scope === 'development',
  fixed_in: [vulnerability?.first_patched_version?.identifier].filter(Boolean),
  url,
  watch: advisory.updated_at ?? '',
});

/** Dependabot alerts of the projects' GitHub repositories. */
export const syncGitHubFindings = async (integrationId, projectIds) => sync({ scmIntegrationId: integrationId }, projectIds, async (project) => {
  const integration = await prisma.sCMIntegration.findUnique({ where: { id: integrationId } });
  if (integration?.provider !== 'GITHUB') throw new Error('Valid GitHub integration not found.');
  const repository = parseRepoUrl(project.repositoryUrl);
  if (!repository) return null;
  const octokit = new Octokit({ auth: decrypt(integration.encryptedAccessToken) });
  // Every page: an alert that isn't in the answer counts as gone.
  const alerts = await octokit.paginate('GET /repos/{owner}/{repo}/dependabot/alerts', { ...repository, state: 'open', per_page: 100 });
  return { source: 'dependabot', target: repository.repo, records: alerts.filter((a) => a.security_advisory).map(dependabotRecord) };
});

export const snykRecord = ({ issueData, id, pkgName, pkgVersions, version }) => ({
  rule: issueData.identifiers?.CVE?.[0] || issueData.identifiers?.GHSA?.[0] || id,
  severity: issueData.severity,
  title: issueData.title,
  package: pkgName,
  version: version ?? pkgVersions?.[0],
  url: issueData.url,
  watch: String(version ?? pkgVersions?.join(',') ?? ''),
});

/** Issues of the Snyk projects these projects are linked to. */
export const syncSnykFindings = async (integrationId, projectIds) => sync({ securityToolIntegrationId: integrationId }, projectIds, async (project) => {
  const integration = await prisma.securityToolIntegration.findUnique({ where: { id: integrationId } });
  if (!integration) throw new Error('SecurityToolIntegration not found.');
  const { apiToken, orgId } = JSON.parse(decrypt(integration.encryptedCredentials));
  if (!apiToken || !orgId) throw new Error('Integration is missing API token or Organization ID.');
  const snykProjectId = project.toolSpecificIds?.snyk;
  if (!snykProjectId) return null;

  const response = await fetch(`https://api.snyk.io/v1/org/${encodeURIComponent(orgId)}/project/${encodeURIComponent(snykProjectId)}/issues`, {
    method: 'POST', // Snyk API requires POST for filtering issues
    headers: { 'Content-Type': 'application/json', Authorization: `token ${apiToken}` },
    body: JSON.stringify({ filters: { severities: ['critical', 'high', 'medium', 'low'], types: ['vuln'], ignored: false } }),
  });
  if (!response.ok) throw new Error(`Snyk answered ${response.status}.`);
  const { issues } = await response.json();
  return { source: 'snyk', target: `app:${project.id}`, records: issues.filter((i) => !i.isFixed).map(snykRecord) };
});
