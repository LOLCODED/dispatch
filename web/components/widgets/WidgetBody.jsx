import { useState } from 'react';
import { SquareTerminal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { NoticeAction, Notice, Problem } from '@/components/ui/notice';
import { Screen } from '@/components/TerminalScreen';
import { askOf } from '@/lib/board.mjs';
import { allowWidget, compose } from '@/lib/widgets';
import { Link } from '@/lib/workspace';
import { sentWork } from '../../../src/chat-projects.mjs';
import { timing, workflowSources } from '../../../src/workflow-definition.mjs';
import { WidgetFrame } from './WidgetFrame';

const maxRows = 20;

function Rows({ rows, empty }) {
  if (!rows.length) return <p className="widget-empty">{empty}</p>;
  return <ul className="widget-rows">{rows.slice(0, maxRows).map(({ key, href, title, note, tone }) => <li key={key}>
    <Link href={href} draggable={false}><span className="widget-dot" data-tone={tone} aria-hidden="true"/><span>{title}</span>{note && <small>{note}</small>}</Link>
  </li>)}</ul>;
}

function decisionReason({ latest, linked, outcome }) {
  if (latest.pendingRequest || latest.question) return askOf(latest).text;
  return linked[0] || (outcome === 'incomplete' ? 'Review incomplete' : outcome === 'findings' ? latest.excerpt : askOf(latest).text);
}

const needsRow = entry => {
  const reason = decisionReason(entry);
  return { key: entry.key, href: `/runs/${entry.latest.id}`, title: reason || entry.title, note: reason && reason !== entry.title ? entry.title : entry.latest.project?.name, tone: 'attention' };
};
const activeRow = labels => ({ key, title, latest }) => ({ key, href: `/runs/${latest.id}`, title, note: labels[latest.status], tone: 'active' });
const sentRow = tone => chat => ({ key: chat.id, href: `/shared/${chat.chat ?? chat.id}`, title: chat.title, note: chat.device, tone });
const reviewRow = ({ key, title, latest }) => ({ key, href: `/runs/${latest.id}`, title, note: latest.delivery?.pr ? `#${latest.delivery.pr.number}` : latest.project?.name, tone: 'success' });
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

export function builtinContent({ state, view, brief }) {
  const needs = new Set(brief.decisions.map(entry => entry.key)), session = state.sessions?.findLast(item => item.status === 'running');
  const active = [...view.active, ...view.reviewing, ...view.queued], review = view.review.filter(entry => !needs.has(entry.key) && entry.latest.kind !== 'answer'), workflows = state.workflows ?? [];
  const sent = sentWork(state.devices?.chats), needRows = [...brief.decisions.map(needsRow), ...sent.asking.map(sentRow('attention'))], activeRows = [...active.map(activeRow(state.labels)), ...sent.working.map(sentRow('active'))];
  return {
    needs: { note: needRows.length, body: <Rows rows={needRows} empty="Nothing needs you."/> },
    active: { note: activeRows.length, body: <Rows rows={activeRows} empty="Nothing is running."/> },
    review: { note: review.length, body: <Rows rows={review.map(reviewRow)} empty="Nothing to review."/> },
    workflows: { note: workflows.length, body: <Rows rows={workflows.map(workflowRow)} empty="No workflows yet."/> },
    terminal: { note: session?.name ?? session?.profile, body: <Terminal session={session}/> },
  };
}

export const madeContent = widget => ({ body: <Made widget={widget}/> });
