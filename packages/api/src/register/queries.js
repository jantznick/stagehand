// Reading the register: who sees what, filters, order, totals and export.
import { prisma } from '../db.js';
import { InputError, SEVERITIES, VERDICTS, isSerious, stateOf, toDate, toDay, today } from './model.js';

/** Only findings in apps this caller may read; what isn't linked to an app needs the whole organization. */
export const visible = (access) => ({
  organizationId: access.organizationId,
  ...(access.everything ? {} : { asset: { projectId: { in: access.projectIds } } }),
});

const list = (value) => String(value).split(',').map((s) => s.trim()).filter(Boolean);
const on = (value) => value === '1' || value === 'true';

const appFilter = (app) => (app ? [{ asset: { projectId: app === 'none' ? null : String(app) } }] : []);

export function issueFilter(access, q) {
  const now = toDate(today());
  const AND = [visible(access), { isOpen: q.status !== 'gone' }, ...appFilter(q.app)];
  if (q.severity) {
    const severities = list(q.severity);
    if (!severities.every((s) => SEVERITIES.includes(s))) throw new InputError('Unknown severity.');
    AND.push({ severity: { in: severities } });
  }
  if (q.verdict) {
    const verdicts = list(q.verdict);
    if (!verdicts.every((v) => ['untriaged', ...VERDICTS].includes(v))) throw new InputError('Unknown verdict.');
    AND.push({ verdict: { in: verdicts } });
  }
  if (q.source) AND.push({ sources: { hasSome: list(q.source) } });
  if (on(q.overdue)) AND.push({ dueOn: { lt: now } });
  if (on(q.recheck)) AND.push({ OR: [{ recheck: { not: null } }, { expiresOn: { lt: now } }] });
  if (on(q.waiting)) AND.push({ waiting: true });
  if (typeof q.q === 'string' && q.q.trim()) {
    const contains = { contains: q.q.trim().slice(0, 200), mode: 'insensitive' };
    AND.push({ OR: [{ title: contains }, { rule: contains }, { packages: { has: q.q.trim() } }, { asset: { name: contains } }, { asset: { project: { name: contains } } }] });
  }
  return { AND };
}

// Severity, then public before home-only, then what runs before what only builds, then the nearest deadline.
export const RISK_ORDER = [
  { severity: 'asc' },
  { asset: { project: { isExternallyExposed: { sort: 'desc', nulls: 'last' } } } },
  { devOnly: 'asc' },
  { dueOn: { sort: 'asc', nulls: 'last' } },
  { id: 'asc' },
];

const assetView = ({ id, name, kind, project }) => ({
  id, kind, name: kind === 'app' ? project?.name ?? 'Removed app' : name.replace(/^(local|image|container):/, ''), app: project && { id: project.id, name: project.name, isPublic: project.isExternallyExposed === true },
});
export const ASSET = { include: { project: { select: { id: true, name: true, isExternallyExposed: true } } } };

const issueView = ({ organizationId, assetId, asset, findings, verdicts, dueOn, expiresOn, firstSeen, lastSeen, recheck, ...issue }) => ({
  ...issue,
  asset: assetView(asset),
  dueOn: toDay(dueOn),
  overdue: Boolean(dueOn && toDay(dueOn) < today()),
  expiresOn: toDay(expiresOn),
  recheck: recheck ?? (expiresOn && toDay(expiresOn) < today() ? 'The verdict is past its date.' : null),
  firstSeen: toDay(firstSeen),
  lastSeen: toDay(lastSeen),
});

export async function listIssues(access, q) {
  const take = Math.min(Math.max(Number.parseInt(q.limit, 10) || 50, 1), 200);
  const page = Math.max(Number.parseInt(q.page, 10) || 1, 1);
  const where = issueFilter(access, q);
  // How many there are of each kind in the chosen app, whatever the other filters
  const count = (filter) => prisma.issue.count({ where: issueFilter(access, { app: q.app, ...filter }) });
  const kinds = { all: {}, untriaged: { verdict: 'untriaged' }, fix: { verdict: 'fix' }, overdue: { overdue: '1' }, recheck: { recheck: '1' }, waiting: { waiting: '1' } };
  const [counts, total, rows] = await Promise.all([
    Promise.all(Object.entries(kinds).map(async ([kind, filter]) => [kind, await count(filter)])),
    prisma.issue.count({ where }),
    prisma.issue.findMany({ where, include: { asset: ASSET }, orderBy: RISK_ORDER, skip: (page - 1) * take, take }),
  ]);
  return { total, page, pages: Math.ceil(total / take), counts: Object.fromEntries(counts), issues: rows.map(issueView) };
}

const verdictView = ({ id, verdict, why, ticket, origin, decidedBy, approvesRisk, ruleName, decidedOn, expiresOn, findingIds, createdAt }) => ({
  id, verdict, why, ticket, origin, decidedBy, approvesRisk, ruleName, decidedOn: toDay(decidedOn), expiresOn: toDay(expiresOn), findingIds, createdAt,
});

export async function getIssue(access, id) {
  const issue = await prisma.issue.findFirst({
    where: { AND: [visible(access), { id }] },
    include: {
      asset: ASSET,
      findings: { include: { verdict: true }, orderBy: [{ isOpen: 'desc' }, { severity: 'asc' }, { externalId: 'asc' }] },
      verdicts: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] },
    },
  });
  if (!issue) return null;
  return {
    ...issueView(issue),
    findings: issue.findings.map((f) => ({
      id: f.id, externalId: f.externalId, source: f.source, severity: f.severity, isOpen: f.isOpen, record: f.record,
      firstSeen: toDay(f.firstSeen), lastSeen: toDay(f.lastSeen), goneOn: toDay(f.goneOn), dueOn: toDay(f.dueOn), recheck: f.recheck,
      ...stateOf(f.severity, f.verdict), verdictId: f.verdictId,
    })),
    history: issue.verdicts.map(verdictView),
    mayJudge: await access.may('judge', issue.asset.projectId),
    mayAcceptRisk: await access.mayAcceptRisk(issue.asset.projectId),
  };
}

/** Totals per finding, under the same names as the register's own summary. */
export async function summarize(access, q = {}) {
  const findings = await prisma.finding.findMany({
    where: { AND: [visible(access), ...appFilter(q.app)] },
    select: { source: true, severity: true, isOpen: true, dueOn: true, recheck: true, verdict: { select: { verdict: true, approvesRisk: true, expiresOn: true } } },
  });
  const [open, now] = [findings.filter((f) => f.isOpen), today()];
  const states = open.map((f) => ({ ...f, ...stateOf(f.severity, f.verdict), expiresOn: toDay(f.verdict?.expiresOn) }));
  const count = (rows, key) => rows.reduce((all, row) => ({ ...all, [row[key]]: (all[row[key]] || 0) + 1 }), {});
  return {
    open: open.length,
    gone: findings.length - open.length,
    verdicts: count(states, 'verdict'),
    high_critical: count(states.filter((f) => isSerious(f.severity)), 'verdict'),
    by_severity: count(states, 'severity'),
    by_source: count(states, 'source'),
    overdue: states.filter((f) => f.dueOn && toDay(f.dueOn) < now).length,
    recheck: states.filter((f) => f.recheck || (f.expiresOn && f.expiresOn < now)).length,
    waiting: states.filter((f) => f.waiting).length,
    issues: await prisma.issue.count({ where: { AND: [visible(access), { isOpen: true }, ...appFilter(q.app)] } }),
  };
}

/** Every finding as a flat record in the register's own shape. */
export async function exportFindings(access, q) {
  const status = q.status === 'open' || q.status === 'gone' ? [{ isOpen: q.status === 'open' }] : [];
  const rows = await prisma.finding.findMany({
    where: { AND: [visible(access), ...status, ...appFilter(q.app)] }, include: { verdict: true, asset: ASSET }, orderBy: [{ severity: 'asc' }, { source: 'asc' }, { externalId: 'asc' }],
  });
  return rows.map((f) => {
    const state = stateOf(f.severity, f.verdict);
    const v = state.verdict === 'untriaged' ? null : f.verdict;
    const late = v?.expiresOn && toDay(v.expiresOn) < today();
    return {
      ...f.record,
      app: f.asset.project?.name ?? null,
      issue: f.issueId,
      verdict: state.verdict,
      why: v?.why ?? '',
      decided_by: v?.decidedBy ?? '',
      decided_at: toDay(v?.decidedOn),
      judged_watch: v ? f.judgedWatch : '',
      by_rule: v?.ruleName ?? null,
      ticket: v?.ticket ?? null,
      due: toDay(f.dueOn),
      expires: toDay(v?.expiresOn),
      recheck: f.recheck ?? (late ? 'The verdict is past its date.' : ''),
      waiting: state.waiting,
      status: f.isOpen ? 'open' : 'gone',
      first_seen: toDay(f.firstSeen),
      last_seen: toDay(f.lastSeen),
      gone_at: toDay(f.goneOn),
    };
  });
}

const COLUMNS = ['id', 'source', 'app', 'target', 'rule', 'severity', 'title', 'package', 'version', 'file', 'line', 'verdict', 'waiting', 'why', 'decided_by', 'decided_at',
  'first_seen', 'last_seen', 'status', 'due', 'expires', 'ticket', 'recheck'];

export function toCsv(rows) {
  const cell = (value) => {
    let text = value == null ? '' : String(value);
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`; // a spreadsheet must not run it as a formula
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return [COLUMNS, ...rows.map((row) => COLUMNS.map((c) => row[c]))].map((line) => line.map(cell).join(',')).join('\r\n').concat('\r\n');
}
