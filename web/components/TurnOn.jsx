import { Notice, NoticeAction } from '@/components/ui/notice';
import { api } from '@/lib/workspace';

export function TurnOn({ connector, action, label, busy, perform, onDone, at = path => path }) {
  const allow = () => perform(async () => {
    await api(at('/api/connectors'), { id: connector, actions: { [action]: true } });
    window.dispatchEvent(new Event('dispatch-refresh')); await onDone?.();
  });
  return <Notice kind="caution" title={`${label} is turned off`} actions={<NoticeAction kind="caution" disabled={busy} onClick={allow}>Turn on</NoticeAction>}/>;
}
