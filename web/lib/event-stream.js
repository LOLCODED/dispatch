import { there } from '@/lib/there.mjs';

const noticeMs = 4000, firstRetryMs = 1000, slowestRetryMs = 10_000;

// EventSource gives up for good when a restarting device answers with an error, so this opens it again.
// A short interruption stays quiet: `onLost` hears only about one that lasts.
export function followEvents(path, { onMessage, onExit, onLost, onBack }) {
  let source, retry, notice, wait = firstRetryMs, lost = false;
  const back = () => { clearTimeout(notice); notice = null; wait = firstRetryMs; if (lost) { lost = false; onBack?.(); } };
  const close = () => { clearTimeout(retry); clearTimeout(notice); source.close(); };
  const open = () => {
    source = new EventSource(there(path));
    source.onopen = back;
    source.onmessage = event => { back(); onMessage(event); };
    source.onerror = () => {
      notice ??= setTimeout(() => { lost = true; onLost?.(); }, noticeMs);
      if (source.readyState !== EventSource.CLOSED) return;
      retry = setTimeout(open, wait);
      wait = Math.min(wait * 2, slowestRetryMs);
    };
    if (onExit) source.addEventListener('exit', event => { close(); onExit(JSON.parse(event.data)); });
  };
  open();
  return close;
}
