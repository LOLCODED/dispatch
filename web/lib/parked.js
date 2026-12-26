import { api, navigate, useWorkspace } from '@/lib/workspace';
import { useAction } from '@/lib/use-action';

export function usePlan({ id }) {
  const { busy, error, perform } = useAction();
  const act = (action, more) => perform(async () => {
    const result = await api(`/api/parked/${id}`, { action, ...more });
    window.dispatchEvent(new Event('dispatch-refresh'));
    if (result.runId) navigate(`/runs/${result.runId}`);
    return result;
  });
  return { busy, error, act };
}

// An offer goes before the plan it would replace.
export function usePlanFor(runId) {
  const plans = (useWorkspace().state.parked ?? []).filter(plan => plan.latestRunId === runId && plan.state !== 'started');
  return plans.find(plan => plan.state === 'offered') ?? plans[0];
}
