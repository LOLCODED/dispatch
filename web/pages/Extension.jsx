import { SkeletonPage } from '@/components/ui/skeleton';
import { useState } from 'react';
import { PanelsTopLeft } from 'lucide-react';
import { ExtensionFrame } from '@/components/ExtensionFrame';
import { Select } from '@/components/Select';
import { Link, useWorkspace } from '@/lib/workspace';

export function Extension({ connector, id }) {
  const { state, loaded } = useWorkspace();
  const [selected, setSelected] = useState(() => new URLSearchParams(location.search).get('repository'));
  const view = state.extensions?.find(item => item.kind === 'workspace' && item.connector === connector && item.id === id);
  if (!loaded) return <SkeletonPage label="Opening the page"/>;
  if (!view) return <main className="page"><p>This extension view is unavailable.</p><Link href="/">All tasks</Link></main>;
  const url = new URL(location.href);
  const project = view.projects.find(item => item.id === selected) ?? view.projects[0];
  const select = event => {
    url.hash = '';
    url.searchParams.set('repository', event.target.value);
    history.replaceState(history.state, '', url);
    setSelected(event.target.value);
  };
  return <main className="extension-page">
    <ExtensionFrame key={project.id} view={view} scope={{ projectId: project.id }} fragment={project.id === selected && url.hash} heading={<div className="extension-heading">
      <div className="extension-title"><PanelsTopLeft size={16} aria-hidden="true"/><h1>{view.title}</h1></div>
      {view.projects.length > 1 && <Select aria-label="Connection" value={project.id} onChange={select}>{view.projects.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</Select>}
    </div>}/>
  </main>;
}
