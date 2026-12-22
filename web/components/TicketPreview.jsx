import { useId, useRef, useState } from 'react';
import { ArrowRight, ArrowUpRight, CircleAlert, CircleCheck, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { IconButton } from '@/components/IconButton';
import { Pager, usePage } from '@/components/ListControls';
import { extensionPath } from '@/components/ExtensionFrame';
import { api, Link } from '@/lib/workspace';

function Matches({ rows, failed }) {
  const page = usePage(rows, 4);
  return <details open={failed || undefined}>
    <summary>{failed ? 'Unconfirmed moves' : 'Matching tickets'} ({rows.length})</summary>
    <ul>{page.items.map((row, index) => <li key={row.input ?? index}>
      <span>{row.title}</span><small>{failed ? row.reason : row.state}</small>
    </li>)}</ul>
    <Pager paged={page} label="Ticket pages"/>
  </details>;
}

function BoardLink({ board }) {
  const query = new URLSearchParams({ repository: board.connectionId });
  if (board.sprint) query.set('sprint', board.sprint);
  return <div className="reply-links">
    <Link href={extensionPath(board) + '?' + query}>Open board <ArrowUpRight size={14}/></Link>
  </div>;
}

const progress = { enable: 'Enabling permission…', move: 'Moving tickets…', refresh: 'Checking the board…' };

function MovePreview({ result, dismiss, onRecheck }) {
  const [updated, setUpdated] = useState(null), [busy, setBusy] = useState(''), [error, setError] = useState('');
  const pending = useRef(false), description = useId();
  const { board, message, rows = [], permission, move, completed, failures = [] } = updated ?? result;
  const actionable = !completed && move?.token && rows.length > 0 && (!permission || move.permissionScope);
  const label = permission ? 'Enable “' + permission + '”' :
    'Move ' + rows.length + (rows.length === 1 ? ' ticket to ' : ' tickets to ') + move?.destination;
  const Icon = permission ? ShieldCheck : ArrowRight;

  async function perform(event, operation) {
    if (pending.current || event.detail > 1) return;
    pending.current = true;
    setBusy(operation);
    try {
      // Only an explicit refresh may repeat the original read when its token has expired.
      const recheck = operation === 'refresh' && onRecheck;
      const expired = /expired|already used/i;
      const next = recheck && expired.test(error) ? await recheck(board.connectionId) :
        await api('/api/director/ticket-moves', { token: move.token, operation }).catch(failure => {
          if (recheck && expired.test(failure.message)) return recheck(board.connectionId);
          throw failure;
        });
      if (!next) return;
      setUpdated(next);
      setError('');
      if (operation !== 'refresh') window.dispatchEvent(new Event('dispatch-refresh'));
    } catch (failure) {
      setError(failure.message);
    } finally {
      pending.current = false;
      setBusy('');
    }
  }

  return <section className="ticket-preview" aria-label={completed ? 'Ticket move result' : 'Ticket move preview'} aria-busy={Boolean(busy)}>
    <div className="desk-title">
      {completed && (failures.length ? <CircleAlert className="ticket-warning" aria-hidden="true"/> : <CircleCheck aria-hidden="true"/>)}
      <p role="status">{progress[busy] ?? message}</p>
      <IconButton type="button" label="Dismiss preview" icon={X} disabled={Boolean(busy)} onClick={dismiss}/>
    </div>
    {!completed && rows.length > 0 && <Matches key={move?.token} rows={rows}/>}
    {completed && failures.length > 0 && <Matches rows={failures} failed/>}
    {error && <p role="alert">{error}</p>}
    {actionable && <>
      {!error && permission && <p id={description} className="ticket-scope">
        Applies to <strong>{move.connector} · {move.permissionScope}</strong> until you turn it off. You’ll confirm the move separately.
      </p>}
      <div className="ticket-actions">
        {!error && <button type="button" className="ticket-confirm" disabled={Boolean(busy)}
          aria-describedby={permission ? description : undefined} onClick={event => perform(event, permission ? 'enable' : 'move')}>
          <Icon size={16} aria-hidden="true"/><span>{label}</span>
        </button>}
        {error ? <button type="button" disabled={Boolean(busy)} onClick={event => perform(event, 'refresh')}>
          <RefreshCw size={15} aria-hidden="true"/>Refresh preview
        </button> : <IconButton type="button" label="Refresh preview" icon={RefreshCw} disabled={Boolean(busy)}
          onClick={event => perform(event, 'refresh')}/>}
      </div>
    </>}
    {!actionable && !completed && <BoardLink board={board}/>}
  </section>;
}

export function TicketPreview({ result, dismiss, onRecheck }) {
  // A new request can arrive in the same composer while an older preview refreshes.
  return <MovePreview key={result.move?.token ?? result.message} result={result} dismiss={dismiss} onRecheck={onRecheck}/>;
}
