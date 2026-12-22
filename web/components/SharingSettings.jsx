import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SwitchRow } from '@/components/Switch';
import { useAction } from '@/lib/use-action';
import { api, useWorkspace } from '@/lib/workspace';

const refresh = () => window.dispatchEvent(new Event('dispatch-refresh'));

function ConnectForm() {
  const { busy, error, perform } = useAction();
  const submit = event => {
    event.preventDefault();
    const { origin, name, code } = Object.fromEntries(new FormData(event.currentTarget));
    perform(async () => { await api('/api/shared/connect', { origin: origin.trim(), name, code }); refresh(); });
  };
  return <form className="sharing-form" onSubmit={submit}>
    <p className="muted">This profile is local. Nothing leaves this device. Connect it to your own dispatch server to continue its chats on your other devices.</p>
    <label>Server address<Input name="origin" type="url" required placeholder="https://your-private-host" autoComplete="off" spellCheck={false}/></label>
    <label>Name of this device<Input name="name" required maxLength={60} placeholder="Work laptop" autoComplete="off"/></label>
    <label>Pairing code<Input name="code" type="password" required maxLength={64} autoComplete="one-time-code" spellCheck={false}/></label>
    <p className="muted">All chats in this profile are copied, including earlier ones: requests, answers, file names, branches and pull request links. Terminals, tool output, files and logins stay here. On the server, run <code>npm run host -- pair</code> for a code.</p>
    <Button disabled={busy}>{busy ? 'Connecting…' : 'Share this profile'}</Button>
    {error && <p className="error" role="alert">{error}</p>}
  </form>;
}

const stateText = ({ state, problem, waiting, syncedAt }) => {
  if (state === 'problem') return problem.revoked ? 'The server removed this device. Stop sharing, then connect with a new code.' : `${problem.message} Trying again.`;
  if (waiting) return `Sending ${waiting} ${waiting === 1 ? 'change' : 'changes'}…`;
  return syncedAt ? 'Up to date' : 'Connecting…';
};

function Connected({ shared }) {
  const { busy, error, perform } = useAction(), [erase, setErase] = useState(false);
  const stop = () => perform(async () => { await api('/api/shared/disconnect', { erase }); refresh(); });
  return <>
    <div className="setting-row"><span>Server</span><span className="setting-value">{new URL(shared.origin).host}</span></div>
    <div className="setting-row"><span>This device</span><span className="setting-value">{shared.name}</span></div>
    <div className="setting-row"><span>Status</span><span className={shared.state === 'problem' ? 'setting-value error' : 'setting-value'} role="status">{stateText(shared)}</span></div>
    <ul className="row-list"><li><SwitchRow label="Also delete from the server" description="Removes what this device sent. Copies your other devices already have stay there." checked={erase} disabled={busy} onChange={setErase}/></li></ul>
    <Button variant="outline" disabled={busy} onClick={stop}>Stop sharing</Button>
    <p className="muted">Chats that ran here stay here. Chats from other devices leave this one.</p>
    {error && <p className="error" role="alert">{error}</p>}
  </>;
}

export function SharingSettings() {
  const { state } = useWorkspace(), { shared } = state;
  return <section className="panel" id="sharing"><h2>Sharing</h2>
    {!shared ? <p className="muted" role="status">Loading…</p> : shared.state === 'server' ? <p className="muted">This is the server. Devices you connect keep their chats level through it.</p>
      : shared.state === 'local' ? <ConnectForm/> : <Connected shared={shared}/>}
  </section>;
}
