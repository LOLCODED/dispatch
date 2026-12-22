import { MonitorSmartphone } from 'lucide-react';
import { Link, useWorkspace } from '@/lib/workspace';

export function EarlierElsewhere({ run }) {
  const { state } = useWorkspace(), known = [run.id, run.shared?.previous].filter(Boolean);
  const thread = state.shared?.threads?.find(item => known.some(id => item.turnIds.includes(id)));
  if (!run.shared || !thread) return null;
  return <div className="group-offer"><MonitorSmartphone size={17} aria-hidden="true"/><p>This chat started on another device.</p><Link className="shared-earlier" href={`/shared/${thread.id}`}>Earlier messages</Link></div>;
}
