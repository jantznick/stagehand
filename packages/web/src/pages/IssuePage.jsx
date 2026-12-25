import React, { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import SeverityBadge from '../components/findings/SeverityBadge';
import VerdictForm from '../components/findings/VerdictForm';
import { deadlineText, isLink, request, showDay, verdictLabel } from '../lib/register';

const card = 'rounded-xl border border-white/10 bg-white/5 p-4 md:p-6';
const link = 'text-[var(--xanthous)] underline break-all';

const Ticket = ({ ticket, template }) => {
  const href = isLink(ticket) ? ticket : template && /^\d+$/.test(ticket) ? template.replace('{id}', ticket) : null;
  return href ? <a href={href} target="_blank" rel="noopener noreferrer" className={link}>{isLink(ticket) ? 'Ticket' : `Ticket ${ticket}`}</a> : <span>Ticket {ticket}</span>;
};

const Entry = ({ entry, ticketUrl, total }) => (
  <div>
    <p className="font-semibold text-white">{verdictLabel(entry)}{total > 1 && entry.findingIds.length < total && <span className="font-normal text-gray-400"> for {entry.findingIds.length} of {total} places</span>}</p>
    <p className="mt-1 whitespace-pre-wrap break-words text-gray-200">{entry.why}</p>
    <p className="mt-1 text-sm text-gray-400">
      {entry.decidedBy}, {showDay(entry.decidedOn)}{entry.ruleName && `, rule "${entry.ruleName}"`}{entry.approvesRisk && ', approved'}
      {entry.ticket && <> · <Ticket ticket={entry.ticket} template={ticketUrl} /></>}
      {entry.expiresOn && <> · look again {showDay(entry.expiresOn)}</>}
    </p>
  </div>
);

const Fact = ({ name, children }) => (children ? (
  <div className="sm:flex sm:gap-4"><dt className="text-gray-400 sm:w-32 sm:shrink-0">{name}</dt><dd className="min-w-0 break-words text-gray-100">{children}</dd></div>
) : null);

const Place = ({ finding, showVerdict }) => {
  const { record } = finding;
  const url = [record.url, record.file].find(isLink);
  return (
    <li className="py-4 first:pt-0 last:pb-0">
      <dl className="space-y-1 text-sm">
        <Fact name="Package">{record.package && `${record.package} ${record.version ?? ''}`}</Fact>
        <Fact name="Fixed in">{Array.isArray(record.fixed_in) ? record.fixed_in.join(', ') : null}</Fact>
        <Fact name="Where">{url ? <a href={url} target="_blank" rel="noopener noreferrer" className={link}>{url}</a> : record.file && `${record.file}${record.line ? `, line ${record.line}` : ''}`}</Fact>
        <Fact name="CVEs">{Array.isArray(record.cves) ? record.cves.join(', ') : null}</Fact>
        <Fact name="Notes">{typeof record.notes === 'string' ? record.notes : null}</Fact>
        <Fact name="Used for">{record.dev_only === true ? 'Only for building' : null}</Fact>
        <Fact name="Found by">{finding.source}</Fact>
        <Fact name="Seen">{finding.isOpen ? `${showDay(finding.firstSeen)} to ${showDay(finding.lastSeen)}` : `Gone since ${showDay(finding.goneOn)}`}</Fact>
        {showVerdict && <Fact name="Verdict">{verdictLabel(finding)}</Fact>}
      </dl>
      <details className="mt-2 text-sm text-gray-400">
        <summary className="cursor-pointer">Everything the scanner said</summary>
        <pre className="mt-2 p-3 rounded-lg bg-black/30 overflow-x-auto text-xs">{JSON.stringify(record, null, 2)}</pre>
      </details>
    </li>
  );
};

const IssuePage = () => {
  const { issueId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const [issue, setIssue] = useState(null);
  const [error, setError] = useState(null);
  const [isJudging, setIsJudging] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await request(`/issues/${issueId}`);
      setIssue(data);
      setIsJudging(data.mayJudge && data.isOpen && (data.verdict === 'untriaged' || (data.waiting && data.mayAcceptRisk)));
      setError(null);
    } catch (e) {
      setError(e.status === 404 ? 'This finding isn\'t here, or you can\'t see it.' : e.message);
    }
  }, [issueId]);
  useEffect(() => { load(); }, [load]);

  const back = (
    <button type="button" onClick={() => (location.key === 'default' ? navigate('/findings') : navigate(-1))} className="flex items-center gap-2 py-2 text-gray-300 hover:text-white">
      <ArrowLeft size={18} /> Findings
    </button>
  );
  if (error || !issue) return <div className="p-4 md:p-8">{back}<p className="py-10 text-center text-gray-400">{error || 'Loading...'}</p></div>;

  const current = issue.history.filter((entry) => issue.findings.some((f) => f.isOpen && f.verdictId === entry.id));
  const now = (current.length > 0 ? current : issue.history.slice(0, 1)).map((entry) => ({ ...entry, waiting: issue.findings.some((f) => f.verdictId === entry.id && f.waiting) }));
  const older = issue.history.filter((entry) => !now.some((n) => n.id === entry.id));
  const isAdvisory = /^(CVE|GHSA)-/i.test(issue.rule);

  return (
    <div className="p-4 md:p-8 w-full max-w-4xl space-y-4 text-white">
      {back}
      <header>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <SeverityBadge severity={issue.severity} />
          <span className="text-gray-300">{issue.asset.app?.name && issue.asset.app.name !== issue.asset.name ? `${issue.asset.app.name}: ` : ''}{issue.asset.name}</span>
          {isAdvisory ? <a href={`https://osv.dev/vulnerability/${encodeURIComponent(issue.rule)}`} target="_blank" rel="noopener noreferrer" className={link}>{issue.rule}</a> : <span className="text-gray-400 break-all">{issue.rule}</span>}
        </div>
        <h1 className="mt-2 text-xl md:text-3xl font-bold break-words">{issue.title}</h1>
      </header>

      <section className={card}>
        <h2 className="sr-only">Verdict</h2>
        {!issue.isOpen && <p className="mb-3 text-gray-300">Gone: the last scan didn't find it any more.</p>}
        {issue.dueOn && <p className={`mb-3 ${issue.overdue ? 'text-red-300 font-semibold' : 'text-orange-300'}`}>{deadlineText(issue.dueOn)} ({showDay(issue.dueOn)})</p>}
        {issue.recheck && <p className="mb-3 text-yellow-300">Look again: {issue.recheck}</p>}
        <div className="space-y-4">
          {now.map((entry) => <Entry key={entry.id} entry={entry} ticketUrl={issue.ticketUrl} total={issue.findings.length} />)}
          {now.length === 0 && <p className="font-semibold">Not judged yet</p>}
        </div>
        {issue.mayJudge && issue.isOpen && (isJudging
          ? <div className="mt-6 pt-6 border-t border-white/10"><VerdictForm key={issue.history[0]?.id ?? 'new'} issue={issue} current={now[0]} onDone={load} /></div>
          : <button type="button" onClick={() => setIsJudging(true)} className="mt-4 w-full sm:w-auto px-5 py-3 rounded-lg border border-[var(--orange-wheel)] text-[var(--orange-wheel)] font-semibold hover:bg-white/5">Judge it again</button>)}
      </section>

      <section className={card}>
        <h2 className="mb-4 text-lg font-semibold">{issue.findings.length === 1 ? 'Where' : `Where (${issue.findings.length} places)`}</h2>
        <ul className="divide-y divide-white/10">{issue.findings.map((f) => <Place key={f.id} finding={f} showVerdict={issue.mixed} />)}</ul>
      </section>

      {older.length > 0 && (
        <section className={card}>
          <h2 className="mb-4 text-lg font-semibold">Earlier</h2>
          <div className="space-y-4">{older.map((entry) => <Entry key={entry.id} entry={entry} ticketUrl={issue.ticketUrl} total={issue.findings.length} />)}</div>
        </section>
      )}
    </div>
  );
};

export default IssuePage;
