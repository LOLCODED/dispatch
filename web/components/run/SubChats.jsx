import { useMemo, useState } from 'react';
import { ArrowLeft, Check, ChevronRight, CircleHelp, CircleSlash, Clock, LoaderCircle, MessagesSquare, TriangleAlert, X } from 'lucide-react';
import { AgentText } from '@/components/AgentText';
import { IconButton, Tooltip } from '@/components/IconButton';
import { AuthorLogo, ProviderMark } from '@/components/ProviderIcon';
import { AgentPulse } from '@/components/run/AgentPulse';
import { Fold, StepList, useFolded } from '@/components/run/WorkLog';
import { Button } from '@/components/ui/button';
import { useFollowLatest } from '@/lib/follow-latest';
import { useRunSteps } from '@/lib/steps';
import { modelName, providerName } from '@/lib/providers.mjs';
import { useWorkspace } from '@/lib/workspace';
import { subChat, subChatSummary } from '@/lib/sub-chats.mjs';
import './sub-chats.css';

const states = {
  waiting: ['Waiting', Clock], running: ['Working', LoaderCircle], failed: ['Failed', TriangleAlert],
  stopped: ['Stopped', CircleSlash], unknown: ['Ended without a result', CircleHelp], completed: ['Done', Check],
};
const recent = 5;

function State({ status }) {
  const [label, Icon] = states[status] ?? states.unknown;
  return <Tooltip label={label}><span className="sub-chat-state" data-status={status} role="img" aria-label={label}><Icon size={14} aria-hidden="true"/></span></Tooltip>;
}

// Which provider and model a helper uses; older ones never recorded it.
function Using({ agent, full = false }) {
  const { state } = useWorkspace();
  if (!agent.provider) return null;
  const model = modelName(agent.model, agent.provider, state.modelCatalog?.allModels);
  return <span className="sub-chat-using" title={[providerName(agent.provider), agent.model, agent.effort].filter(Boolean).join(' · ')}>
    {full ? <AuthorLogo provider={agent.provider}/> : <ProviderMark provider={agent.provider}/>}{(full ? [providerName(agent.provider), model, agent.effort] : [model]).filter(Boolean).join(' · ')}
  </span>;
}

function SubChatRows({ run, agents = run.subagents ?? [], onOpen }) {
  const [all, showAll] = useState(false), hidden = all ? 0 : Math.max(0, agents.length - recent);
  if (!agents.length) return null;
  return <div className="sub-chats">
    {hidden > 0 && <Button variant="ghost" size="xs" onClick={() => showAll(true)}>Show {hidden} earlier</Button>}
    <ul aria-label="Sub-chats">{agents.slice(hidden).map(agent => <li key={agent.id} data-nested={agent.parentId ? true : undefined}>
      <State status={agent.status}/>
      <Button variant="ghost" size="sm" onClick={() => onOpen(run.id, agent.id)}>
        <span>{agent.title}</span>{agent.status === 'running' && agent.tool && <small>{agent.tool}</small>}<Using agent={agent}/><ChevronRight size={14} aria-hidden="true"/>
      </Button>
    </li>)}</ul>
  </div>;
}

// Rows while they work, one line once they are done. One that went wrong stays in sight.
export function SubChatSummary({ run, agents, onOpen }) {
  const { live, text, troubles } = subChatSummary(agents), { folded } = useFolded(live), [open, setOpen] = useState(false), Icon = troubles.length ? X : Check;
  if (agents.length < 2) return <SubChatRows run={run} agents={agents} onOpen={onOpen}/>;
  return <section className="work-log" aria-label="Sub-chats">
    {folded && <Button variant="ghost" className="work-line" aria-expanded={open} title={open ? 'Hide the sub-chats' : 'Show the sub-chats'} onClick={() => setOpen(!open)}>
      <Icon className="drawn" aria-hidden="true" data-failed={troubles.length > 0 || undefined}/><span>{text}</span><ChevronRight aria-hidden="true"/></Button>}
    <Fold open={!folded || open}><SubChatRows run={run} agents={agents} onOpen={onOpen}/></Fold>
    {folded && !open && <SubChatRows run={run} agents={troubles} onOpen={onOpen}/>}
  </section>;
}

function SubChat({ run, agent, onBack }) {
  const { steps, error } = useRunSteps(run.id, run.stepCount ?? 0), { task, parts } = useMemo(() => subChat(steps, agent.id), [steps, agent.id]);
  const working = agent.status === 'running', feed = useFollowLatest(steps.length, { initial: working });
  return <section className="sub-chat" aria-label={agent.title}>
    <header><IconButton label="All sub-chats" icon={ArrowLeft} onClick={onBack}/><strong>{agent.title}</strong><State status={agent.status}/><Using agent={agent} full/></header>
    <div className="sub-chat-body" tabIndex={0} ref={feed.ref} onScroll={feed.onScroll}>
      {task && <div className="message operator"><AgentText results={false}>{task}</AgentText></div>}
      {parts.map((part, index) => part.steps ? <div className="work-log" key={part.key}><StepList steps={part.steps} live={working && index === parts.length - 1}/></div> : <article className="message assistant-message" key={part.key}><AgentText>{part.text}</AgentText></article>)}
      {working && <AgentPulse agent={agent.title} activity={agent.tool && `Using ${agent.tool}.`}/>}
      {error && <p className="muted">{error}</p>}
    </div>
  </section>;
}

function SubChatsTile({ runs, chosen, onChoose }) {
  const run = runs.find(item => item.id === chosen?.runId), agent = run?.subagents?.find(item => item.id === chosen.id);
  if (agent) return <SubChat key={agent.id} run={run} agent={agent} onBack={() => onChoose(null)}/>;
  return <div className="sub-chat-list">{runs.map(item => <SubChatRows key={item.id} run={item} onOpen={(runId, id) => onChoose({ runId, id })}/>)}</div>;
}

export function useSubChats(run, history, layout, compact) {
  const [chosen, choose] = useState(null), runs = [...history.filter(item => item.id !== run.id).reverse(), run].filter(item => item.subagents?.length);
  return {
    open: (runId, id) => { choose({ runId, id }); if (layout.full) layout.show('subchats'); else if (compact) layout.focus('subchats'); else layout.open('subchats'); },
    tile: { title: 'Sub-chats', icon: MessagesSquare, labelled: true, live: runs.at(-1)?.subagents.some(agent => agent.status === 'running'), render: () => <SubChatsTile runs={runs} chosen={chosen} onChoose={choose}/> },
  };
}
