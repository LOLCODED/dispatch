import { Archive, Bookmark, CircleAlert, CircleCheck, Layers, LoaderCircle } from 'lucide-react';
import { useWorkItems } from '@/lib/work-items';
import { countWork, workGroups } from '@/lib/work-list.mjs';
import { Link } from '@/lib/workspace';
import './work-list.css';

export const groupLooks = {
  all: { label: 'All', icon: Layers }, needs: { label: 'Needs you', icon: CircleAlert }, working: { label: 'Working', icon: LoaderCircle },
  saved: { label: 'Saved', icon: Bookmark }, done: { label: 'Done', icon: CircleCheck }, archived: { label: 'Archived', icon: Archive },
};

// Where everything stands, on Home. Each count opens that part of Work.
export function WorkCounts({ state, scope }) {
  const { items } = useWorkItems({ state, scope }), counts = countWork(items);
  if (!workGroups.some(group => counts[group])) return null;
  return <nav className="work-counts" aria-label="Work">{workGroups.map(group => {
    const { label, icon: Icon } = groupLooks[group];
    return <Link key={group} href={`/?show=${group}#tasks`} data-group={group} data-none={!counts[group] || undefined}><Icon size={18} aria-hidden="true"/><strong>{counts[group]}</strong><span>{label}</span></Link>;
  })}</nav>;
}
