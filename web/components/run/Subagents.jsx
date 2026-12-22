import { ChevronRight, Network } from 'lucide-react';
import './subagents.css';

const states = {
  waiting: 'Waiting', running: 'Running', failed: 'Failed',
  stopped: 'Stopped', unknown: 'Unconfirmed', completed: 'Completed',
};

export function Subagents({ agents }) {
  if (!agents?.length) return null;
  const counts = Object.entries(states).flatMap(([status, label]) => {
    const count = agents.filter(agent => agent.status === status).length;
    return count ? [count + ' ' + label.toLowerCase()] : [];
  });
  return <details className="chat-agents">
    <summary>
      <Network size={15} aria-hidden="true"/>
      <span>{agents.length} {agents.length === 1 ? 'subagent' : 'subagents'}</span>
      <span className="agent-counts" aria-live="polite">{counts.join(' · ')}</span>
      <ChevronRight size={14} aria-hidden="true"/>
    </summary>
    <ul aria-label="Subagent activity">
      {agents.map(agent => <li key={agent.id} data-nested={agent.parentId ? true : undefined}>
        <div>
          <span>{agent.title}</span>
          {(agent.tool || agent.toolCount > 0) && <small>
            {agent.toolCount > 0 && <span>{agent.toolCount} tool {agent.toolCount === 1 ? 'call' : 'calls'}</span>}
            {agent.tool && <span>Latest · <code>{agent.tool}</code></span>}
          </small>}
        </div>
        <span className="agent-state" data-status={agent.status}>{states[agent.status] ?? states.unknown}</span>
      </li>)}
    </ul>
  </details>;
}
