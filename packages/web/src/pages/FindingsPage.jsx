import React, { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import IssueList from '../components/findings/IssueList';
import LinkAssets from '../components/findings/LinkAssets';
import useHierarchyStore from '../stores/useHierarchyStore';

const FindingsPage = () => {
  // The filters live in the address, so going back from a finding brings the same list.
  const [params, setParams] = useSearchParams();
  const [version, setVersion] = useState(0);
  const { hierarchy } = useHierarchyStore();
  const apps = useMemo(() => hierarchy.flatMap((o) => o.companies || []).flatMap((c) => c.teams || []).flatMap((t) => t.projects || [])
    .map(({ id, name }) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)), [hierarchy]);

  return (
    <div className="p-4 md:p-8 w-full max-w-6xl space-y-4 text-white">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl md:text-4xl font-bold">Findings</h1>
        <a href="/api/v1/export?format=csv" className="px-3 py-2 rounded-lg border border-white/20 text-sm text-gray-200 hover:bg-white/10">Download</a>
      </div>
      <LinkAssets apps={apps} onLinked={() => setVersion((v) => v + 1)} />
      <IssueList filters={Object.fromEntries(params)} onChange={(filters) => setParams(filters, { replace: true })} apps={apps} version={version} />
    </div>
  );
};

export default FindingsPage;
