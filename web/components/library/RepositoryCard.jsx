import { GitMerge, GitPullRequest, Laptop, Link2Off, MessageSquarePlus, Monitor, RefreshCw, Server, Settings2, Trash2 } from 'lucide-react';
import { IconButton } from '@/components/IconButton';
import { Button } from '@/components/ui/button';
import { ChoiceTile, ChoiceTiles } from '@/components/ui/choice-tile';
import { needOf } from '@/lib/library.mjs';

export const deviceIcon = device => device.home ? Server : device.here ? Monitor : Laptop;

function deviceTile(item, device, { act, onSend }) {
  const held = item.on[device.id], name = device.here ? 'this computer' : device.name, base = { icon: deviceIcon(device), label: device.name, on: Boolean(held), warn: held?.unpushed > 0 || held?.waiting };
  if (held?.unpushed && !device.here) return { ...base, fixed: true, hint: `${device.name} has ${held.unpushed} ${held.unpushed === 1 ? 'change' : 'changes'} to push. Push there.` };
  if (held?.waiting && !device.here) return { ...base, fixed: true, hint: `Its commands wait to be allowed on ${device.name}` };
  if (device.here && held) return { ...base, hint: `On ${name}. Press to take it off`, onPress: () => act('remove', item.id) };
  if (device.here) return { ...base, hint: `Bring it to ${name}`, onPress: () => act('bring', item.id) };
  if (held) return { ...base, fixed: true, hint: `On ${device.name}. Take it off there` };
  if (device.home && item.project) return { ...base, hint: device.online ? `Put it on ${device.name}` : `${device.name} cannot be reached`, fixed: !device.online, onPress: onSend };
  return { ...base, fixed: true, hint: `Open dispatch on ${device.name} to add it there` };
}

function Commands({ need, busy, onDecide }) {
  return <div className="library-ask"><p>Another device added these. They run on this computer during its chats.</p>
    <ul>{need.lines.map(line => <li key={line}><code>{line}</code></li>)}</ul>
    <div><Button size="sm" disabled={busy} onClick={() => onDecide(true)}>Allow here</Button><Button size="sm" variant="ghost" disabled={busy} onClick={() => onDecide(false)}>Not here</Button></div>
  </div>;
}

function Publish({ item, home, host, busy, onCreate }) {
  if (!host?.permitted) return <div className="library-ask"><p>{item.name} has no Git address yet, so {home.name} cannot get it. Add one with <code>git remote add origin</code>.</p></div>;
  return <div className="library-ask"><p>{item.name} has no Git address yet. dispatch can make a private repository for it on {host.name}, then put it on {home.name}.</p>
    <div><Button size="sm" disabled={busy} onClick={onCreate}>Create it and continue</Button></div></div>;
}

function Settings({ item, act }) {
  const set = (key, value) => act('change', item.id, { key, value }), branch = item.branch ?? 'main';
  return <ChoiceTiles label="How it works on every device">
    <ChoiceTile icon={GitMerge} label={`Push to ${branch}`} hint={`Finished work offers to go straight to ${branch}`} on={item.delivery === 'push'} onPress={() => set('whenReady', 'push')}/>
    <ChoiceTile icon={GitPullRequest} label="Pull request" hint="Finished work offers to open a pull request" on={item.delivery !== 'push'} onPress={() => set('whenReady', 'pull-request')}/>
    <ChoiceTile icon={RefreshCw} label="Newest code" hint={item.trackRemote ? 'Every chat starts from the newest pushed code' : 'Chats start from the code on the device'} on={item.trackRemote} onPress={() => set('trackRemote', !item.trackRemote)}/>
  </ChoiceTiles>;
}

// Everything about one repository that is changed often: where it is, and what happens to finished work.
export function RepositoryCard({ item, icon: Icon, data, busy, asking, onAsk, act }) {
  const { home, host, devices } = data, need = needOf(item), nowhere = !Object.keys(item.on).length, settled = !item.address;
  const send = () => item.remote ? act('send', item.id) : onAsk('publish');
  return <>
    <header><Icon size={18} aria-hidden="true"/><strong>{item.name}</strong>
      {item.project && <IconButton size="icon-sm" label={`New chat in ${item.name}`} icon={MessageSquarePlus} href={`/?repository=${item.project}`}/>}
      {item.project && <IconButton size="icon-sm" label="All settings" icon={Settings2} href={`/admin/projects/${item.project}`}/>}
      {nowhere && <IconButton size="icon-sm" label="Remove from the list" icon={Trash2} disabled={busy} onClick={() => act('forget', item.id)}/>}
    </header>
    {home && settled && <ChoiceTiles label="Where it is">{devices.map(device => <ChoiceTile key={device.id} disabled={busy || Boolean(item.job && item.job.state === 'cloning')} {...deviceTile(item, device, { act, onSend: send })}/>)}</ChoiceTiles>}
    {item.git && settled && <Settings item={item} act={act}/>}
    {need?.kind === 'commands' && <Commands need={need} busy={busy} onDecide={allow => act('commands', item.id, { key: need.key, allow })}/>}
    {asking === 'publish' && !item.remote && <Publish item={item} home={home} host={host} busy={busy} onCreate={() => act('send', item.id, { create: true })}/>}
    {need?.kind === 'failed' && <p className="library-problem"><Link2Off size={14} aria-hidden="true"/>{need.problem}</p>}
  </>;
}
