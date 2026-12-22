import { useEffect, useState } from 'react';
import { ArrowUp, FileDiff, GitBranch, GitPullRequest, MonitorSmartphone, TriangleAlert } from 'lucide-react';
import { Markdown } from '@/components/Markdown';
import { useAction } from '@/lib/use-action';
import { api, Link, navigate, useWorkspace } from '@/lib/workspace';

const when = value => new Date(value).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

function useSharedChat(id) {
  const { state } = useWorkspace(), [chat, setChat] = useState(null), [problem, setProblem] = useState('');
  const latest = state.shared?.threads?.find(thread => thread.id === id || thread.turnIds.includes(id))?.latest.id;
  useEffect(() => {
    const controller = new AbortController();
    api(`/api/shared/chats/${id}`, undefined, controller.signal).then(value => { setChat(value); setProblem(''); }, error => { if (!controller.signal.aborted) setProblem(error.message); });
    return () => controller.abort();
  }, [id, latest]);
  return { chat, problem };
}

function TurnFacts({ turn }) {
  if (!turn.commit && !turn.files.length) return null;
  return <ul className="shared-facts">
    {turn.files.length > 0 && <li title={turn.files.join('\n')}><FileDiff aria-hidden="true"/>{turn.files.length} {turn.files.length === 1 ? 'file' : 'files'} changed</li>}
    {turn.branch && <li><GitBranch aria-hidden="true"/>{turn.branch}</li>}
    {turn.pr && <li><GitPullRequest aria-hidden="true"/><a href={turn.pr.url} target="_blank" rel="noopener noreferrer">#{turn.pr.number}</a></li>}
    {turn.commit && !turn.pushed && <li data-warning><TriangleAlert aria-hidden="true"/>Not pushed. The changes are only on {turn.deviceName}.</li>}
  </ul>;
}

function Turn({ turn }) {
  return <article className="shared-turn">
    <header><strong>You</strong><small>{turn.deviceName} · {when(turn.createdAt)}</small></header>
    <p className="shared-request">{turn.request}</p>
    <header><strong>{turn.provider === 'claude' ? 'Claude' : turn.provider === 'codex' ? 'Codex' : turn.provider ?? 'Agent'}</strong>{turn.model && <small>{turn.model}</small>}</header>
    {turn.answer ? <Markdown>{turn.answer}</Markdown> : <p className="muted">Stopped without an answer.</p>}
    <TurnFacts turn={turn}/>
  </article>;
}

function ContinueHere({ id, device }) {
  const { busy, error, perform } = useAction(), [input, setInput] = useState('');
  const send = () => perform(async () => {
    const run = await api(`/api/shared/chats/${id}/messages`, { input });
    window.dispatchEvent(new Event('dispatch-refresh'));
    navigate(`/chat/${run.id}`);
  });
  const ready = input.trim() && !busy;
  return <form className="shared-composer" onSubmit={event => { event.preventDefault(); if (ready) send(); }}>
    <textarea aria-label="Continue here" placeholder="Continue on this device…" rows={3} maxLength={12000} value={input} onChange={event => setInput(event.target.value)}
      onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); if (ready) send(); } }}/>
    <footer><small>Starts a new session here with a summary of the chat. The session on {device} is not touched.</small>
      <button type="submit" aria-label="Send" title="Send" disabled={!ready}><ArrowUp size={18} aria-hidden="true"/></button></footer>
    {error && <p className="error" role="alert">{error}</p>}
  </form>;
}

export function SharedChat({ id }) {
  const { chat, problem } = useSharedChat(id);
  if (!chat) return <main className="shared-page"><div>{problem ? <><h1>Chat not here yet</h1><p>{problem}</p><Link href="/">Start a chat</Link></> : <p role="status">Loading chat…</p>}</div></main>;
  return <main className="shared-page"><div>
    <header><h1>{chat.title}</h1><p><MonitorSmartphone aria-hidden="true"/>Last on {chat.latest.deviceName}, {when(chat.latest.finishedAt)}{chat.forkOf && <> · <Link href={`/shared/${chat.forkOf}`}>Split from another reply</Link></>}</p></header>
    {chat.turns.map(turn => <Turn key={turn.id} turn={turn}/>)}
    {chat.missing.length > 0 && <p className="shared-missing" role="note">Not on this device: {chat.missing.map(item => item.name).join(', ')}. You can still talk here. <Link href="/admin/projects/new">Add a repository</Link></p>}
    <ContinueHere key={chat.id} id={chat.id} device={chat.latest.deviceName}/>
  </div></main>;
}
