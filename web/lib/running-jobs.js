import { useDevices } from '@/lib/devices';
import { isGoing, needsOwner } from '@/lib/jobs.mjs';
import { useWorkspace } from '@/lib/workspace';

// Jobs of this device and of the connected ones, each with the chat it belongs to.
export function useRunningJobs() {
  const { state } = useWorkspace(), { self, servers } = useDevices(), runs = new Map(state.runs.map(run => [run.id, run]));
  const here = (state.jobs ?? []).map(job => { const run = runs.get(job.runId); return { ...job, device: self.name ?? 'This computer', href: run && `/chat/${job.runId}`, chatTitle: state.board?.items?.[job.chat]?.title ?? run?.summary ?? run?.title }; });
  return [...here, ...servers.filter(server => server.online).flatMap(server => (server.jobs ?? []).map(job => ({ ...job, device: server.name, api: `/there/${new URL(server.origin).host}`, href: `/shared/${job.runId}`, chatTitle: job.chatTitle ?? 'Open the chat' })))];
}
export function useRunningCount() {
  const jobs = useRunningJobs();
  return { going: jobs.filter(isGoing).length, needs: jobs.filter(needsOwner).length };
}
