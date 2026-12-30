import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { FileCode2, Maximize2, Minimize2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { artifactUrl } from '@/components/run/Artifacts';
import { CodeLines } from '@/components/run/CodeLines';
import { ChangingCard, FileCard, GuideCard } from '@/components/run/FileCard';
import { attachFile } from '@/components/work/Attachments';
import { frameTokens } from '@/lib/frame-appearance';
import { opensOver, shownKind } from '@/lib/shown.mjs';
import { ToolPanel } from '@/components/run/ToolPanel';
import { useTheme } from '@/lib/theme';
import './shown.css';

const answerLimit = 4000, tallest = 2000;
export const attachAnswer = (key, data) => data ? attachFile(key, 'page-answer.json', data) : null;

// A sealed page that wears dispatch's colours. It can only ask to be this tall, offer an answer and leave full screen.
function PageFrame({ src, title, full, onAnswer, onLeave }) {
  const frame = useRef(null), [height, setHeight] = useState(240), { resolved } = useTheme();
  const dress = () => frame.current?.contentWindow?.postMessage({ type: 'appearance', theme: resolved, tokens: frameTokens() }, '*');
  const receive = useEffectEvent(event => {
    const { data } = event;
    if (event.origin !== 'null' || event.source !== frame.current?.contentWindow || data?.dispatch !== 'shown') return;
    if (data.type === 'ready') dress();
    if (data.type === 'height' && Number.isFinite(data.height)) setHeight(Math.min(tallest, Math.max(80, data.height)));
    if (data.type === 'leave') onLeave();
    if (data.type === 'answer' && typeof data.text === 'string' && data.text.trim() && navigator.userActivation?.isActive) onAnswer?.(data.text.trim().slice(0, answerLimit), typeof data.data === 'string' ? data.data : null);
  });
  useEffect(() => { window.addEventListener('message', receive); return () => window.removeEventListener('message', receive); }, []);
  useEffect(() => { const request = requestAnimationFrame(dress); return () => cancelAnimationFrame(request); }, [resolved]);
  return <iframe ref={frame} className="shown-page" title={title} sandbox="allow-scripts allow-pointer-lock" allow="autoplay; fullscreen; gamepad" src={src} height={full ? undefined : height}/>;
}

function Body({ kind, src, artifact, runId, full, onFull, onAnswer, onLeave, onOpen, siblings }) {
  const label = artifact.caption || artifact.name;
  if (artifact.panel) return <ToolPanel src={`${src}?page`} title={label} full={full} onFull={onFull} onAnswer={onAnswer}/>;
  if (kind === 'page') return <PageFrame src={`${src}?page`} title={label} full={full} onAnswer={onAnswer} onLeave={onLeave}/>;
  if (kind === 'video') return <video src={`${src}?inline`} controls playsInline loop preload="metadata" aria-label={label}/>;
  if (kind === 'audio') return <audio src={`${src}?inline`} controls preload="metadata" aria-label={label}/>;
  if (kind === 'code') return <CodeLines src={src} artifact={artifact}/>;
  return <Button type="button" variant="ghost" className="shown-image" aria-label={`Open ${label}`} onClick={() => onOpen?.({ runId, artifact, items: siblings })}><img src={`${src}?inline`} alt={label}/></Button>;
}

// The conversation fades at its edges, which would also clip this. The browser's top layer is outside of that, and the page keeps its state.
function useTopLayer(ref, on) {
  useLayoutEffect(() => {
    const element = ref.current;
    if (!on) return;
    element.popover = 'manual'; element.showPopover();
    return () => { element.popover = null; };
  }, [ref, on]);
}

export function Shown({ runId, artifact, siblings = [artifact], onAnswer, onOpen }) {
  const figure = useRef(null), [full, setFull] = useState(false), kind = shownKind(artifact), page = kind === 'page', caption = artifact.caption ?? (kind === 'code' ? null : '');
  useTopLayer(figure, full);
  useEffect(() => {
    if (!full) return;
    const leave = event => { if (event.key === 'Escape') { event.stopPropagation(); setFull(false); } };
    window.addEventListener('keydown', leave, true); return () => window.removeEventListener('keydown', leave, true);
  }, [full]);
  const [label, Icon] = full ? ['Exit full screen', Minimize2] : ['Full screen', Maximize2];
  const answer = onAnswer && ((text, data) => { onAnswer(text, data); setFull(false); });
  return <figure ref={figure} className="shown" data-kind={kind} data-full={full || undefined}>
    {(caption || page || kind === 'code') && <figcaption>
      {kind === 'code' && <><FileCode2 size={14} aria-hidden="true"/><code>{artifact.name}</code></>}<span>{artifact.panel ? <><strong>{artifact.name}</strong> from {artifact.panel.from}</> : caption}</span>
      {page && <Button type="button" variant="ghost" size="icon-sm" aria-label={label} title={label} aria-pressed={full} onClick={() => setFull(!full)}><Icon aria-hidden="true"/></Button>}
    </figcaption>}
    <Body kind={kind} src={artifactUrl(runId, artifact)} artifact={artifact} runId={runId} full={full} onFull={setFull} onAnswer={answer} onLeave={() => setFull(false)} onOpen={onOpen} siblings={siblings}/>
  </figure>;
}

export function ShownList({ runId, artifacts, onAnswer, onOpen }) {
  const pictures = artifacts.filter(artifact => shownKind(artifact) === 'image');
  return <div className="shown-list" data-pictures={pictures.length > 1 && pictures.length === artifacts.length || undefined}>{artifacts.map(artifact => artifact.guide ? <GuideCard key={artifact.id} runId={runId} artifact={artifact}/> : artifact.live ? <ChangingCard key={artifact.id} runId={runId} artifact={artifact}/> : opensOver(artifact) ? <FileCard key={artifact.id} runId={runId} artifact={artifact}/> : <Shown key={artifact.id} runId={runId} artifact={artifact} siblings={pictures} onAnswer={onAnswer} onOpen={onOpen}/>)}</div>;
}
