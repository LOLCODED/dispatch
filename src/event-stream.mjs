const quietMs = 20_000;

// Proxies and fetch cut a connection that stays silent for minutes, so a quiet stream still says something.
export function openEventStream(res, { everyMs = quietMs } = {}) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'keep-alive' });
  const timer = setInterval(() => { if (!res.writableNeedDrain) res.write(': still here\n\n'); }, everyMs);
  timer.unref();
  res.once('close', () => clearInterval(timer));
}
