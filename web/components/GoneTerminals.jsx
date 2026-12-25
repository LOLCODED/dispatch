import { Notice, NoticeAction } from '@/components/ui/notice';
import { goneSummary } from '@/lib/terminal-gone.mjs';

export function GoneTerminals({ gone, showEarlier, onDismiss }) {
  if (!gone.length) return null;
  const { title, lines, earlier } = goneSummary(gone);
  return <Notice kind="note" placement="bar" title={title} onDismiss={onDismiss} actions={earlier && <NoticeAction kind="note" onClick={showEarlier}>Earlier sessions</NoticeAction>}>
    {lines.map(line => <p key={line}>{line}</p>)}
  </Notice>;
}
