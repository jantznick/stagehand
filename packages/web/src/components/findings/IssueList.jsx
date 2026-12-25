import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Clock, RotateCcw, Search } from 'lucide-react';
import SeverityBadge from './SeverityBadge';
import { useDebounce } from '../../hooks/useDebounce';
import { SEVERITIES, VERDICTS, deadlineText, request, verdictLabel } from '../../lib/register';

const select = 'min-w-0 w-full sm:w-auto bg-[var(--prussian-blue)] border border-white/20 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-[var(--orange-wheel)]';
const KINDS = [
  { kind: 'all', label: 'All', filter: {} },
  { kind: 'fix', label: 'To fix', filter: { verdict: 'fix' } },
  { kind: 'overdue', label: 'Late', filter: { overdue: '1' } },
  { kind: 'untriaged', label: 'Not judged yet', filter: { verdict: 'untriaged' } },
  { kind: 'recheck', label: 'Look again', filter: { recheck: '1' } },
  { kind: 'waiting', label: 'Waiting for approval', filter: { waiting: '1' } },
];
const CHOICE = ['verdict', 'overdue', 'recheck', 'waiting'];

const IssueRow = ({ issue }) => (
  <Link to={`/findings/${issue.id}`} className="block p-4 hover:bg-white/5 focus:outline-none focus:bg-white/10">
    <div className="flex items-start gap-3">
      <div className="w-16 shrink-0"><SeverityBadge severity={issue.severity} /></div>
      <div className="min-w-0 flex-1 md:flex md:items-start md:gap-6">
        <div className="min-w-0 flex-1">
          <p className="font-medium text-white break-words">{issue.title}</p>
          <p className="mt-0.5 text-sm text-gray-400 break-words">
            {[issue.asset.app && issue.asset.app.name !== issue.asset.name ? `${issue.asset.app.name}: ${issue.asset.name}` : issue.asset.name, issue.packages.slice(0, 2).join(', '),
              issue.openFindings > 1 ? `${issue.openFindings} places` : null, issue.devOnly ? 'only for building' : null].filter(Boolean).join(' · ')}
          </p>
        </div>
        <div className="mt-1 md:mt-0 md:w-52 md:shrink-0 text-sm">
          <p className={VERDICTS[issue.waiting ? 'fix' : issue.verdict]?.style}>{verdictLabel(issue)}{issue.mixed && <span className="text-gray-400"> and others</span>}</p>
          {issue.dueOn && <p className={`flex items-center gap-1 ${issue.overdue ? 'text-red-300 font-semibold' : 'text-gray-400'}`}><Clock size={14} /> {deadlineText(issue.dueOn)}</p>}
          {issue.recheck && <p className="flex items-center gap-1 text-yellow-300"><RotateCcw size={14} /> Look again</p>}
        </div>
      </div>
    </div>
  </Link>
);

/** `filters` are the list's own query fields. `apps` is left out where the app is fixed. */
const IssueList = ({ filters, onChange, app, apps, version }) => {
  const [text, setText] = useState(filters.q || '');
  const [state, setState] = useState({ issues: [], total: 0, pages: 1, counts: {}, page: 1, isLoading: true, error: null });
  const search = useDebounce(text, 300);
  const set = (next) => onChange(Object.fromEntries(Object.entries({ ...filters, ...next }).filter(([, value]) => value)));
  const query = new URLSearchParams({ ...filters, ...(app ? { app } : {}) }).toString();

  useEffect(() => { if (search !== (filters.q || '')) set({ q: search }); }, [search]);

  useEffect(() => {
    let current = true;
    setState((s) => ({ ...s, isLoading: true, error: null }));
    request(`/issues?${query}`)
      .then((data) => current && setState({ ...data, isLoading: false, error: null }))
      .catch((error) => current && setState((s) => ({ ...s, isLoading: false, error: error.message })));
    return () => { current = false; };
  }, [query, version]);

  const more = async () => {
    try {
      const data = await request(`/issues?${query}&page=${state.page + 1}`);
      setState((s) => ({ ...s, ...data, issues: [...s.issues, ...data.issues.filter((i) => !s.issues.some((old) => old.id === i.id))] }));
    } catch (error) {
      setState((s) => ({ ...s, error: error.message }));
    }
  };

  const clear = Object.fromEntries(CHOICE.map((field) => [field, '']));
  const chosen = KINDS.find(({ kind, filter }) => (kind === 'all' ? !CHOICE.some((f) => filters[f]) : Object.entries(filter).every(([k, v]) => filters[k] === v)));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2" role="group" aria-label="What to show">
        {KINDS.filter(({ kind }) => kind === 'all' || state.counts[kind] > 0 || chosen?.kind === kind).map(({ kind, label, filter }) => (
          <button
            key={kind}
            type="button"
            aria-pressed={chosen?.kind === kind}
            onClick={() => set({ ...clear, ...filter })}
            className={`px-3 py-2 rounded-lg text-sm border ${chosen?.kind === kind ? 'bg-[var(--orange-wheel)] text-[var(--prussian-blue)] border-transparent font-semibold' : 'border-white/20 text-gray-200 hover:bg-white/10'}`}
          >
            {label} <span className="opacity-75">{(state.counts[kind] ?? 0).toLocaleString()}</span>
          </button>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
        <label className="relative col-span-2 sm:w-full lg:w-64">
          <Search size={16} className="absolute left-3 top-3 text-gray-400" />
          <input type="search" aria-label="Search" placeholder="Search" value={text} onChange={(e) => setText(e.target.value)} className={`${select} sm:w-full pl-9`} />
        </label>
        {apps && (
          <select aria-label="App" value={filters.app || ''} onChange={(e) => set({ app: e.target.value })} className={select}>
            <option value="">All apps</option>
            {apps.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            <option value="none">Not linked to an app</option>
          </select>
        )}
        <select aria-label="Severity" value={filters.severity || ''} onChange={(e) => set({ severity: e.target.value })} className={select}>
          <option value="">Any severity</option>
          {Object.entries(SEVERITIES).map(([value, { label }]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <select aria-label="Verdict" value={filters.verdict || ''} onChange={(e) => set({ ...clear, verdict: e.target.value })} className={select}>
          <option value="">Any verdict</option>
          {Object.entries(VERDICTS).map(([value, { label }]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <select aria-label="Open or gone" value={filters.status || ''} onChange={(e) => set({ status: e.target.value })} className={select}>
          <option value="">Open</option>
          <option value="gone">Gone</option>
        </select>
      </div>

      {state.error && <p role="alert" className="p-3 rounded-lg bg-red-500/10 text-red-300">{state.error}</p>}
      {!state.error && state.issues.length === 0 && (
        <p className="py-10 text-center text-gray-400">{state.isLoading ? 'Loading...' : 'Nothing here.'}</p>
      )}
      {state.issues.length > 0 && (
        <div className={state.isLoading ? 'opacity-60' : ''}>
          <p className="mb-2 text-sm text-gray-400">{state.total.toLocaleString()} {state.total === 1 ? 'finding' : 'findings'}, worst first</p>
          <div className="rounded-xl border border-white/10 bg-white/5 divide-y divide-white/10 overflow-hidden">
            {state.issues.map((issue) => <IssueRow key={issue.id} issue={issue} />)}
          </div>
          {state.page < state.pages && (
            <button type="button" onClick={more} className="mt-4 w-full py-3 rounded-lg border border-white/20 text-gray-200 hover:bg-white/10">Show more</button>
          )}
        </div>
      )}
    </div>
  );
};

export default IssueList;
