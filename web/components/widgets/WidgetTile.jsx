import { useState } from 'react';
import { Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Notice, Problem } from '@/components/ui/notice';
import { allowWidget, useHomeWidgets } from '@/lib/widgets';
import { WidgetFrame } from './WidgetFrame';
import './widgets.css';

export const chatWidgets = (state, ids) => (state.widgets ?? []).filter(widget => widget.runs.some(id => ids.includes(id))).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

function Preview({ widget, added }) {
  const [asked, setAsked] = useState(''), [error, setError] = useState('');
  const add = () => allowWidget(widget).catch(failure => setError(failure.message));
  return <section className="widget-preview" aria-label={`${widget.title} preview`}>
    <div className="widget-preview-head"><strong>{added ? 'On Home' : 'Preview'}</strong>
      {added && widget.allowed ? <span className="muted"><Check aria-hidden="true"/>Changes show there right away</span> : <Button size="sm" onClick={add}>{added ? 'Allow the new access' : 'Add to Home'}</Button>}</div>
    <div className="widget-card"><header><h2>{widget.title}</h2></header><div className="widget-body"><WidgetFrame key={widget.updatedAt} widget={widget} preview onChat={setAsked}/></div></div>
    <Problem>{error}</Problem>
    {asked && <Notice kind="note" onDismiss={() => setAsked('')}>On Home this would put “{asked}” in the message box.</Notice>}
    <dl className="widget-uses"><dt>What it can use</dt>
      <dd>Reads: {widget.reads.map(read => read.label).join(', ') || 'nothing'}</dd>
      <dd>When you click: open a chat, or write a message for you to send</dd>
      <dd>No internet access, files or logins</dd></dl>
  </section>;
}

export function WidgetTile({ widgets }) {
  const home = useHomeWidgets();
  return <div className="widget-previews">{widgets.map(widget => <Preview key={widget.id} widget={widget} added={home.some(item => item.id === widget.id)}/>)}</div>;
}
