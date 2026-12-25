// The words and rules of the findings register, without the database.
import { createHash } from 'crypto';

export const VERDICTS = ['fix', 'false-positive', 'mitigated', 'not-reachable', 'accepted-risk'];
export const SEVERITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFO', 'UNKNOWN'];
export const MIN_WHY = 15;
const DEADLINE_DAYS = { CRITICAL: 1, HIGH: 7 };
const EXPIRY_DAYS = 180;

/** Something wrong with what was sent. The message goes back to the caller. */
export class InputError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

// Days are 'YYYY-MM-DD' everywhere but in the database. "Today" is the server's day (TZ).
const two = (n) => String(n).padStart(2, '0');
export const today = (now = new Date()) => `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
export const toDate = (day) => (day ? new Date(`${day}T00:00:00Z`) : null);
export const toDay = (date) => (date ? date.toISOString().slice(0, 10) : null);
export const addDays = (day, days) => toDay(new Date(toDate(day).getTime() + days * 24 * 60 * 60 * 1000));
export const isDay = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && !Number.isNaN(toDate(value).getTime()) && toDay(toDate(value)) === value;

export const deadline = (severity, day) => (DEADLINE_DAYS[severity] ? addDays(day, DEADLINE_DAYS[severity]) : null);
export const expiry = (day) => addDays(day, EXPIRY_DAYS);
export const isSerious = (severity) => severity in DEADLINE_DAYS;
export const severityOf = (value) => (SEVERITIES.includes(String(value).toUpperCase()) ? String(value).toUpperCase() : 'UNKNOWN');
export const hash = (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');

export function assetKind(name) {
  const prefix = name.match(/^(local|image|container|app):/)?.[1];
  if (prefix) return prefix === 'local' ? 'folder' : prefix;
  if (/^port \d+$/.test(name)) return 'port';
  if (name.startsWith('/')) return 'server';
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?$/i.test(name) ? 'site' : 'repo';
}

/** Findings with the same key in the same asset are judged together. */
export const issueKey = ({ source, id, rule }) => (/^(CVE|GHSA)-/i.test(rule) ? rule.toUpperCase() : `${source}:${id}`);

/**
 * What applies to a finding now. An accepted high or critical risk only counts when a person who may do so
 * accepted it; until then it is "waiting" and stays a problem with a deadline.
 */
export function stateOf(severity, verdict) {
  if (!verdict || verdict.verdict === 'untriaged') return { verdict: 'untriaged', waiting: false, pressing: true };
  const waiting = verdict.verdict === 'accepted-risk' && isSerious(severity) && !verdict.approvesRisk;
  return { verdict: verdict.verdict, waiting, pressing: waiting || verdict.verdict === 'fix' };
}

/** Whether a name is on the list of things that never come in. Punctuation and case don't matter. */
export function isRefused(name, list) {
  const plain = (value) => value.toLowerCase().replace(/[^a-z0-9]/g, '');
  return list.some((entry) => plain(entry) && plain(name).includes(plain(entry)));
}

export function checkVerdict({ verdict, why, ticket, expiresOn }) {
  if (!VERDICTS.includes(verdict)) throw new InputError(`The verdict must be one of: ${VERDICTS.join(', ')}.`);
  if (typeof why !== 'string' || why.trim().length < MIN_WHY) throw new InputError(`Say why, in ${MIN_WHY} characters or more.`);
  if (why.length > 5000) throw new InputError('The reason is too long (5,000 characters at most).');
  if (ticket != null && (!['string', 'number'].includes(typeof ticket) || String(ticket).length > 300)) throw new InputError('The ticket must be a number or a link.');
  if (expiresOn != null && (!isDay(expiresOn) || expiresOn <= today() || expiresOn > addDays(today(), 366))) {
    throw new InputError('The day to look again must be in the coming year, as YYYY-MM-DD.');
  }
  return {
    verdict,
    why: why.trim(),
    ticket: ticket == null || String(ticket).trim() === '' ? null : String(ticket).trim(),
    expiresOn: verdict === 'fix' ? null : expiresOn ?? expiry(today()),
  };
}
