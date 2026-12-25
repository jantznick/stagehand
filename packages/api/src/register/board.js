// Findings, their issues and their verdicts, loaded together, changed in memory and saved in one go.
import { randomUUID } from 'crypto';
import { isDeepStrictEqual } from 'util';
import { prisma } from '../db.js';
import { SEVERITIES, assetKind, deadline, issueKey, severityOf, stateOf, toDate, toDay, today } from './model.js';
import { matcher } from './rules.js';

const FINDING_DAYS = ['firstSeen', 'lastSeen', 'goneOn', 'dueOn'];
const FINDING_FIELDS = ['assetId', 'issueId', 'record', 'severity', 'isOpen', ...FINDING_DAYS, 'verdictId', 'judgedWatch', 'recheck', 'importedHash'];
const ISSUE_FIELDS = ['title', 'rule', 'packages', 'sources', 'isOpen', 'openFindings', 'severity', 'devOnly', 'verdict', 'mixed', 'waiting', 'dueOn', 'recheck', 'expiresOn', 'firstSeen', 'lastSeen'];

const withDays = (row, fields) => ({ ...row, ...Object.fromEntries(fields.map((f) => [f, toDay(row[f])])) });
const toDates = (data) => Object.fromEntries(Object.entries(data)
  .map(([k, v]) => [k, typeof v === 'string' && ['firstSeen', 'lastSeen', 'goneOn', 'dueOn', 'expiresOn', 'decidedOn'].includes(k) ? toDate(v) : v]));
const pick = (row, fields) => Object.fromEntries(fields.map((f) => [f, row[f] ?? null]));
const differences = (before, now, fields) => {
  const [a, b] = [pick(before, fields), pick(now, fields)];
  return Object.fromEntries(Object.entries(b).filter(([field, value]) => !isDeepStrictEqual(value, a[field])));
};

/** Runs `work` alone for one organization: all of it is saved, or nothing. */
export const exclusively = (organizationId, work) => prisma.$transaction(async (tx) => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${organizationId}))`;
  return work(tx);
}, { timeout: 120_000, maxWait: 60_000 });

export class Board {
  constructor(tx, organizationId) {
    Object.assign(this, { tx, organizationId, assets: new Map(), newAssets: [], issues: new Map(), newIssues: [], findings: new Map(), saved: new Map(), newVerdicts: [], counts: {} });
  }

  /** `where` narrows down the findings; without it everything is loaded. */
  static async load(tx, organizationId, where = {}) {
    const board = new Board(tx, organizationId);
    for (const asset of await tx.asset.findMany({ where: { organizationId } })) board.assets.set(asset.name, asset);
    for (const issue of await tx.issue.findMany({ where: { organizationId }, select: { id: true, assetId: true, key: true } })) {
      board.issues.set(`${issue.assetId}|${issue.key}`, issue);
    }
    for (const row of await tx.finding.findMany({ where: { AND: [{ organizationId }, where] }, include: { verdict: true } })) {
      const finding = withDays(row, FINDING_DAYS);
      if (finding.verdict) finding.verdict = withDays(finding.verdict, ['decidedOn', 'expiresOn']);
      board.findings.set(`${row.source}|${row.externalId}`, finding);
      board.saved.set(row.id, { ...finding });
    }
    return board;
  }

  asset(name, projectId = null) {
    if (!this.assets.has(name)) {
      const asset = { id: randomUUID(), organizationId: this.organizationId, name, kind: assetKind(name), projectId };
      this.assets.set(name, asset);
      this.newAssets.push(asset);
    }
    return this.assets.get(name);
  }

  issue(asset, record) {
    const key = issueKey(record);
    const at = `${asset.id}|${key}`;
    if (!this.issues.has(at)) {
      const issue = { id: randomUUID(), organizationId: this.organizationId, assetId: asset.id, key };
      this.issues.set(at, issue);
      this.newIssues.push(issue);
    }
    return this.issues.get(at);
  }

  add(record, asset, days) {
    const finding = {
      id: randomUUID(), organizationId: this.organizationId, source: record.source, externalId: record.id,
      assetId: asset.id, issueId: this.issue(asset, record).id, record, severity: severityOf(record.severity),
      isOpen: true, goneOn: null, dueOn: null, verdictId: null, verdict: null, judgedWatch: null, recheck: null, importedHash: null, ...days,
    };
    this.findings.set(`${record.source}|${record.id}`, finding);
    return finding;
  }

  /**
   * One new entry in the history of each issue these findings belong to; it applies to the findings from now on.
   * `due` is a deadline that was already set elsewhere.
   */
  judge(findings, entry, due) {
    const byIssue = Map.groupBy(findings, (f) => f.issueId);
    for (const [issueId, group] of byIssue) {
      const verdict = { ticket: null, userId: null, approvesRisk: false, ruleName: null, expiresOn: null, ...entry, id: randomUUID(), issueId, findingIds: group.map((f) => f.id) };
      this.newVerdicts.push(verdict);
      for (const finding of group) this.apply(finding, verdict, due);
    }
  }

  apply(finding, verdict, due) {
    // Wording a reason differently must not move the deadline; judging it again after a change does.
    const running = stateOf(finding.severity, finding.verdict).pressing && finding.verdict && !finding.recheck ? finding.dueOn : null;
    finding.verdict = verdict;
    finding.verdictId = verdict.id;
    finding.judgedWatch = String(finding.record.watch ?? '');
    finding.recheck = null;
    const { pressing } = stateOf(finding.severity, verdict);
    finding.dueOn = pressing && verdict.verdict !== 'untriaged' ? due ?? running ?? deadline(finding.severity, verdict.decidedOn) : null;
  }

  /** A judged finding whose code, version or advisory changed has to be judged again. A rule still covers it. */
  noticeChange(finding, cameBack) {
    const { verdict } = stateOf(finding.severity, finding.verdict);
    if (verdict === 'untriaged' || finding.recheck) return;
    if (verdict === 'fix') {
      if (cameBack) finding.recheck = 'It came back after it was fixed.';
    } else if (finding.judgedWatch !== String(finding.record.watch ?? '')) {
      if (finding.verdict.ruleName) finding.judgedWatch = String(finding.record.watch ?? '');
      else finding.recheck = 'The code, the version or the advisory changed.';
    }
  }

  /** Lets the rules judge what nobody judged by hand. What a rule judged follows the rule when it changes. */
  followRules(rules) {
    const ruleFor = matcher(rules);
    const [judged, dropped] = [new Map(), []];
    for (const finding of this.findings.values()) {
      const current = finding.verdict?.verdict === 'untriaged' ? null : finding.verdict;
      if (!finding.isOpen || (current && !current.ruleName)) continue;
      const rule = ruleFor({ ...finding.record, status: 'open', first_seen: finding.firstSeen });
      if (rule) {
        const same = current && current.ruleName === rule.name && current.verdict === rule.verdict && current.why === rule.why
          && current.ticket === rule.ticket && current.expiresOn === rule.expiresOn;
        if (!same) judged.set(rule, [...(judged.get(rule) || []), finding]);
      } else if (current) dropped.push(finding);
    }
    for (const [rule, findings] of judged) {
      this.judge(findings, {
        verdict: rule.verdict, why: rule.why, ticket: rule.ticket, origin: 'rule', decidedBy: rule.decidedBy,
        ruleName: rule.name, decidedOn: today(), expiresOn: rule.expiresOn,
      });
    }
    if (dropped.length > 0) {
      this.judge(dropped, { verdict: 'untriaged', why: 'The rule that judged this no longer covers it.', origin: 'rule', decidedBy: 'rules', decidedOn: today() });
    }
    return [...judged.values()].flat().length + dropped.length;
  }

  async save() {
    const { tx } = this;
    if (this.newAssets.length > 0) await tx.asset.createMany({ data: this.newAssets });

    const all = [...this.findings.values()];
    const created = all.filter((f) => !this.saved.has(f.id));
    const changed = all.filter((f) => this.saved.has(f.id))
      .map((f) => ({ f, diff: differences(this.saved.get(f.id), f, FINDING_FIELDS) })).filter(({ diff }) => Object.keys(diff).length > 0);
    const touched = new Set([...created, ...changed.map(({ f }) => f)].map((f) => f.issueId));
    for (const { f } of changed) touched.add(this.saved.get(f.id).issueId);

    // New issues are complete from the start; the others are worked out again from all their findings.
    const byIssue = Map.groupBy(created, (f) => f.issueId);
    const fresh = this.newIssues.filter((issue) => byIssue.has(issue.id));
    const isNew = new Set(fresh.map((issue) => issue.id));
    if (fresh.length > 0) {
      await tx.issue.createMany({ data: fresh.map((issue) => ({ ...issue, ...toDates(workOut([...byIssue.get(issue.id), ...changed.map(({ f }) => f).filter((f) => f.issueId === issue.id)])) })) });
    }
    if (this.newVerdicts.length > 0) await tx.verdict.createMany({ data: this.newVerdicts.map(toDates) });
    if (created.length > 0) await tx.finding.createMany({ data: created.map(({ verdict, ...f }) => toDates(f)) });

    // Many findings change in the same way (seen again today, gone): one update for all of those.
    for (const [diff, group] of Map.groupBy(changed, (c) => JSON.stringify(c.diff))) {
      await tx.finding.updateMany({ where: { id: { in: group.map(({ f }) => f.id) } }, data: toDates(JSON.parse(diff)) });
    }
    await refreshIssues(tx, [...touched].filter((id) => !isNew.has(id)));
    return { created: created.length, changed: changed.length };
  }
}

// The verdict an issue shows when its findings differ: the one that needs attention first.
const PRESSURE = ['untriaged', 'fix', 'accepted-risk', 'mitigated', 'not-reachable', 'false-positive'];
const earliest = (days) => days.filter(Boolean).sort()[0] ?? null;

/** Everything about an issue that follows from its findings. */
export function workOut(findings) {
  const open = findings.filter((f) => f.isOpen);
  const shown = [...(open.length > 0 ? open : findings)].sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity));
  const states = shown.map((f) => ({ f, ...stateOf(f.severity, f.verdict) }));
  const waiting = states.some((s) => s.waiting);
  const kinds = new Set(states.map((s) => s.verdict));
  const verdict = PRESSURE.find((v) => kinds.has(v)) ?? 'untriaged';
  const { record, severity } = shown[0];
  const text = (value, max) => String(value ?? '').slice(0, max);
  return {
    title: text(record.title, 300) || text(record.rule, 300),
    rule: text(record.rule, 300),
    packages: [...new Set(shown.map((f) => f.record.package).filter(Boolean).map((p) => text(p, 200)))].sort(),
    sources: [...new Set(shown.map((f) => f.source))].sort(),
    isOpen: open.length > 0,
    openFindings: open.length,
    severity,
    devOnly: shown.every((f) => f.record.dev_only === true),
    verdict,
    mixed: kinds.size > 1,
    waiting,
    dueOn: earliest(open.map((f) => f.dueOn)),
    recheck: open.map((f) => f.recheck).find(Boolean) ?? null,
    expiresOn: earliest(open.map((f) => f.verdict?.expiresOn)),
    firstSeen: earliest(findings.map((f) => f.firstSeen)),
    lastSeen: findings.map((f) => f.lastSeen).sort().at(-1),
  };
}

async function refreshIssues(tx, ids) {
  for (let i = 0; i < ids.length; i += 1000) {
    const issues = await tx.issue.findMany({ where: { id: { in: ids.slice(i, i + 1000) } }, include: { findings: { include: { verdict: true } } } });
    const updates = new Map();
    for (const { findings, ...row } of issues) {
      const before = withDays(row, ['dueOn', 'expiresOn', 'firstSeen', 'lastSeen']);
      const diff = differences(before, findings.length === 0 ? { ...before, isOpen: false, openFindings: 0 } : workOut(findings.map((f) => ({
        ...withDays(f, FINDING_DAYS), verdict: f.verdict && withDays(f.verdict, ['decidedOn', 'expiresOn']),
      }))), ISSUE_FIELDS);
      if (Object.keys(diff).length === 0) continue;
      const at = JSON.stringify(diff);
      updates.set(at, [...(updates.get(at) || []), row.id]);
    }
    for (const [diff, group] of updates) await tx.issue.updateMany({ where: { id: { in: group } }, data: toDates(JSON.parse(diff)) });
  }
}
