import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { VERDICTS, isSerious, request } from '../../lib/register';

const field = 'w-full bg-[var(--prussian-blue)] border border-white/20 rounded-lg px-3 py-2 text-white focus:outline-none focus:ring-2 focus:ring-[var(--orange-wheel)]';
const SHORTEST = 15;

/** Judges the ticked findings of an issue. `current` is the entry that applies now. */
const VerdictForm = ({ issue, current, onDone }) => {
  const open = issue.findings.filter((f) => f.isOpen);
  const approving = issue.waiting && issue.mayAcceptRisk;
  const [verdict, setVerdict] = useState(approving ? 'accepted-risk' : '');
  const [why, setWhy] = useState(approving ? current?.why ?? '' : '');
  const [ticket, setTicket] = useState(current?.ticket ?? '');
  const [expiresOn, setExpiresOn] = useState('');
  const [chosen, setChosen] = useState(open.map((f) => f.id));
  const [isSaving, setIsSaving] = useState(false);
  const needsApproval = verdict === 'accepted-risk' && !issue.mayAcceptRisk && open.some((f) => chosen.includes(f.id) && isSerious(f.severity));

  const save = async (e) => {
    e.preventDefault();
    setIsSaving(true);
    try {
      const { waiting } = await request('/verdicts', { method: 'POST', body: { findings: chosen, verdict, why, ticket: ticket || null, ...(expiresOn && verdict !== 'fix' ? { expiresOn } : {}) } });
      toast.success(waiting ? 'Saved. An admin still has to approve it.' : 'Saved');
      onDone();
    } catch (error) {
      toast.error(error.message);
      setIsSaving(false);
    }
  };

  return (
    <form onSubmit={save} className="space-y-4">
      <fieldset>
        <legend className="mb-2 text-sm font-medium text-gray-200">What is it?</legend>
        <div className="space-y-2">
          {Object.entries(VERDICTS).filter(([value]) => value !== 'untriaged').map(([value, { label, hint }]) => (
            <label key={value} className={`flex gap-3 p-3 rounded-lg border cursor-pointer ${verdict === value ? 'border-[var(--orange-wheel)] bg-white/10' : 'border-white/10 hover:bg-white/5'}`}>
              <input type="radio" name="verdict" value={value} required checked={verdict === value} onChange={() => setVerdict(value)} className="mt-1 accent-[var(--orange-wheel)]" />
              <span><span className="text-white">{label}</span><span className="block text-sm text-gray-400">{hint}</span></span>
            </label>
          ))}
        </div>
      </fieldset>
      {needsApproval && <p className="text-sm text-yellow-300">High and critical risks only count once an admin has approved them. Until then the deadline stays.</p>}
      <label className="block">
        <span className="block mb-1 text-sm font-medium text-gray-200">Why, and how do you know?</span>
        <textarea required minLength={SHORTEST} maxLength={5000} rows={4} value={why} onChange={(e) => setWhy(e.target.value)} className={field} />
        {why.trim().length > 0 && why.trim().length < SHORTEST && <span className="text-sm text-gray-400">A little more: at least {SHORTEST} characters.</span>}
      </label>
      <div className="grid sm:grid-cols-2 gap-4">
        <label className="block">
          <span className="block mb-1 text-sm font-medium text-gray-200">Ticket (optional)</span>
          <input value={ticket} maxLength={300} onChange={(e) => setTicket(e.target.value)} placeholder="Number or link" className={field} />
        </label>
        {verdict !== 'fix' && (
          <label className="block">
            <span className="block mb-1 text-sm font-medium text-gray-200">Look again on (optional)</span>
            <input type="date" value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} className={`${field} [color-scheme:dark]`} />
            <span className="text-sm text-gray-400">Otherwise in 180 days.</span>
          </label>
        )}
      </div>
      {open.length > 1 && (
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-gray-200">For which places?</legend>
          {open.map((f) => (
            <label key={f.id} className="flex gap-3 py-1 text-sm text-gray-200">
              <input type="checkbox" checked={chosen.includes(f.id)} onChange={(e) => setChosen((all) => (e.target.checked ? [...all, f.id] : all.filter((id) => id !== f.id)))} className="mt-1 accent-[var(--orange-wheel)]" />
              <span className="min-w-0 break-all">{[f.record.package && `${f.record.package} ${f.record.version ?? ''}`, f.record.file].filter(Boolean).join(' in ') || f.source}</span>
            </label>
          ))}
        </fieldset>
      )}
      <button type="submit" disabled={isSaving || chosen.length === 0} className="w-full sm:w-auto px-5 py-3 rounded-lg bg-[var(--orange-wheel)] text-[var(--prussian-blue)] font-bold disabled:opacity-50">
        {isSaving ? 'Saving...' : approving && verdict === 'accepted-risk' ? 'Accept this risk' : 'Save'}
      </button>
    </form>
  );
};

export default VerdictForm;
