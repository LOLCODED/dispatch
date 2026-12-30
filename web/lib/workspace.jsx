import { createContext, useContext, useEffect, useState } from 'react';
import { receivePreferences, refreshStarted } from '@/lib/server-preferences';
import { framed, leavesFrame, pathNow, there } from '@/lib/there.mjs';
export const terminal = new Set(['planned', 'ready', 'failed', 'cancelled', 'interrupted', 'blocked', 'budget_exceeded']);
async function send(path, data, signal) {
  const response = await fetch(there(path), { signal, ...(data === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) }) });
  if (response.status === 401 && response.headers.get('X-Dispatch-Pair') === 'required') location.replace('/');
  return response;
}
export async function api(path, data, signal) {
  const response = await send(path, data, signal), value = await response.json(); if (!response.ok) throw Object.assign(new Error(value.error ?? 'Request failed'), { question: value.question, status: response.status }); return value;
}
export async function apiMedia(path, data) {
  const response = await send(path, data);
  if (!response.ok) throw new Error((await response.json()).error ?? 'Request failed');
  const header = name => response.headers.get(`X-Media-${name}`);
  return { bytes: await response.arrayBuffer(), type: header('Type'), start: Number(header('Start')), size: Number(header('Size')) };
}
export async function apiStream(path, data, signal, onBytes) {
  const response = await send(path, data, signal);
  if (!response.ok) throw new Error((await response.json()).error ?? 'Request failed');
  const reader = response.body.getReader();
  for (let part = await reader.read(); !part.done; part = await reader.read()) onBytes(part.value);
}
export function preference(key, fallback = '') { try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; } }
export function savePreference(key, value) { try { localStorage.setItem(key, value); } catch { /* Storage can be disabled. */ } }
// Keep existing run links usable in the browser and conversation links stable across desktop turns.
const chatPath = path => path.replace(/^\/runs\/(?=[a-f0-9-]+(?:[?#]|$))/, '/chat/');
export function navigate(path, { replace = false } = {}) {
  if (leavesFrame(path)) return;
  if (pathNow().startsWith('/chat/')) path = chatPath(path);
  history[replace ? 'replaceState' : 'pushState']({}, '', there(path)); window.dispatchEvent(new PopStateEvent('popstate')); window.scrollTo(0, 0);
}
export function Link({ href, onClick, ...props }) {
  if (useContext(WorkspaceContext)?.state.desktop && href) href = chatPath(href);
  return <a href={href && there(href)} {...props} onClick={event => { onClick?.(event); if (!event.defaultPrevented && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && event.button === 0 && !props.target && props.download === undefined && href.startsWith('/')) { event.preventDefault(); navigate(href); } }} />;
}
export function usePath() { const [path, setPath] = useState(pathNow); useEffect(() => { const update = () => setPath(pathNow()); window.addEventListener('popstate', update); return () => window.removeEventListener('popstate', update); }, []); return path; }
const WorkspaceContext = createContext(null), redrawMs = 30_000;
export function WorkspaceProvider({ children }) {
  const [state, setState] = useState({ runs: [], tasks: [], projects: [], labels: {} }), [loaded, setLoaded] = useState(false), [connected, setConnected] = useState(true);
  useEffect(() => {
    let stopped = false, timer, pending = false, drawn = { at: 0 };
    const controller = new AbortController();
    // A redraw of the whole app every two seconds is costly, but texts such as "5m ago" still have to move on.
    const draw = result => {
      const text = JSON.stringify(result), now = Date.now();
      if (text === drawn.text && now - drawn.at < redrawMs) return;
      drawn = { text, at: now }; setState(result);
    };
    const refresh = async () => {
      clearTimeout(timer);
      if (stopped || pending) return;
      pending = true;
      try {
        const asked = refreshStarted(), result = await api('/api/workspace', undefined, controller.signal);
        if (!stopped) { if (!framed) receivePreferences(result.preferences, asked); draw(result); setLoaded(true); setConnected(true); }
      } catch { if (!stopped) setConnected(false); }
      finally { pending = false; if (!stopped) timer = setTimeout(refresh, document.hidden ? 10000 : 2000); }
    };
    refresh();
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('popstate', refresh);
    window.addEventListener('dispatch-refresh', refresh);
    return () => { stopped = true; clearTimeout(timer); controller.abort(); document.removeEventListener('visibilitychange', refresh); window.removeEventListener('popstate', refresh); window.removeEventListener('dispatch-refresh', refresh); };
  }, []);

  return <WorkspaceContext.Provider value={{ state, loaded, connected }}>{children}</WorkspaceContext.Provider>;
}
export const useWorkspace = () => useContext(WorkspaceContext);
export function duration(ms) { if (ms == null) return '—'; const seconds = Math.floor(ms / 1000); if (seconds < 60) return `${seconds}s`; const minutes = Math.floor(seconds / 60); return minutes < 60 ? `${minutes}m ${seconds % 60}s` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`; }
export const count = n => n == null ? 'Not reported' : new Intl.NumberFormat().format(n);
export function Metric({ label, value, note }) { return <div className="metric"><span>{label}</span><strong>{value}</strong>{note && <small>{note}</small>}</div>; }
