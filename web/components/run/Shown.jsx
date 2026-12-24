import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { FileCode2, Maximize2, Minimize2 } from 'lucide-react';
import { IconButton } from '@/components/IconButton';
import { Button } from '@/components/ui/button';
import { artifactUrl } from '@/components/run/Artifacts';
import { GuideCard } from '@/components/run/Guide';
import { attachFile } from '@/components/work/Attachments';
import { frameTokens } from '@/lib/frame-appearance';
import { highlight, languageFor } from '@/lib/highlight.mjs';
import { shownKind } from '@/lib/shown.mjs';
import { useTheme } from '@/lib/theme';
import './shown.css';

const answerLimit = 4000, tallest = 2000;
export const attachAnswer = (key, data) => data ? attachFile(key, 'page-answer.json', data) : null;

// A sealed page that wears dispatch's colours. It can only ask to be this tall and offer an answer.
function PageFrame({ src, title, full, onAnswer }) {
  const frame = useRef(null), [height, setHeight] = useState(240), { resolved } = useTheme();
  const dress = () => frame.current?.contentWindow?.postMessage({ type: 'appearance', theme: resolved, tokens: frameTokens() }, '*');
  const receive = useEffectEvent(event => {
    const { data } = event;
    if (event.origin !== 'null' || event.source !== frame.current?.contentWindow || data?.dispatch !== 'shown') return;
    if (data.type === 'ready') dress();
    if (data.type === 'height' && Number.isFinite(data.height)) setHeight(Math.min(tallest, Math.max(80, data.height)));
    if (data.type === 'answer' && typeof data.text === 'string' && data.text.trim() && navigator.userActivation?.isActive) onAnswer?.(data.text.trim().slice(0, answerLimit), typeof data.data === 'string' ? data.data : null);
  });
  useEffect(() => { window.addEventListener('message', receive); return () => window.removeEventListener('message', receive); }, []);
  useEffect(() => { const request = requestAnimationFrame(dress); return () => cancelAnimationFrame(request); }, [resolved]);
  return <iframe ref={frame} className="shown-page" title={title} sandbox="allow-scripts allow-pointer-lock" allow="autoplay; fullscreen; gamepad" src={src} height={full ? undefined : height}/>;
}

function CodeLines({ src, artifact }) {
  const [text, setText] = useState(null), language = languageFor(artifact.name);
  useEffect(() => { const stop = new AbortController(); fetch(src, { signal: stop.signal }).then(response => response.ok ? response.text() : 'This code is no longer kept.').then(setText, () => {}); return () => stop.abort(); }, [src]);
  return <pre className="shown-code" tabIndex={0} aria-label={artifact.name}>{text?.split('\n').map((line, index) => <span key={index}><i aria-hidden="true">{(artifact.first ?? 1) + index}</i><code>{highlight(line, language).map((token, part) => token.type ? <span className={`syntax-${token.type}`} key={part}>{token.text}</span> : token.text)}</code></span>)}</pre>;
}

function Body({ kind, src, artifact, runId, full, onAnswer, onOpen, siblings }) {
  const label = artifact.caption || artifact.name;
  if (kind === 'page') return <PageFrame src={`${src}?page`} title={label} full={full} onAnswer={onAnswer}/>;
  if (kind === 'video') return <video src={`${src}?inline`} controls playsInline loop preload="metadata" aria-label={label}/>;
  if (kind === 'audio') return <audio src={`${src}?inline`} controls preload="metadata" aria-label={label}/>;
  if (kind === 'code') return <CodeLines src={src} artifact={artifact}/>;
  return <Button type="button" variant="ghost" className="shown-image" aria-label={`Open ${label}`} onClick={() => onOpen?.({ runId, artifact, items: siblings })}><img src={`${src}?inline`} alt={label}/></Button>;
}

export function Shown({ runId, artifact, siblings = [artifact], onAnswer, onOpen }) {
  const [full, setFull] = useState(false), kind = shownKind(artifact), page = kind === 'page', caption = artifact.caption ?? (kind === 'code' ? null : '');
  useEffect(() => {
    if (!full) return;
    const leave = event => { if (event.key === 'Escape') { event.stopPropagation(); setFull(false); } };
    window.addEventListener('keydown', leave, true); return () => window.removeEventListener('keydown', leave, true);
  }, [full]);
  const answer = onAnswer && ((text, data) => { onAnswer(text, data); setFull(false); });
  return <figure className="shown" data-kind={kind} data-full={full || undefined}>
    {(caption || page || kind === 'code') && <figcaption>
      {kind === 'code' && <><FileCode2 size={14} aria-hidden="true"/><code>{artifact.name}</code></>}<span>{caption}</span>
      {page && <IconButton type="button" size="icon-sm" label={full ? 'Exit full screen' : 'Full screen'} icon={full ? Minimize2 : Maximize2} aria-pressed={full} onClick={() => setFull(!full)}/>}
    </figcaption>}
    <Body kind={kind} src={artifactUrl(runId, artifact)} artifact={artifact} runId={runId} full={full} onAnswer={answer} onOpen={onOpen} siblings={siblings}/>
  </figure>;
}

export function ShownList({ runId, artifacts, onAnswer, onOpen }) {
  const pictures = artifacts.filter(artifact => shownKind(artifact) === 'image');
  return <div className="shown-list" data-pictures={pictures.length > 1 && pictures.length === artifacts.length || undefined}>{artifacts.map(artifact => artifact.guide ? <GuideCard key={artifact.id} runId={runId} artifact={artifact}/> : <Shown key={artifact.id} runId={runId} artifact={artifact} siblings={pictures} onAnswer={onAnswer} onOpen={onOpen}/>)}</div>;
}
