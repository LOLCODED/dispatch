import { AuthorLogo } from '@/components/ProviderIcon';
import { SkeletonLines } from '@/components/ui/skeleton';
import { useEffect, useState } from 'react';
import { FileDiff, GitBranch, GitPullRequest, TriangleAlert } from 'lucide-react';
import { AgentText } from '@/components/AgentText';
import { Button } from '@/components/ui/button';
import { Lightbox } from '@/components/run/Artifacts';
import { ShownList } from '@/components/run/Shown';
import { api, useWorkspace } from '@/lib/workspace';
import { providerName } from '@/lib/providers.mjs';

export function useSharedChat(id, version = '') {
  const { state } = useWorkspace(), [chat, setChat] = useState(null), [problem, setProblem] = useState('');
  const latest = state.shared?.threads?.find(thread => thread.id === id || thread.turnIds.includes(id))?.latest.id;
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    api(`/api/shared/chats/${id}`, undefined, controller.signal).then(value => { setChat(value); setProblem(''); }, error => { if (!controller.signal.aborted) setProblem(error.message); });
    return () => controller.abort();
  }, [id, latest, version]);
  return { chat, problem };
}

const changed = ({ files }) => `${files.length} ${files.length === 1 ? 'file' : 'files'} changed`;

function TurnFacts({ turn, onDiff }) {
  if (!turn.commit && !turn.files.length) return null;
  return <ul className="shared-facts">
    {turn.files.length > 0 && <li title={turn.files.join('\n')}><FileDiff aria-hidden="true"/>{onDiff ? <Button variant="link" size="xs" onClick={onDiff}>{changed(turn)}</Button> : changed(turn)}</li>}
    {turn.branch && <li><GitBranch aria-hidden="true"/>{turn.branch}</li>}
    {turn.pr && <li><GitPullRequest aria-hidden="true"/><a href={turn.pr.url} target="_blank" rel="noopener noreferrer">#{turn.pr.number}</a></li>}
    {turn.commit && !turn.pushed && <li data-warning><TriangleAlert aria-hidden="true"/>Not pushed. The changes are only on {turn.deviceName}.</li>}
  </ul>;
}

export const Speaker = ({ device, at }) => <span className="message-author" title={new Date(at).toLocaleString()}>You · {device}</span>;

function TurnShown({ turn }) {
  const [preview, open] = useState(null);
  if (!turn.shown?.length || !turn.device?.startsWith('server')) return null;
  return <><ShownList runId={turn.id} artifacts={turn.shown} onOpen={open}/><Lightbox preview={preview} onClose={() => open(null)} onNavigate={open}/></>;
}

function Turn({ turn, onDiff }) {
  return <section className="history-turn" aria-label={`Turn from ${turn.deviceName}`}>
    <Speaker device={turn.deviceName} at={turn.createdAt}/>
    <div className="message operator"><p>{turn.request}</p></div>
    <TurnShown turn={turn}/>
    <article className="message assistant-message"><span className="message-author" title={turn.model}><AuthorLogo provider={turn.provider}/>{turn.provider ? providerName(turn.provider) : 'Agent'}</span>
      {turn.answer ? <AgentText>{turn.answer}</AgentText> : <p className="muted">Stopped without an answer.</p>}</article>
    <TurnFacts turn={turn} onDiff={onDiff}/>
  </section>;
}

export const ElsewhereTurns = ({ turns, diffOf, onDiff }) => <div className="living-history" aria-label="Messages from other devices">{turns.map(turn => <Turn key={turn.id} turn={turn} onDiff={diffOf === turn.id ? onDiff : undefined}/>)}</div>;

export function EarlierTurns({ from }) {
  const { chat, problem } = useSharedChat(from);
  if (!chat) return from && !problem ? <SkeletonLines label="Reading the earlier messages"/> : null;
  return <ElsewhereTurns turns={chat.turns.slice(0, chat.turns.findIndex(turn => turn.id === from) + 1)}/>;
}
