// How findings come in: the whole register, or one scanner's findings for one asset.
import { config } from '../config.js';
import { Board, exclusively } from './board.js';
import { InputError, VERDICTS, expiry, hash, isDay, isRefused, severityOf, toDate, toDay, today } from './model.js';
import { readRule } from './rules.js';

// The register keeps these next to what the scanner said.
const JUDGEMENT = ['verdict', 'why', 'decided_by', 'decided_at', 'judged_watch', 'recheck', 'ticket', 'by_rule', 'due'];
const SEEN = ['status', 'first_seen', 'last_seen', 'gone_at'];
const without = (record, fields) => Object.fromEntries(Object.entries(record).filter(([k]) => !fields.includes(k)));

function checkRecord(record, i) {
  const wrong = (what) => { throw new InputError(`Finding ${i + 1}: ${what}. Nothing was imported.`); };
  if (!record || typeof record !== 'object' || Array.isArray(record)) wrong('not a record');
  for (const field of ['id', 'source', 'target', 'rule']) {
    if (typeof record[field] !== 'string' || !record[field].trim() || record[field].length > 1000) wrong(`"${field}" is missing or too long`);
  }
  for (const field of ['first_seen', 'last_seen', 'gone_at', 'decided_at', 'due']) if (record[field] != null && !isDay(record[field])) wrong(`"${field}" is not a day`);
  if (record.verdict !== undefined && record.verdict !== 'untriaged') {
    if (!VERDICTS.includes(record.verdict)) wrong('the verdict is unknown');
    if (typeof record.why !== 'string' || !record.why.trim()) wrong('there is a verdict without a reason');
    if (!record.decided_at) wrong('there is a verdict without a day');
  }
}

/** Takes over a judgement from the file when it is news. A person's own verdict here always stays. */
function takeJudgement(board, finding, record, ruleExpiry, entries) {
  if (record.verdict === undefined) return;
  const judged = record.verdict !== 'untriaged';
  const seen = judged ? hash(...JUDGEMENT.filter((f) => f !== 'recheck').map((f) => record[f] ?? null)) : 'untriaged';
  if (seen === finding.importedHash) return;
  finding.importedHash = seen;

  const current = finding.verdict;
  if (current?.origin === 'user') return;
  if (current?.origin === 'token' && (!judged || record.decided_at <= current.decidedOn)) return;
  if (!judged) {
    if (current && current.verdict !== 'untriaged') {
      board.judge([finding], { verdict: 'untriaged', why: 'The register took its verdict back.', origin: 'import', decidedBy: 'register', decidedOn: today() });
    }
    return;
  }

  const ticket = record.ticket == null ? null : String(record.ticket);
  const ruleName = record.by_rule || null;
  const why = record.why.trim();
  const same = current && ruleName && current.ruleName === ruleName && current.verdict === record.verdict && current.why === why && current.ticket === ticket;
  if (same) {
    finding.judgedWatch = record.judged_watch ?? String(record.watch ?? '');
    return;
  }
  const entry = {
    verdict: record.verdict, why, ticket, ruleName, origin: 'import', decidedBy: String(record.decided_by || 'unknown'), decidedOn: record.decided_at,
    expiresOn: record.verdict === 'fix' ? null : ruleExpiry.get(ruleName) ?? expiry(record.decided_at),
  };
  const key = JSON.stringify([finding.issueId, entry, record.due ?? null]);
  if (!entries.has(key)) entries.set(key, { entry, due: record.due, findings: [] });
  entries.get(key).findings.push({ finding, record });
}

async function takeRules(tx, organizationId, sent, by) {
  const stored = await tx.rule.findMany({ where: { organizationId } });
  const own = new Set(stored.filter((r) => r.origin !== 'import').map((r) => r.name));
  const rules = sent.map((record, i) => ({ ...readRule(record), record, position: i, decidedBy: String(record.by || by) })).filter((r) => !own.has(r.name));
  if (new Set(rules.map((r) => r.name)).size !== rules.length) throw new InputError('Two rules have the same name. Nothing was imported.');

  const signature = (r) => hash(r.position, r.decidedBy, toDay(r.decidedOn), Object.entries(r.record || {}).sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, v]) => [k, v && typeof v === 'object' ? Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)) : v]));
  let changed = 0;
  const names = new Set(rules.map((r) => r.name));
  for (const old of stored.filter((r) => r.origin === 'import' && !names.has(r.name))) {
    await tx.rule.delete({ where: { id: old.id } });
    changed += 1;
  }
  for (const rule of rules) {
    const data = { ...rule, decidedOn: toDate(rule.decidedOn), expiresOn: toDate(rule.expiresOn), origin: 'import' };
    const old = stored.find((r) => r.name === rule.name);
    if (old && signature(old) === signature(data)) continue;
    await tx.rule.upsert({ where: { organizationId_name: { organizationId, name: rule.name } }, create: { ...data, organizationId }, update: data });
    changed += 1;
  }
  return changed;
}

/** Rules in the order they are tried: the imported ones first, as in their file. */
export async function loadRules(tx, organizationId) {
  const rules = await tx.rule.findMany({ where: { organizationId }, orderBy: [{ position: 'asc' }, { name: 'asc' }] });
  return rules.sort((a, b) => (a.origin !== 'import') - (b.origin !== 'import'))
    .map((r) => ({ ...r, decidedOn: toDay(r.decidedOn), expiresOn: toDay(r.expiresOn) }));
}

/**
 * Puts findings in. `closes(finding)` says which open findings this delivery speaks for: those it doesn't
 * mention are gone. All or nothing, and the same delivery twice changes nothing.
 */
async function takeIn(tx, organizationId, records, { closes, ruleExpiry = new Map(), projectId = null }) {
  const board = await Board.load(tx, organizationId);
  const counts = { received: records.length, refused: 0, new: 0, changed: 0, gone: 0 };
  const mentioned = new Set();
  const entries = new Map();

  for (const full of new Map(records.map((r) => [`${r.source}|${r.id}`, r])).values()) {
    if (isRefused(full.target, config.refusedTargets)) { counts.refused += 1; continue; }
    const at = `${full.source}|${full.id}`;
    mentioned.add(at);
    const record = without(full, [...JUDGEMENT, ...SEEN]);
    const isOpen = full.status !== 'gone';
    let finding = board.findings.get(at);
    const asset = board.asset(record.target, projectId);
    let cameBack = false;
    if (!finding) {
      finding = board.add(record, asset, { firstSeen: full.first_seen ?? today(), lastSeen: full.last_seen ?? today() });
      counts.new += 1;
    } else {
      cameBack = isOpen && !finding.isOpen;
      Object.assign(finding, { record, assetId: asset.id, issueId: board.issue(asset, record).id, severity: severityOf(record.severity), lastSeen: full.last_seen ?? today() });
      if (full.first_seen) finding.firstSeen = full.first_seen;
    }
    finding.isOpen = isOpen;
    finding.goneOn = isOpen ? null : full.gone_at ?? finding.goneOn ?? today();
    board.noticeChange(finding, cameBack);
    takeJudgement(board, finding, full, ruleExpiry, entries);
  }

  // Findings of one issue with the same judgement share one entry.
  for (const { entry, due, findings } of entries.values()) {
    board.judge(findings.map((f) => f.finding), entry, due);
    for (const { finding, record } of findings) {
      finding.judgedWatch = record.judged_watch ?? finding.judgedWatch;
      if (record.recheck) finding.recheck = String(record.recheck);
      else board.noticeChange(finding, false);
    }
  }

  for (const [at, finding] of board.findings) {
    if (finding.isOpen && !mentioned.has(at) && closes(finding)) {
      Object.assign(finding, { isOpen: false, goneOn: today() });
      counts.gone += 1;
    }
  }
  board.followRules(await loadRules(tx, organizationId));
  const saved = await board.save();
  return { ...counts, changed: saved.changed, verdicts: board.newVerdicts.length };
}

/** The register file of the scanning side, version 1, whole. */
export async function importRegister(organizationId, file, by) {
  if (!file || file.version !== 1 || !Array.isArray(file.findings) || (file.rules !== undefined && !Array.isArray(file.rules))) {
    throw new InputError('This is not a register file, version 1: {"version": 1, "findings": [...], "rules": [...]}.');
  }
  file.findings.forEach(checkRecord);
  const text = JSON.stringify(file);
  if (text.includes('\\u0000')) throw new InputError('The file has characters that can\'t be stored. Nothing was imported.');

  return exclusively(organizationId, async (tx) => {
    const ruleChanges = file.rules ? await takeRules(tx, organizationId, file.rules, by) : 0;
    const ruleExpiry = new Map((await loadRules(tx, organizationId)).map((r) => [r.name, r.expiresOn]));
    const sources = new Set(file.findings.filter((f) => !isRefused(f.target, config.refusedTargets)).map((f) => f.source));
    const result = { ...await takeIn(tx, organizationId, file.findings, { closes: (f) => sources.has(f.source), ruleExpiry }), rules: ruleChanges };
    const sha256 = hash(text);
    await tx.registerImport.upsert({
      where: { organizationId_sha256: { organizationId, sha256 } },
      create: { organizationId, sha256, by, result },
      update: { lastSentAt: new Date() },
    });
    return result;
  });
}

/** What one tool found in one asset of a project. It speaks only for its own earlier findings there. */
export function takeScan(project, source, target, records) {
  const complete = records.map((r) => ({ ...r, source, target, id: r.id ?? hash(target, r.rule, r.package ?? null, r.file ?? null).slice(0, 16) }));
  complete.forEach(checkRecord);
  return exclusively(project.organizationId, async (tx) => {
    const result = await takeIn(tx, project.organizationId, complete, {
      closes: (f) => f.source === source && f.record.target === target, projectId: project.id,
    });
    await tx.asset.updateMany({ where: { organizationId: project.organizationId, name: target, projectId: null }, data: { projectId: project.id } });
    return result;
  });
}

/** One finding added by hand or from a list. Nothing else is touched; null if it is already there. */
export function addOne(project, record) {
  const target = `app:${project.id}`;
  const complete = { title: '', severity: 'UNKNOWN', ...record, target, id: hash(target, record.rule, record.package ?? null).slice(0, 16) };
  checkRecord(complete, 0);
  return exclusively(project.organizationId, async (tx) => {
    const at = { organizationId: project.organizationId, source: complete.source, externalId: complete.id };
    if (await tx.finding.findUnique({ where: { organizationId_source_externalId: at } })) return null;
    await takeIn(tx, project.organizationId, [complete], { closes: () => false, projectId: project.id });
    return tx.finding.findUnique({ where: { organizationId_source_externalId: at } });
  });
}
