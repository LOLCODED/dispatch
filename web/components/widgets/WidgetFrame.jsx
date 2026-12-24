import { there } from '@/lib/there.mjs';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { frameTokens } from '@/lib/frame-appearance';
import { useTheme } from '@/lib/theme';
import { api, navigate, useWorkspace } from '@/lib/workspace';

const timedRefreshMs = 5 * 60_000;

export function WidgetFrame({ widget, preview = false, onChat }) {
  const frame = useRef(null), [ready, setReady] = useState(false), { resolved } = useTheme(), { state } = useWorkspace();
  const endpoint = `/api/widgets/${widget.id.slice(5)}`, runs = state.runs.map(run => run.id + run.status).join();
  const post = message => frame.current?.contentWindow?.postMessage(message, '*');
  const refresh = wanted => { const sources = widget.reads.filter(wanted).map(read => read.source); if (sources.length) post({ type: 'refresh', sources }); };
  const read = async ({ id, source }) => {
    try { post({ type: 'data', id, ...await api(`${endpoint}/read`, { source, preview }) }); }
    catch (error) { post({ type: 'data', id, error: error.message }); }
  };
  const receive = useEffectEvent(event => {
    const { data } = event;
    if (event.origin !== 'null' || event.source !== frame.current?.contentWindow || data?.dispatch !== 'widget') return;
    if (data.type === 'ready') { post({ type: 'appearance', theme: resolved, tokens: frameTokens() }); setReady(true); }
    if (data.type === 'read' && typeof data.source === 'string') void read(data);
    if (!navigator.userActivation?.isActive) return;
    if (data.type === 'open' && state.runs.some(run => run.id === data.id)) navigate(`/chat/${data.id}`);
    if (data.type === 'chat' && typeof data.text === 'string') onChat(data.text.slice(0, 2000));
  });
  useEffect(() => { window.addEventListener('message', receive); return () => window.removeEventListener('message', receive); }, []);
  useEffect(() => {
    const request = requestAnimationFrame(() => post({ type: 'appearance', theme: resolved, tokens: frameTokens() }));
    return () => cancelAnimationFrame(request);
  }, [resolved]);
  const refreshOwn = useEffectEvent(() => refresh(read => read.own)), refreshTimed = useEffectEvent(() => { if (!document.hidden) refresh(read => read.timed); });
  useEffect(() => { refreshOwn(); }, [runs]);
  useEffect(() => { const timer = setInterval(() => refreshTimed(), timedRefreshMs); return () => clearInterval(timer); }, []);
  return <iframe ref={frame} className="widget-frame" title={widget.title} data-ready={ready} sandbox="allow-scripts" src={there(`${endpoint}?v=${encodeURIComponent(widget.updatedAt)}`)}/>;
}
