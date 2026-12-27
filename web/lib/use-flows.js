import { useMemo } from 'react';
import { useDevices } from '@/lib/devices';
import { flowsFrom, inSection } from '@/lib/flows.mjs';
import { useWorkspace } from '@/lib/workspace';

// Jobs of this device and of the connected ones, and the plans of this one, each with the chat it belongs to.
export function useFlows() {
  const { state } = useWorkspace(), { self, servers } = useDevices(), { jobs, parked, runs, board } = state;
  return useMemo(() => {
    const byId = new Map(runs.map(run => [run.id, run])), here = { device: self.name ?? 'This computer', staysOn: self.staysOn };
    const chat = (key, runId) => { const run = byId.get(runId); return { ...here, href: run && `/chat/${runId}`, chatTitle: board?.items?.[key]?.title ?? run?.summary ?? run?.title }; };
    const away = servers.filter(server => server.online).flatMap(server => (server.jobs ?? []).map(job => ({ ...job, device: server.name, staysOn: server.staysOn, api: `/there/${new URL(server.origin).host}`, href: `/shared/${job.runId}`, chatTitle: job.chatTitle ?? 'Open the chat' })));
    return flowsFrom([...(jobs ?? []).map(job => ({ ...job, ...chat(job.chat, job.runId) })), ...away],
      (parked ?? []).map(plan => ({ ...plan, ...chat(plan.chat, plan.latestRunId), run: byId.get(plan.latestRunId) })));
  }, [jobs, parked, runs, board, self.name, self.staysOn, servers]);
}
export function useFlowCounts() {
  const flows = useFlows();
  return { needs: inSection(flows, 'needs').length, now: inSection(flows, 'now').length };
}
