import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { frameTokens } from '@/lib/frame-appearance';
import { answerPanel, styleVariables } from '@/lib/panel-host.mjs';
import { useTheme } from '@/lib/theme';

const tallest = 2000, wordsLimit = 4000, startsWithinMs = 10_000;

function contextNow(frame, theme, full) {
  const width = frame.current?.clientWidth ?? 0;
  return {
    theme, displayMode: full ? 'fullscreen' : 'inline', availableDisplayModes: ['inline', 'fullscreen'], platform: 'web', locale: navigator.language, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    containerDimensions: full ? { width, height: frame.current?.clientHeight ?? 0 } : { width, maxHeight: tallest },
    styles: { variables: styleVariables(frameTokens(), getComputedStyle(document.body).fontFamily) },
  };
}

// A panel that came with a tool (MCP Apps). It is sealed like an agent's page and speaks the standard's messages.
export function ToolPanel({ src, title, full, onFull, onAnswer }) {
  const frame = useRef(null), data = useRef(null), [height, setHeight] = useState(240), [state, setState] = useState('opening'), { resolved } = useTheme();
  const post = message => frame.current?.contentWindow?.postMessage({ jsonrpc: '2.0', ...message }, '*');
  const context = () => contextNow(frame, resolved, full);
  const began = () => {
    setState('open');
    post({ method: 'ui/notifications/tool-input', params: { arguments: data.current?.input ?? {} } });
    if (data.current) post({ method: 'ui/notifications/tool-result', params: data.current.result });
  };
  const receive = useEffectEvent(event => {
    const message = event.data;
    if (event.source !== frame.current?.contentWindow || event.origin !== 'null' || !message) return;
    if (message.dispatch === 'panel') { data.current = message; return; }
    if (message.jsonrpc !== '2.0' || typeof message.method !== 'string') return;
    if (message.method === 'ui/notifications/initialized') { began(); return; }
    if (message.method === 'ui/notifications/size-changed' && Number.isFinite(message.params?.height)) { setHeight(Math.min(tallest, Math.max(80, Math.ceil(message.params.height)))); return; }
    if (message.id === undefined) return;
    post({ id: message.id, ...answerPanel(message, {
      context: context(), pressed: navigator.userActivation?.isActive === true, onMessage: onAnswer && (text => onAnswer(text.slice(0, wordsLimit), null)),
      onLink: url => window.open(url, '_blank', 'noopener,noreferrer'), onMode: mode => { if (mode === 'fullscreen' || mode === 'inline') { onFull(mode === 'fullscreen'); return mode; } return full ? 'fullscreen' : 'inline'; },
    }) });
  });
  const changed = useEffectEvent(() => { if (state === 'open') post({ method: 'ui/notifications/host-context-changed', params: context() }); });
  useEffect(() => { window.addEventListener('message', receive); return () => window.removeEventListener('message', receive); }, []);
  useEffect(() => { const request = requestAnimationFrame(changed); return () => cancelAnimationFrame(request); }, [resolved, full]);
  useEffect(() => { if (state !== 'opening') return; const timer = setTimeout(() => setState('silent'), startsWithinMs); return () => clearTimeout(timer); }, [state]);
  if (state === 'silent') return <p className="panel-silent">This panel did not open here. Its answer is in the tool call.</p>;
  return <iframe ref={frame} className="shown-page tool-panel" title={title} sandbox="allow-scripts" allow="fullscreen" src={src} height={full ? undefined : height}/>;
}
