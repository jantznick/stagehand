// Schemas of the findings register
const string = { type: 'string' };
const day = { type: 'string', format: 'date', nullable: true };
const severity = { type: 'string', enum: ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFO', 'UNKNOWN'] };
const verdict = { type: 'string', enum: ['fix', 'false-positive', 'mitigated', 'not-reachable', 'accepted-risk'] };

export const RegisterFile = {
  type: 'object',
  required: ['version', 'findings'],
  properties: {
    version: { type: 'integer', enum: [1] },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'source', 'target', 'rule'],
        additionalProperties: true,
        properties: { id: string, source: string, target: string, rule: string, severity, title: string, package: string, version: string, file: string, watch: string },
      },
    },
    rules: { type: 'array', items: { type: 'object', additionalProperties: true } },
  },
};

export const Judgement = {
  type: 'object',
  required: ['verdict', 'why'],
  properties: {
    issues: { type: 'array', items: string, description: 'Issue ids; stands for all their open findings' },
    findings: { type: 'array', items: string, description: 'Finding ids, or the ids their scanner gave them' },
    verdict,
    why: { type: 'string', minLength: 15, description: 'The evidence' },
    ticket: { ...string, description: 'Ticket number or link' },
    expiresOn: { ...day, description: 'When to look again; 180 days from now if left out' },
  },
};

export const RegisterRule = {
  type: 'object',
  required: ['verdict', 'why', 'match'],
  properties: { verdict, why: { type: 'string', minLength: 15 }, ticket: string, match: { type: 'object', additionalProperties: string, description: 'Field name and regular expression; all must match' } },
};

export const Issue = {
  type: 'object',
  properties: {
    id: string, title: string, rule: string, severity, packages: { type: 'array', items: string }, sources: { type: 'array', items: string },
    asset: { type: 'object' }, isOpen: { type: 'boolean' }, openFindings: { type: 'integer' }, devOnly: { type: 'boolean' },
    verdict: { type: 'string', enum: ['untriaged', ...verdict.enum] },
    mixed: { type: 'boolean', description: 'Its findings have different verdicts' },
    waiting: { type: 'boolean', description: 'An accepted high or critical risk that no person has approved: it does not count yet' },
    dueOn: day, overdue: { type: 'boolean' }, recheck: { ...string, nullable: true }, expiresOn: day, firstSeen: day, lastSeen: day,
  },
};
