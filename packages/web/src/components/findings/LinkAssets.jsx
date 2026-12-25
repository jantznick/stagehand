import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { request } from '../../lib/register';

const KINDS = { repo: 'Code', folder: 'Folder', image: 'Image', container: 'Container', port: 'Port', site: 'Site', server: 'File on the server', app: 'Removed app' };

/** Repos, images, sites and so on that don't belong to an app yet. Only shown to people who may link them. */
const LinkAssets = ({ apps, onLinked }) => {
  const [assets, setAssets] = useState([]);
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    request('/assets?app=none').then(setAssets).catch(() => setAssets([]));
  }, []);

  const link = async (asset, projectId) => {
    try {
      await request(`/assets/${asset.id}`, { method: 'PATCH', body: { projectId } });
      setAssets((all) => all.filter((a) => a.id !== asset.id));
      toast.success(`Linked to ${apps.find((a) => a.id === projectId)?.name}`);
      onLinked();
    } catch (error) {
      toast.error(error.message);
    }
  };

  if (assets.length === 0 || apps.length === 0) return null;
  return (
    <section className="rounded-xl border border-white/10 bg-white/5">
      <button type="button" aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)} className="w-full p-4 text-left text-sm text-gray-200">
        {assets.length === 1 ? '1 place isn\'t' : `${assets.length} places aren't`} linked to an app yet. <span className="text-[var(--orange-wheel)] font-semibold">{isOpen ? 'Close' : 'Link them'}</span>
      </button>
      {isOpen && (
        <ul className="border-t border-white/10 divide-y divide-white/10">
          {assets.map((asset) => (
            <li key={asset.id} className="p-4 flex flex-col sm:flex-row sm:items-center gap-2">
              <span className="min-w-0 flex-1 break-words text-sm text-white">{asset.name} <span className="text-gray-400">{KINDS[asset.kind]}, {asset.openIssues} open</span></span>
              <select aria-label={`App for ${asset.name}`} value="" onChange={(e) => link(asset, e.target.value)} className="bg-[var(--prussian-blue)] border border-white/20 rounded-lg px-3 py-2 text-sm text-white">
                <option value="" disabled>Choose an app</option>
                {apps.map((app) => <option key={app.id} value={app.id}>{app.name}</option>)}
              </select>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};

export default LinkAssets;
