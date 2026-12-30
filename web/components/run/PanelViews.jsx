import { useRef } from 'react';
import { Tabs } from 'radix-ui';
import { FileDiff, MonitorPlay } from 'lucide-react';
import { useScrollShadow } from '@/lib/scroll-shadow';
import './panel-views.css';

export const panelLooks = { changes: { title: 'Changes', icon: FileDiff }, live: { title: 'Live', icon: MonitorPlay } };
const detachable = ['diff', 'checks', 'browser'];

function ViewTab({ id, title, icon: Icon, live }) {
  return <Tabs.Trigger value={id} className="repo-tab panel-tab"><Icon size={13} aria-hidden="true"/>{title}{live && <i className="live-dot" aria-hidden="true"/>}</Tabs.Trigger>;
}

export function PanelViews({ title, views, value, onChange }) {
  const body = useRef(null), view = views.find(item => item.id === value);
  useScrollShadow(body, value);
  if (!view) return null;
  return <Tabs.Root className="panel-views" value={value} onValueChange={onChange}>
    {views.length > 1 && <Tabs.List className="repo-tabs panel-tabs" aria-label={`${title} views`}>{views.map(item => <ViewTab key={item.id} {...item}/>)}</Tabs.List>}
    <Tabs.Content key={value} ref={body} value={value} className={`panel-view view-${value}`} aria-label={view.title}>{view.render()}</Tabs.Content>
  </Tabs.Root>;
}

export function panelTiles(layout, views, detach) {
  return Object.fromEntries(Object.entries(panelLooks).map(([panel, look]) => {
    const shown = layout.viewOf(panel), inside = layout.viewsIn(panel).map(id => ({ id, ...views[id] }));
    return [panel, { ...look, labelled: true, live: inside.some(view => view.live), bare: layout.full === panel && Boolean(layout.reviewing || views[shown]?.bare), detach: detach && detachable.includes(shown) ? detach + shown : undefined,
      render: () => <PanelViews title={look.title} views={inside} value={shown} onChange={layout.pick}/> }];
  }));
}
