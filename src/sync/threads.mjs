const byTime = (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);

export const turnsOf = records => records.filter(record => record.kind === 'turn')
  .map(({ id, device, deviceName, body }) => ({ ...body, id, device, deviceName }));

// The first reply to a turn continues the chat. A reply another device made to the same turn becomes a linked fork, on every device alike.
function placeTurns(turns) {
  const known = new Map(turns.map(turn => [turn.id, turn])), replies = new Map(), placed = new Map();
  const roots = turns.filter(turn => !known.has(turn.previous)).sort(byTime);
  for (const turn of turns) if (known.has(turn.previous)) replies.set(turn.previous, [...(replies.get(turn.previous) ?? []), turn]);
  const waiting = roots.map(turn => ({ turn, thread: turn.chat, forkOf: null })).reverse();
  while (waiting.length) {
    const next = waiting.pop();
    if (placed.has(next.turn.id)) continue;
    placed.set(next.turn.id, next);
    const [first, ...others] = (replies.get(next.turn.id) ?? []).sort(byTime);
    const place = turn => turn === first || turn.device === first.device ? { turn, thread: next.thread, forkOf: next.forkOf } : { turn, thread: turn.id, forkOf: next.thread };
    waiting.push(...[...others, ...(first ? [first] : [])].map(place));
  }
  return placed;
}

const settledBy = (meta, latest) => meta?.settled === undefined ? latest.pr?.state === 'MERGED' : meta.settled === latest.id;

function describe(id, forkOf, turns, meta, removed) {
  const latest = turns.at(-1), first = turns[0], fork = forkOf ? `${first.title} (${first.deviceName})` : first.title;
  const project = meta?.project === undefined ? latest.project ?? null : meta.project;
  return {
    id, chat: first.chat, forkOf, named: Boolean(meta?.title), filed: meta?.project !== undefined, decided: meta?.settled !== undefined, title: meta?.title || fork, pinned: Boolean(meta?.pinned), settled: settledBy(meta, latest),
    project: removed.has(project?.id) ? null : project, repositories: [...new Set(turns.flatMap(turn => turn.repositories ?? []).map(item => item.name))],
    latest: { id: latest.id, device: latest.device, deviceName: latest.deviceName, status: latest.status, finishedAt: latest.finishedAt }, turnIds: turns.map(turn => turn.id),
  };
}

export function buildThreads(records) {
  const meta = new Map(records.filter(record => record.kind === 'chat').map(record => [record.id, record.body])), threads = new Map();
  const removed = new Set(records.filter(record => record.kind === 'project' && record.body.deleted).map(record => record.id));
  for (const { turn, thread, forkOf } of placeTurns(turnsOf(records)).values()) {
    if (!threads.has(thread)) threads.set(thread, { forkOf, turns: [] });
    threads.get(thread).turns.push(turn);
  }
  return [...threads].map(([id, { forkOf, turns }]) => describe(id, forkOf, turns.sort(byTime), meta.get(id), removed));
}

// Everything said up to a thread's last turn, including what came before it forked.
export function transcript(records, thread) {
  const turns = new Map(turnsOf(records).map(turn => [turn.id, turn])), own = thread.turnIds.map(id => turns.get(id)), before = [], seen = new Set(thread.turnIds);
  for (let turn = turns.get(own[0].previous); turn && !seen.has(turn.id); turn = turns.get(turn.previous)) { seen.add(turn.id); before.unshift(turn); }
  return [...before, ...own];
}
