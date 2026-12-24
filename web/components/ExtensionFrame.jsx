import { there } from '@/lib/there.mjs';
import { Problem } from '@/components/ui/notice';
import { useEffect, useRef, useState } from 'react';
import { ListControls, Pager, useListControls } from '@/components/ListControls';
import { BranchQuestion } from '@/components/work/BranchQuestion';
import { Button } from '@/components/ui/button';
import { frameTokens } from '@/lib/frame-appearance';
import { useTheme } from '@/lib/theme';
import { contextImageFrom } from '@/lib/context-images.mjs';
import { api, apiMedia, apiStream, Link } from '@/lib/workspace';

export const extensionPath = view => `/extensions/${view.connector}/${view.id}`;
const referenceLimit = 2000;
const plainText = value => typeof value === 'string' ? value.replace(/[^\P{C}\n\t]/gu, '').trim() : '';
const sorts = [{ value: 'default', label: 'Board order' }, { value: 'title', label: 'Title' }];

export function ExtensionFrame({ view, scope, heading, fragment, onReference }) {
  const frame = useRef(null), alive = useRef(false), waiting = useRef(false);
  const [pending, setPending] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [result, setResult] = useState(null), [list, setList] = useState(null), [page, setPage] = useState(0);
  const controls = useListControls(sorts);
  const { resolved } = useTheme();
  const endpoint = `/api${extensionPath(view)}`, context = new URLSearchParams(scope).toString();
  const reply = (target, data, moved = []) => { if (alive.current && target === frame.current?.contentWindow) target.postMessage(data, '*', moved); };
  const complete = (message, value, error) => reply(message.source, { dispatch: 'response', id: message.id, value, error });
  const refer = message => {
    const text = plainText(message.payload.text), { image } = message.payload, attached = image === undefined ? null : contextImageFrom(image);
    if (!onReference) complete(message, undefined, 'Only a run tile can add text to the message box.');
    else if (!text || text.length > referenceLimit) complete(message, undefined, `Give 1 to ${referenceLimit} characters of text.`);
    else if (attached?.problem) complete(message, undefined, attached.problem);
    else { const problem = onReference(text, attached); complete(message, problem ? undefined : true, problem || undefined); }
  };
  const media = message => apiMedia(endpoint, { ...message.payload, ...scope }).then(value => reply(message.source, { dispatch: 'response', id: message.id, value }, [value.bytes]), failure => complete(message, undefined, failure.message));
  const streams = useRef(new Map());
  const endStreams = () => { for (const stop of streams.current.values()) stop.abort(); streams.current.clear(); };
  const stream = async ({ id, source, payload }) => {
    const stop = new AbortController(), pass = (data, moved) => reply(source, { dispatch: 'stream', id, ...data }, moved);
    streams.current.set(id, stop);
    try { await apiStream(endpoint, { ...payload, ...scope }, stop.signal, bytes => pass({ bytes }, [bytes.buffer])); pass({ done: true }); }
    catch (failure) { if (!stop.signal.aborted) pass({ done: true, error: failure.message }); }
    finally { streams.current.delete(id); }
  };
  useEffect(() => endStreams, []);
  const submit = async (message, selection = {}) => {
    waiting.current = true; setBusy(true); setError('');
    try {
      const value = await api(endpoint, { ...message.payload, ...selection, ...scope });
      if (message.payload.kind === 'intake' && alive.current) {
        setResult(value.runId);
        setPending(null);
        document.dispatchEvent(new Event('dispatch-refresh'));
      }
      complete(message, value);
    } catch (failure) {
      if (alive.current && ['repository', 'branch'].includes(failure.question?.kind) && message.payload.kind === 'intake') {
        setPending({ message, selection, question: failure.question });
        return;
      }
      if (message.payload.kind === 'intake' && alive.current) { setPending(null); setError(failure.message); }
      complete(message, undefined, failure.message);
    } finally { waiting.current = false; if (alive.current) setBusy(false); }
  };
  const sendList = () => reply(frame.current?.contentWindow, { dispatch: 'list', query: controls.query, sort: controls.sort, page });
  const sendAppearance = () => {
    reply(frame.current?.contentWindow, { dispatch: 'appearance', theme: resolved, tokens: frameTokens() });
  };

  useEffect(() => {
    alive.current = true;
    const receive = event => {
      if (event.origin !== 'null' || event.source !== frame.current?.contentWindow) return;
      const data = event.data;
      if (data?.dispatch === 'list' && Number.isSafeInteger(data.pages) && data.pages >= 0 && data.pages <= 10000) {
        setList(data.pages);
        setPage(current => data.reset === true ? 0 : Math.min(current, Math.max(0, data.pages - 1)));
        return;
      }
      if (data?.dispatch === 'stream-stop') { streams.current.get(data.id)?.abort(); return; }
      if (data?.dispatch !== 'request' || typeof data.id !== 'string' || !['context', 'action', 'intake', 'reference', 'media', 'stream'].includes(data.payload?.kind)) return;
      // The frame chooses its operation only. The parent fixes repository and run scope.
      const message = { id: data.id, source: event.source, payload: {} };
      for (const key of ['kind', 'action', 'operation', 'args', 'ticket', 'text', 'image', 'start', 'end']) if (Object.hasOwn(data.payload, key)) message.payload[key] = data.payload[key];
      if (message.payload.kind === 'reference') { refer(message); return; }
      if (message.payload.kind === 'media') { void media(message); return; }
      if (message.payload.kind === 'stream') { void stream(message); return; }
      if (message.payload.kind === 'intake' && (waiting.current || pending)) {
        complete(message, undefined, 'Finish the current submission first.');
        return;
      }
      if (message.payload.kind === 'intake') void submit(message);
      else api(endpoint, { ...message.payload, ...scope }).then(value => complete(message, value), failure => complete(message, undefined, failure.message));
    };
    window.addEventListener('message', receive);
    return () => { alive.current = false; window.removeEventListener('message', receive); };
  }, [endpoint, context, pending, onReference]);

  useEffect(sendList, [controls.query, controls.sort, page, list !== null]);
  useEffect(() => {
    const request = requestAnimationFrame(sendAppearance);
    return () => cancelAnimationFrame(request);
  }, [resolved, endpoint, context]);
  const choose = selection => submit(pending.message, { ...pending.selection, ...selection });
  const cancel = () => { complete(pending.message, undefined, 'Submission cancelled.'); setPending(null); };
  const listControls = {
    ...controls,
    setQuery: query => { controls.setQuery(query); setPage(0); },
    setSort: sort => { controls.setSort(sort); setPage(0); },
  };
  return <div className="extension-surface">
    {(heading || list !== null) && <div className="extension-toolbar">
      {heading}
      {list !== null && <div className="extension-list">
        <ListControls controls={listControls} sorts={sorts} searchLabel="Search board tickets"/>
        <Pager paged={{ page, pages: list, setPage }} label="Board pages"/>
      </div>}
    </div>}
    {pending?.question.kind === 'repository' && <section className="extension-question" aria-label="Destination repository">
      <p role="status">{pending.question.text}</p>
      {pending.question.candidates.map(({ id, name }) => <Button key={id} type="button" size="sm" variant="outline" disabled={busy} onClick={() => choose({ destination: id })}>{name}</Button>)}
      <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={cancel}>Cancel</Button>
    </section>}
    {pending?.question.kind === 'branch' && <section className="extension-question">
      <BranchQuestion question={pending.question} busy={busy} onChoose={branch => choose({ branch })}/>
      <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={cancel}>Cancel</Button>
    </section>}
    <Problem>{error}</Problem>
    {result && <p role="status" className="extension-result">Ticket linked to a dispatch run. <Link href={`/runs/${result}`}>Open run</Link></p>}
    <iframe ref={frame} title={view.title} sandbox="allow-scripts" allow="fullscreen" src={there(`${endpoint}?${context}`) + (fragment || '')} onLoad={() => { endStreams(); sendList(); sendAppearance(); }}/>
  </div>;
}
