import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { request, showDay } from '../../lib/register';

const SCOPES = { read: 'See findings', judge: 'Give verdicts and change rules', import: 'Import findings' };
const field = 'w-full px-4 py-2 bg-black/20 border border-white/10 rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--orange-wheel)]';

/** Tokens that let programs work with the findings. */
const ProgramAccess = () => {
  const [tokens, setTokens] = useState([]);
  const [error, setError] = useState(null);
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState(['read']);
  const [made, setMade] = useState(null);
  const [revoking, setRevoking] = useState(null);

  const load = () => request('/tokens').then(setTokens).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);

  const create = async (e) => {
    e.preventDefault();
    try {
      setMade(await request('/tokens', { method: 'POST', body: { name, scopes } }));
      setName('');
      load();
    } catch (err) {
      toast.error(err.message);
    }
  };
  const revoke = async (token) => {
    try {
      await request(`/tokens/${token.id}`, { method: 'DELETE' });
      toast.success(`${token.name} can't get in any more`);
      setRevoking(null);
      load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  if (error) return <p className="text-gray-400">{error}</p>;
  return (
    <div className="space-y-6">
      <p className="text-gray-300">A token lets a program or an AI agent work with the findings, and nothing else. It can never approve a high or critical risk.</p>
      <ul className="bg-white/5 rounded-xl border border-white/10 divide-y divide-white/10">
        {tokens.length === 0 && <li className="p-4 text-gray-400">No tokens yet.</li>}
        {tokens.map((token) => (
          <li key={token.id} className="p-4 flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className={token.revokedAt ? 'text-gray-400 line-through' : 'text-white'}>{token.name}</p>
              <p className="text-sm text-gray-400">
                {token.scopes.map((s) => SCOPES[s]).join(', ')} · {token.revokedAt ? `revoked ${showDay(token.revokedAt.slice(0, 10))}` : token.lastUsedAt ? `last used ${new Date(token.lastUsedAt).toLocaleString()}` : 'never used'}
              </p>
            </div>
            {!token.revokedAt && (revoking === token.id
              ? <span className="flex gap-2"><button type="button" onClick={() => revoke(token)} className="px-3 py-2 rounded-lg bg-red-600 text-white">Yes, revoke</button><button type="button" onClick={() => setRevoking(null)} className="px-3 py-2 rounded-lg border border-white/20">Keep</button></span>
              : <button type="button" onClick={() => setRevoking(token.id)} className="px-3 py-2 rounded-lg border border-white/20 text-gray-200 hover:bg-white/10">Revoke</button>)}
          </li>
        ))}
      </ul>
      {made && (
        <div className="p-4 rounded-xl border border-[var(--orange-wheel)] space-y-2">
          <p>Copy this token for {made.name} now. It isn't shown again.</p>
          <code className="block p-3 rounded-lg bg-black/30 break-all select-all">{made.token}</code>
          <button type="button" onClick={() => setMade(null)} className="px-3 py-2 rounded-lg border border-white/20">Done</button>
        </div>
      )}
      <form onSubmit={create} className="bg-white/5 p-4 md:p-6 rounded-xl border border-white/10 space-y-4">
        <h3 className="font-semibold">New token</h3>
        <label className="block"><span className="block mb-1 text-sm text-gray-300">Who is it for?</span><input required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} className={field} /></label>
        <fieldset className="space-y-2">
          <legend className="text-sm text-gray-300">What may it do?</legend>
          {Object.entries(SCOPES).map(([scope, label]) => (
            <label key={scope} className="flex gap-3"><input type="checkbox" checked={scopes.includes(scope)} onChange={(e) => setScopes((all) => (e.target.checked ? [...all, scope] : all.filter((s) => s !== scope)))} className="accent-[var(--orange-wheel)]" /> {label}</label>
          ))}
        </fieldset>
        <button type="submit" disabled={scopes.length === 0} className="px-5 py-2 bg-[var(--orange-wheel)] text-[var(--prussian-blue)] font-bold rounded-lg disabled:opacity-50">Make token</button>
      </form>
    </div>
  );
};

export default ProgramAccess;
