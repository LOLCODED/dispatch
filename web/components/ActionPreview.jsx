import { Problem } from '@/components/ui/notice';
import { useId, useRef, useState } from 'react';
import { ArrowRight, CircleAlert, CircleCheck, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { IconButton } from '@/components/IconButton';
import { Pager, usePage } from '@/components/ListControls';
import { api } from '@/lib/workspace';

export async function previewAction({ input, projectId, workspaceId, connectionId }) {
  const result = await api('/api/director/messages', { kind: 'previewAction', input, projectId, workspaceId, connectionId });
  if (result.matched !== false && !result.preview) throw new Error('The action preview was unavailable.');
  return result;
}

function Matches({ rows, label, failed }) {
  const page = usePage(rows, 4);
  return <details open={failed || undefined}>
    <summary>{label} ({rows.length})</summary>
    <ul>{page.items.map((row, index) => <li key={index}>
      <span>{row.title}</span><small>{failed ? row.reason : row.state}</small>
    </li>)}</ul>
    <Pager paged={page} label="Preview pages"/>
  </details>;
}

const progress = { enable: 'Enabling permission…', confirm: 'Applying changes…', refresh: 'Refreshing preview…' };
const expired = /expired|already used/i;

function Preview({ result, lookup, dismiss }) {
  const [updated, setUpdated] = useState(null), [busy, setBusy] = useState(''), [error, setError] = useState('');
  const [choice, setChoice] = useState(null);
  const pending = useRef(false), description = useId();
  const { preview = {}, message, rows = [], completed, failures = [] } = updated ?? result;
  const { token, permission, permissionScope, confirmLabel, connector, itemsLabel } = preview;
  const actionable = !completed && token && (permission ? permissionScope : confirmLabel);
  const Icon = permission ? ShieldCheck : ArrowRight;

  async function recheck(connectionId = preview.connectionId) {
    const next = await previewAction({ ...lookup, connectionId });
    if (next.matched === false) throw new Error('This action is no longer available.');
    return next;
  }
  async function perform(event, operation, connectionId) {
    if (pending.current || event.detail > 1) return;
    pending.current = true;
    setBusy(operation);
    try {
      // Only an explicit refresh can repeat the lookup. Never retry a write.
      const refreshing = operation === 'refresh';
      const next = refreshing && (connectionId || expired.test(error)) ? await recheck(connectionId) :
        await api('/api/director/actions', { token, operation }).catch(failure => {
          if (refreshing && expired.test(failure.message)) return recheck();
          throw failure;
        });
      setUpdated(next);
      setChoice(null);
      setError('');
      if (!refreshing) window.dispatchEvent(new Event('dispatch-refresh'));
    } catch (failure) {
      setChoice(failure.question?.kind === 'connection' ? failure.question : null);
      setError(failure.message);
    } finally {
      pending.current = false;
      setBusy('');
    }
  }

  return <section className="action-preview" aria-label={completed ? 'Action result' : 'Action preview'} aria-busy={Boolean(busy)}>
    <div className="desk-title">
      {completed && (failures.length ? <CircleAlert className="action-warning" aria-hidden="true"/> : <CircleCheck aria-hidden="true"/>)}
      <p role="status">{progress[busy] ?? message}</p>
      <IconButton type="button" label="Dismiss preview" icon={X} disabled={Boolean(busy)} onClick={dismiss}/>
    </div>
    {!completed && rows.length > 0 && <Matches key={token} rows={rows} label={itemsLabel || 'Items'}/>}
    {completed && failures.length > 0 && <Matches rows={failures} label="Unconfirmed items" failed/>}
    <Problem>{error}</Problem>
    {actionable && <>
      {!error && permission && <p id={description} className="action-scope">
        Applies to <strong>{[connector, permissionScope].filter(Boolean).join(' · ')}</strong> until you turn it off. You’ll confirm the action separately.
      </p>}
      <div className="preview-actions">
        {!error && <button type="button" className="action-confirm" disabled={Boolean(busy)}
          aria-describedby={permission ? description : undefined} onClick={event => perform(event, permission ? 'enable' : 'confirm')}>
          <Icon size={16} aria-hidden="true"/><span>{permission ? 'Enable “' + permission + '”' : confirmLabel}</span>
        </button>}
        {choice ? choice.candidates.map(item => <button type="button" key={item.id} disabled={Boolean(busy)}
          onClick={event => perform(event, 'refresh', item.id)}>{item.name}</button>) :
          error ? <button type="button" disabled={Boolean(busy)} onClick={event => perform(event, 'refresh')}>
            <RefreshCw size={15} aria-hidden="true"/>Refresh preview
          </button> : <IconButton type="button" label="Refresh preview" icon={RefreshCw} disabled={Boolean(busy)}
            onClick={event => perform(event, 'refresh')}/>}
      </div>
    </>}
  </section>;
}

export function ActionPreview({ result, lookup, dismiss }) {
  // A new request can arrive in the same composer while an older preview refreshes.
  return <Preview key={result.preview.token ?? result.message} result={result} lookup={lookup} dismiss={dismiss}/>;
}
