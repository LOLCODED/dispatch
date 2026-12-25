import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/workspace';

const running = session => session.disconnected || session.status === 'running';

// What a tab needs to come back after a restart. A session that ended by itself leaves nothing to continue.
export const describe = session => ({ id: session.id, profile: session.profile, name: session.name, projectId: session.projectId, runId: session.runId, ...(running(session) && session.sessionId && { sessionId: session.sessionId }) });
export const outdated = (saved, session) => saved.name !== session.name || saved.sessionId !== describe(session).sessionId;

// The workspace names a new terminal only on its next refresh.
export function useStartedTerminals(listed) {
  const [started, set] = useState([]), known = new Set(listed.map(({ id }) => id));
  useEffect(() => { if (started.some(({ id }) => known.has(id))) set(before => before.filter(({ id }) => !known.has(id))); }, [listed, started]);
  return [started.filter(({ id }) => !known.has(id)), session => set(before => [...before.filter(({ id }) => id !== session.id), session])];
}

// Only a terminal whose conversation is still on this device keeps its tab. A shell has none.
export function useRecoverable(lost) {
  const [found, setFound] = useState({}), [problems, setProblems] = useState({});
  const named = lost.filter(({ sessionId }) => sessionId), unknown = named.filter(({ sessionId }) => !Object.hasOwn(found, sessionId)).map(({ sessionId }) => sessionId).join();
  useEffect(() => {
    if (!unknown) return;
    const settle = present => setFound(before => ({ ...before, ...Object.fromEntries(unknown.split(',').map(id => [id, present(id)])) }));
    api('/api/cli-sessions').then(sessions => { const open = new Set(sessions.filter(({ gone }) => !gone).map(({ id }) => id)); settle(id => open.has(id)); }, () => settle(() => true));
  }, [unknown]);
  const missing = named.filter(({ sessionId }) => found[sessionId] !== false).map(terminal => ({ ...terminal, disconnected: true, activity: 'Disconnected', ready: found[terminal.sessionId], problem: problems[terminal.id] }));
  const report = (id, problem) => setProblems(before => ({ ...before, [id]: problem }));
  return { missing, resume: { failed: report, retry: id => report(id, undefined) } };
}

// Continues the panels on screen one at a time, so each change builds on the layout the last one left.
export function useResume(panels, workspaceId, { failed }, continued) {
  const [busy, setBusy] = useState(false), latest = useRef(continued);
  latest.current = continued;
  const next = busy ? undefined : panels.find(({ disconnected, ready, problem }) => disconnected && ready && !problem);
  useEffect(() => {
    if (!next) return;
    setBusy(true);
    resume(next, workspaceId).then(session => latest.current(next.id, session), failure => failed(next.id, failure.message)).finally(() => setBusy(false));
  }, [next?.id]);
}

async function resume({ sessionId, name }, workspaceId) {
  const session = await api(`/api/cli-sessions/${sessionId}`, { workspaceId });
  if (session.name !== name) await api(`/api/terminals/${session.id}`, { name });
  return { ...session, name };
}
