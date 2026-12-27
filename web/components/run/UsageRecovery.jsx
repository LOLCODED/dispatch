import { AuthorLogo, ProviderText } from '@/components/ProviderIcon';
import { Problem } from '@/components/ui/notice';
import { Button } from '@/components/ui/button';
import { useAction } from '@/lib/use-action';
import { providerName } from '@/lib/providers.mjs';
import { api, Link, navigate, useWorkspace } from '@/lib/workspace';

export function UsageRecovery({ run, onUpdate }) {
  const { busy, error, perform } = useAction(), { state } = useWorkspace();
  if (run.status !== 'blocked' || !run.usageLimit || run.supersededBy || run.worktreeRemovedAt) return null;
  const { provider, retryAt } = run.usageLimit, time = retryAt ? new Date(retryAt) : null;
  const options = (run.usageRecoveryProviders ?? []).filter(id => state.providerSettings?.[id] !== false);
  const choose = id => perform(async () => {
    const next = await api(`/api/runs/${run.id}/usage-recovery`, { provider: id });
    onUpdate(next); navigate(`/runs/${next.id}`);
  });
  return <section className="question-bar" aria-label="Provider usage limit">
    <h2 className="question-bar-text"><ProviderText provider={provider}/> reached its usage limit</h2>
    {time && <p>Reported reset <time dateTime={retryAt}>{time.toLocaleString()}</time></p>}
    {run.usageRecoveryProblem && <p>{run.usageRecoveryProblem}</p>}
    <p>Your changes are saved in this task. Switching providers starts a fresh session with the ticket, recent replies and a summary of the current changes.</p>
    <div className="flex flex-wrap items-center gap-2 mt-2">
      {options.filter(id => id !== provider).map(id => <Button key={id} type="button" size="sm" variant="outline" disabled={busy} onClick={() => choose(id)}><AuthorLogo provider={id}/>Continue with {providerName(id)}</Button>)}
      {options.includes(provider) && <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => choose(provider)}><AuthorLogo provider={provider}/>Retry {providerName(provider)}</Button>}
      {options.every(id => id === provider) && <Link href="/setup/integrations#providers" className="back-link">Manage providers</Link>}
    </div>
    <Problem>{error}</Problem>
  </section>;
}
