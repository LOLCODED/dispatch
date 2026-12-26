import { Download, MessageSquare, RotateCcw, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { askWhy, cancelUpdate, startUpdate, stopChats } from '@/lib/updates';
import { readyRows, updateLabel, updateTitle } from '@/lib/update-view.mjs';
import { useAction } from '@/lib/use-action';
import { UpdateDevices } from './UpdateDevices';
import './updates.css';

const News = ({ items }) => items?.length ? <ul className="update-news" aria-label="What is new">{items.map(text => <li key={text}><Sparkles aria-hidden="true"/><span>{text}</span></li>)}</ul> : null;

function told({ phase, rows, own }) {
  if (phase === 'ready') return 'Chats finish first. Open terminals close.';
  if (phase === 'waiting') return 'It updates by itself after that. You can close this and keep working.';
  if (phase === 'updating' && own && own.state !== 'done') return rows.length > 1 ? `${own.name} goes last, because this window reopens.` : 'This window reopens by itself.';
  if (phase !== 'failed') return null;
  const failed = rows.find(({ state }) => state === 'failed');
  return failed.wentBack ? 'The new version did not start there, so dispatch put the old version and your data back. Nothing was lost.' : failed.problem;
}

function Actions({ view, perform, busy, onClose }) {
  const act = (operation, then = () => {}) => () => perform(async () => { await operation(view); then(); }), several = view.rows.filter(({ state }) => state === 'waiting').reduce((sum, { chats }) => sum + (chats || 1), 0) > 1;
  if (view.phase === 'ready') return <><Button variant="ghost" onClick={onClose}>Later</Button><Button disabled={busy} onClick={act(startUpdate)}><Download aria-hidden="true"/>{updateLabel(readyRows(view).length)}</Button></>;
  if (view.phase === 'waiting') return <><Button variant="ghost" disabled={busy} onClick={act(cancelUpdate, onClose)}>Cancel update</Button><Button variant="ghost" disabled={busy} onClick={act(stopChats)}>{several ? 'Stop the chats' : 'Stop the chat'}</Button><Button variant="outline" onClick={onClose}>Keep working</Button></>;
  if (view.phase === 'updating') return <Button variant="ghost" onClick={onClose}>Hide</Button>;
  if (view.phase === 'failed') return <><Button variant="outline" onClick={() => { onClose(); askWhy(view); }}><MessageSquare aria-hidden="true"/>Ask an agent why</Button><Button disabled={busy} onClick={act(startUpdate)}><RotateCcw aria-hidden="true"/>Try again</Button></>;
  return <Button onClick={onClose}>Done</Button>;
}

export function UpdateDialog({ view, onClose }) {
  const { busy, error, perform } = useAction(), text = told(view);
  return <Modal title={updateTitle(view)} onClose={onClose} footer={<Actions key={view.phase} view={view} perform={perform} busy={busy} onClose={onClose}/>}>
    <div className="update-dialog">
      {view.phase === 'ready' && <News items={view.newest.news}/>}
      <UpdateDevices rows={view.rows}/>
      {view.phase === 'done' && <News items={view.own?.update.news}/>}
      {text && <p className="muted">{text}</p>}
      <Problem>{error}</Problem>
    </div>
  </Modal>;
}
