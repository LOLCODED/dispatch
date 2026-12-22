import { ArrowUpRight, X } from 'lucide-react';
import { IconButton } from '@/components/IconButton';
import { extensionPath } from '@/components/ExtensionFrame';
import { Link } from '@/lib/workspace';

export function TicketPreview({ result, dismiss }) {
  const { board, message, rows, permission } = result;
  const query = new URLSearchParams({ repository: board.connectionId });
  if (board.sprint) query.set('sprint', board.sprint);
  return <section className="ticket-preview" aria-label="Ticket move preview">
    <div className="desk-title">
      <p role="status">{message}</p>
      <IconButton type="button" label="Dismiss preview" icon={X} onClick={dismiss}/>
    </div>
    {rows.length > 0 && <details>
      <summary>Matching tickets ({rows.length})</summary>
      {rows.map(row => <div className="desk-row" key={row.input}><span>{row.title}</span><small>{row.state}</small></div>)}
    </details>}
    <div className="reply-links">
      <Link href={extensionPath(board) + '?' + query}>Open board <ArrowUpRight size={14}/></Link>
      {permission && <Link href="/setup/integrations#connectors">Review permissions <ArrowUpRight size={14}/></Link>}
    </div>
  </section>;
}
