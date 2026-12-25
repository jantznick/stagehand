// The findings register: issues, verdicts, rules, import and export. For people and for programs with a token.
import express, { Router } from 'express';
import { config } from '../config.js';
import { prisma } from '../db.js';
import { allow, createToken, mayRead, peopleOnly, registerAccess, tokenView } from '../middleware/registerAccess.js';
import { Board, exclusively } from '../register/board.js';
import { importRegister, loadRules } from '../register/intake.js';
import { InputError, checkVerdict, isSerious, toDate, today } from '../register/model.js';
import { ASSET, exportFindings, getIssue, listIssues, summarize, toCsv, visible } from '../register/queries.js';
import { readRule } from '../register/rules.js';

const router = Router();
const guard = (kind) => [registerAccess, allow(kind)];

router.post('/import/register', ...guard('import'), express.json({ limit: '25mb' }), async (req, res) => {
  res.json(await importRegister(req.access.organizationId, req.body, req.access.who.decidedBy));
});

router.get('/issues', registerAccess, mayRead, async (req, res) => { res.json(await listIssues(req.access, req.query)); });

router.get('/issues/:id', registerAccess, mayRead, async (req, res) => {
  const issue = await getIssue(req.access, req.params.id);
  if (!issue) return res.status(404).json({ error: 'Issue not found.' });
  return res.json({ ...issue, ticketUrl: config.ticketUrl });
});

router.get('/summary', registerAccess, mayRead, async (req, res) => { res.json(await summarize(req.access, req.query)); });

router.get('/export', registerAccess, mayRead, async (req, res) => {
  const findings = await exportFindings(req.access, req.query);
  if (req.query.format === 'csv') return res.type('text/csv').attachment('findings.csv').send(toCsv(findings));
  const rules = req.access.everything ? await loadRules(prisma, req.access.organizationId) : [];
  return res.json({ version: 1, findings, rules: rules.map(ruleView) });
});

/**
 * One verdict for one or more issues, or for single findings (their id here or the scanner's own).
 * An issue means all of its open findings.
 */
router.post('/verdicts', registerAccess, async (req, res) => {
  const { access } = req;
  const { issues = [], findings = [] } = req.body;
  const ids = [issues, findings].flat();
  if (![issues, findings].every(Array.isArray) || ids.length === 0 || ids.length > 1000 || !ids.every((id) => typeof id === 'string')) {
    throw new InputError('Say which issues or findings this is about (1,000 at most).');
  }
  const judgement = checkVerdict(req.body);

  const result = await exclusively(access.organizationId, async (tx) => {
    const board = await Board.load(tx, access.organizationId, {
      AND: [visible(access), { OR: [{ issueId: { in: issues }, isOpen: true }, { id: { in: findings } }, { externalId: { in: findings } }] }],
    });
    const found = [...board.findings.values()];
    const missing = [
      ...issues.filter((id) => !found.some((f) => f.issueId === id)),
      ...findings.filter((id) => !found.some((f) => f.id === id || f.externalId === id)),
    ];
    if (missing.length > 0) throw new InputError(`Not found, or not open any more: ${missing.slice(0, 5).join(', ')}.`, 404);
    if (findings.some((id) => found.filter((f) => f.externalId === id).length > 1)) throw new InputError('Two scanners use that id. Use the finding\'s id from here.');

    const projectOf = new Map([...board.assets.values()].map((a) => [a.id, a.projectId]));
    const projects = [...new Set(found.map((f) => projectOf.get(f.assetId)))];
    for (const project of projects) {
      if (!(await access.may('judge', project))) throw new InputError('You do not have permission to judge this.', 403);
    }
    let approvesRisk = judgement.verdict === 'accepted-risk' && access.who.origin === 'user';
    for (const project of approvesRisk ? projects : []) approvesRisk = approvesRisk && await access.mayAcceptRisk(project);

    board.judge(found, { ...judgement, ...access.who, approvesRisk, decidedOn: today() });
    await board.save();
    return {
      findings: found.length,
      issues: new Set(found.map((f) => f.issueId)).size,
      waiting: judgement.verdict === 'accepted-risk' && !approvesRisk && found.some((f) => isSerious(f.severity)),
    };
  });
  res.status(201).json(result);
});

function ruleView({ name, verdict, why, ticket, match, origin, decidedBy, decidedOn, expiresOn }) {
  return { name, verdict, why, ticket, match, by: decidedBy, at: decidedOn, expires: expiresOn, origin };
}

router.get('/rules', ...guard('read'), async (req, res) => {
  res.json((await loadRules(prisma, req.access.organizationId)).map(ruleView));
});

const mayRule = async (req, res, next) => {
  const { access } = req;
  if (await access.may(access.who.origin === 'token' ? 'judge' : 'manage')) return next();
  return res.status(403).json({ error: 'You do not have permission to do this.' });
};

const followRules = async (tx, organizationId) => {
  const board = await Board.load(tx, organizationId);
  const findings = board.followRules(await loadRules(tx, organizationId));
  await board.save();
  return findings;
};

router.put('/rules/:name', registerAccess, mayRule, async (req, res) => {
  const { organizationId, who } = req.access;
  const rule = readRule({ ...req.body, name: req.params.name, at: undefined });
  const findings = await exclusively(organizationId, async (tx) => {
    const last = await tx.rule.aggregate({ where: { organizationId }, _max: { position: true } });
    const data = { ...rule, decidedOn: toDate(rule.decidedOn), expiresOn: toDate(rule.expiresOn), origin: who.origin, decidedBy: who.decidedBy };
    await tx.rule.upsert({
      where: { organizationId_name: { organizationId, name: rule.name } },
      create: { ...data, organizationId, position: (last._max.position ?? -1) + 1 },
      update: data,
    });
    return followRules(tx, organizationId);
  });
  res.json({ findings });
});

router.delete('/rules/:name', registerAccess, mayRule, async (req, res) => {
  const { organizationId } = req.access;
  const findings = await exclusively(organizationId, async (tx) => {
    const { count } = await tx.rule.deleteMany({ where: { organizationId, name: req.params.name } });
    if (count === 0) throw new InputError('Rule not found.', 404);
    return followRules(tx, organizationId);
  });
  res.json({ findings });
});

// What findings can be in, and which app each belongs to.
router.get('/assets', ...guard('read'), async (req, res) => {
  const assets = await prisma.asset.findMany({
    where: { organizationId: req.access.organizationId, ...(req.query.app === 'none' ? { projectId: null } : {}) },
    include: { ...ASSET.include, _count: { select: { issues: { where: { isOpen: true } } } } },
    orderBy: { name: 'asc' },
  });
  res.json(assets.map(({ id, name, kind, project, _count }) => ({ id, name, kind, app: project, openIssues: _count.issues })));
});

router.patch('/assets/:id', ...guard('manage'), peopleOnly, async (req, res) => {
  const { organizationId } = req.access;
  const { projectId } = req.body;
  if (projectId !== null && typeof projectId !== 'string') throw new InputError('projectId must be an app, or null.');
  if (projectId && !(await prisma.project.findFirst({ where: { id: projectId, team: { company: { organizationId } } } }))) throw new InputError('App not found.', 404);
  const { count } = await prisma.asset.updateMany({ where: { id: req.params.id, organizationId }, data: { projectId } });
  if (count === 0) throw new InputError('Not found.', 404);
  res.json({ id: req.params.id, projectId });
});

// Access for programs
router.get('/tokens', ...guard('manage'), peopleOnly, async (req, res) => {
  const tokens = await prisma.apiToken.findMany({ where: { organizationId: req.access.organizationId }, orderBy: { createdAt: 'desc' } });
  res.json(tokens.map(tokenView));
});

router.post('/tokens', ...guard('manage'), peopleOnly, async (req, res) => {
  const { name, scopes } = req.body;
  res.status(201).json(await createToken({ organizationId: req.access.organizationId, name, scopes, createdBy: req.access.who.decidedBy }));
});

router.delete('/tokens/:id', ...guard('manage'), peopleOnly, async (req, res) => {
  const { count } = await prisma.apiToken.updateMany({ where: { id: req.params.id, organizationId: req.access.organizationId, revokedAt: null }, data: { revokedAt: new Date() } });
  if (count === 0) throw new InputError('Token not found.', 404);
  res.json({ message: 'The token no longer works.' });
});

export default router;
