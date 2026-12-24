import { useCallback, useEffect, useRef, useState } from 'react';
import { followEvents } from '@/lib/event-stream';
import { api, preference, savePreference } from '@/lib/workspace';
import { latestRun } from '../../src/conversations.mjs';

export function useRunStream(id) {
  const [update, setUpdate] = useState(null), [error, setError] = useState('');
  useEffect(() => {
    return followEvents(`/api/runs/${id}/events`, { onMessage: event => { try { setUpdate(JSON.parse(event.data)); } catch { setError('Could not read run update.'); } } });
  }, [id]);
  return { run: update?.id === id ? update : null, setRun: setUpdate, error };
}

const continues = (runs, held, next) => next.id === held.id || next.previousRunId === held.id || latestRun(runs, held).id === next.id;

// A reply is stored as a new run. The turn on screen stays until the new one arrives, and `chat` stays the same, so the page goes on instead of starting over.
export function useChatRun(id, runs) {
  const { run, setRun, error } = useRunStream(id), [shown, show] = useState(null);
  if (run && run !== shown?.run) show({ run, chat: shown && continues(runs, shown.run, run) ? shown.chat : run.id });
  const current = run ?? (shown && continues(runs, shown.run, { id }) ? shown.run : null);
  return { run: current, chat: shown?.chat, setRun, error };
}

export function useNow(ticking) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!ticking) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ticking]);
  return now;
}

export function useRunHistory(id, enabled = true) {
  const [history, setHistory] = useState([]), [error, setError] = useState('');
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    api(`/api/runs/${id}/history`, undefined, controller.signal).then(setHistory).catch(failure => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [id, enabled]);
  return { history, error };
}

const uniqueRuns = runs => [...new Map(runs.toReversed().map(run => [run.id, run])).values()].toReversed();

// The turn that was just on screen counts as history at once, before the server lists it.
export function useChatHistory(run) {
  const { history } = useRunHistory(run.id), [seen, see] = useState({ run, before: [] });
  if (seen.run !== run) see({ run, before: seen.run.id === run.id ? seen.before : uniqueRuns([seen.run, ...seen.before, ...history]) });
  return !run.previousRunId || history[0]?.id === run.previousRunId ? history : uniqueRuns([...seen.before, ...history]).filter(item => item.id !== run.id);
}

// Refetch only after the run changes, so an idle or finished run causes no diff traffic.
// Throttled rather than debounced: a busy turn changes constantly and would otherwise never refresh.
export function useLiveDiff(id, run, enabled) {
  const [diff, setDiff] = useState(null), [error, setError] = useState(''), pending = useRef(null);
  const change = run ? `${run.status}:${run.events.length}:${run.checks.length}:${run.interactions?.length ?? 0}` : '';
  const load = useCallback(async () => {
    if (document.hidden) return;
    try { setDiff(await api(`/api/runs/${id}/diff`)); setError(''); }
    catch (failure) { setError(failure.message); }
  }, [id]);
  useEffect(() => { setDiff(null); setError(''); }, [id]);
  useEffect(() => {
    if (!enabled || !change || pending.current) return;
    pending.current = setTimeout(() => { pending.current = null; load(); }, diff ? 2000 : 0);
  }, [enabled, change, load]);
  useEffect(() => () => { clearTimeout(pending.current); pending.current = null; }, [enabled, load]);
  return { diff, error, reload: load };
}

export function useDraft(key) {
  const [draft, setDraftState] = useState(() => preference(key));
  useEffect(() => { setDraftState(preference(key)); }, [key]);
  const setDraft = useCallback(value => {
    setDraftState(current => {
      const next = typeof value === 'function' ? value(current) : value;
      savePreference(key, next);
      return next;
    });
  }, [key]);
  return [draft, setDraft];
}
