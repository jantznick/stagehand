// Class rules: "field: regular expression" pairs that must all match. Written for the register's Python tool,
// so values read the way Python prints them (True, None). RE2 can't be slowed down by a clever expression.
import { RE2JS } from 're2js';
import { InputError, checkVerdict, expiry, isDay, today } from './model.js';

const asText = (value) => {
  if (value === undefined) return '';
  if (value === null) return 'None';
  if (typeof value === 'boolean') return value ? 'True' : 'False';
  if (Array.isArray(value)) return `[${value.map((v) => (typeof v === 'string' ? `'${v}'` : asText(v))).join(', ')}]`;
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
};

/** Checks a rule as sent and gives it back ready to store. */
export function readRule(rule) {
  const { name, match } = rule || {};
  if (typeof name !== 'string' || !name.trim() || name.length > 100) throw new InputError('A rule needs a name (100 characters at most).');
  const fields = match && typeof match === 'object' && !Array.isArray(match) ? Object.entries(match) : [];
  if (fields.length === 0 || fields.length > 20) throw new InputError(`Rule "${name}" needs at least one field to match on.`);
  for (const [field, pattern] of fields) {
    if (typeof pattern !== 'string' || pattern.length > 2000) throw new InputError(`Rule "${name}": "${field}" must be a regular expression.`);
    try {
      RE2JS.compile(pattern);
    } catch {
      throw new InputError(`Rule "${name}": the expression for "${field}" can't be read.`);
    }
  }
  const decidedOn = isDay(rule.at) ? rule.at : today();
  const { verdict, why, ticket } = checkVerdict(rule);
  return { name: name.trim(), verdict, why, ticket, match, decidedOn, expiresOn: verdict === 'fix' ? null : expiry(decidedOn) };
}

/** A function that finds the first matching rule for a scanner record. */
export function matcher(rules) {
  const compiled = rules.map((rule) => ({
    rule,
    tests: Object.entries(rule.match).map(([field, pattern]) => ({ field, regex: RE2JS.compile(pattern, RE2JS.CASE_INSENSITIVE), seen: new Map() })),
  }));
  const test = ({ field, regex, seen }, record) => {
    const value = asText(record[field]);
    if (!seen.has(value)) seen.set(value, regex.matcher(value).find());
    return seen.get(value);
  };
  return (record) => compiled.find(({ tests }) => tests.every((t) => test(t, record)))?.rule;
}
