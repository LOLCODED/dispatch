import { Button } from '@/components/ui/button';
import { ApprovalShell, CommandLine, CommandOutput } from '@/components/ui/command-shell';
import { Problem } from '@/components/ui/notice';
import { AgentText } from '@/components/AgentText';
import { api } from '@/lib/workspace';
import { useAction } from '@/lib/use-action';

// The agent waits here until its owner lets one step through.
export function ApprovalCard({ run, request, onUpdate }) {
  const { kind, title, text, reason } = request.approval, { busy, error, perform } = useAction();
  const options = request.questions[0].options, allow = options[0], refuse = options.at(-1), wider = options.slice(1, -1);
  const answer = option => perform(async () => onUpdate(await api(`/api/runs/${run.id}/respond`, { requestId: request.id, answers: { access: option.label } })));
  const choice = (option, variant) => <Button key={option.label} type="button" size="sm" variant={variant} title={option.description} disabled={busy} onClick={() => answer(option)}>{option.label}</Button>;
  return <div className="command-turn">
    {reason && <AgentText results={false}>{reason}</AgentText>}
    <ApprovalShell kind={kind} title={title} footer={<>{choice(allow, 'default')}{wider.map(option => choice(option, 'ghost'))}<span className="grow"/>{choice(refuse, 'ghost')}</>}>
      {kind === 'command' ? <CommandLine command={text}/> : text && <CommandOutput>{text}</CommandOutput>}
    </ApprovalShell>
    <Problem>{error}</Problem>
  </div>;
}
