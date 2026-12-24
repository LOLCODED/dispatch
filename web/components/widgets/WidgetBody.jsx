import { useState } from 'react';
import { SquareTerminal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { NoticeAction, Notice, Problem } from '@/components/ui/notice';
import { Screen } from '@/components/TerminalScreen';
import { allowWidget, compose } from '@/lib/widgets';
import { Link } from '@/lib/workspace';
import { timing, workflowSources } from '../../../src/workflow-definition.mjs';
import { WidgetFrame } from './WidgetFrame';

const maxRows = 20;

function Rows({ rows, empty }) {
  if (!rows.length) return <p className="widget-empty">{empty}</p>;
  return <ul className="widget-rows">{rows.slice(0, maxRows).map(({ key, href, title, note, tone }) => <li key={key}>
    <Link href={href} draggable={false}><span className="widget-dot" data-tone={tone} aria-hidden="true"/><span>{title}</span>{note && <small>{note}</small>}</Link>
  </li>)}</ul>;
}

const workflowRow = workflow => ({ key: workflow.id ?? workflow.source, href: '/workflows', title: workflow.prompt || workflowSources[workflow.source].label, note: workflow.paused ? 'Paused' : timing(workflow), tone: workflow.paused ? undefined : 'success' });

function Terminal({ session }) {
  if (session) return <div className="widget-terminal"><Screen key={session.id} session={session}/></div>;
  return <div className="widget-empty"><p>No terminal is open.</p><Button asChild size="sm" variant="outline"><Link href="/sessions?new"><SquareTerminal/>Open one</Link></Button></div>;
}

function Made({ widget }) {
  const [error, setError] = useState('');
  const allow = () => allowWidget(widget).catch(failure => setError(failure.message));
  if (widget.allowed) return <WidgetFrame key={widget.updatedAt} widget={widget} onChat={compose}/>;
  return <><Notice kind="decision" title="This widget wants to read more" actions={<NoticeAction kind="decision" onClick={allow}>Allow</NoticeAction>}>{widget.reads.map(read => read.label).join(', ')}</Notice><Problem>{error}</Problem></>;
}

export function builtinContent(state) {
  const session = state.sessions?.findLast(item => item.status === 'running'), workflows = state.workflows ?? [];
  return {
    workflows: { note: workflows.length, body: <Rows rows={workflows.map(workflowRow)} empty="No workflows yet."/> },
    terminal: { note: session?.name ?? session?.profile, body: <Terminal session={session}/> },
  };
}

export const madeContent = widget => ({ body: <Made widget={widget}/> });
