import { FolderSync, Link2Off, Pencil, Settings2, Trash2 } from 'lucide-react';
import { IconButton } from '@/components/IconButton';
import { Button } from '@/components/ui/button';
import { ChoiceTile, ChoiceTiles } from '@/components/ui/choice-tile';
import { needOf } from '@/lib/library.mjs';
import { deviceIcon } from './RepositoryCard';

function deviceTile(item, device, { home, act, onAsk }) {
  const held = item.on[device.id], base = { icon: deviceIcon(device), label: device.name, on: Boolean(held), warn: held?.broken };
  if (device.here) return held ? { ...base, hint: 'On this computer. Press to take it off', onPress: () => act('remove', item.id) } : { ...base, hint: 'Let it run on this computer', fixed: !item.git, onPress: () => onAsk('bring') };
  if (held) return { ...base, fixed: true, hint: held.broken ? `Does not start on ${device.name}` : `On ${device.name}. Take it off there` };
  if (device.home && item.here && home.manages && item.git) return { ...base, hint: `Put it on ${device.name}`, onPress: () => act('send', item.id) };
  return { ...base, fixed: true, hint: `Open dispatch on ${device.name} to add it there` };
}

function Allow({ item, busy, onAllow, onBack }) {
  return <div className="library-ask"><p>{item.name} will run on this computer with your permissions. Add only a plugin you trust.</p>
    <div><Button size="sm" disabled={busy} onClick={onAllow}>Allow here</Button><Button size="sm" variant="ghost" onClick={onBack}>Not now</Button></div></div>;
}

const accessOf = ({ access }) => access === 'write' ? { icon: Pencil, title: 'Can change things. Off until you turn it on' } : null;
function Does({ actions }) {
  if (!actions.length) return null;
  return <ul className="library-does" aria-label="What it can do">{actions.map(action => { const { icon: Icon, title } = accessOf(action) ?? {}; return <li key={action.label}>{action.label}{Icon && <span title={title}><Icon size={12} role="img" aria-label={title}/></span>}</li>; })}</ul>;
}

// Where a plugin runs, what it can do, and whether dispatch keeps it up to date.
export function PluginCard({ item, icon: Icon, data, busy, asking, onAsk, act }) {
  const { home, devices } = data, need = needOf(item), nowhere = !Object.keys(item.on).length, copying = item.job?.state === 'cloning', problem = need?.kind === 'failed' || need?.kind === 'broken' ? need.problem : null;
  return <>
    <header><Icon size={18} aria-hidden="true"/><strong>{item.name}</strong>
      {item.here && <IconButton size="icon-sm" label="Its switches" icon={Settings2} href="/setup/integrations#connectors"/>}
      {nowhere && <IconButton size="icon-sm" label="Remove from the list" icon={Trash2} disabled={busy} onClick={() => act('forget', item.id)}/>}
    </header>
    {item.description && <p className="library-about">{item.description}</p>}
    {!item.address && <ChoiceTiles label="Where it runs">{devices.map(device => <ChoiceTile key={device.id} disabled={busy || copying} {...deviceTile(item, device, { home, act, onAsk })}/>)}</ChoiceTiles>}
    {item.here && item.git && <ChoiceTiles label="New versions"><ChoiceTile icon={FolderSync} label="Updates from Git" disabled={busy || copying} on={!item.folder} fixed={!item.folder} hint={item.folder ? `Runs from ${item.folder}. Press to get new versions from Git instead` : `Tells you about new versions. This is ${item.version}`} onPress={() => act('update', item.id)}/></ChoiceTiles>}
    {asking === 'bring' && !item.here ? <Allow item={item} busy={busy} onAllow={() => { onAsk(null); act('bring', item.id, { allow: true }); }} onBack={() => onAsk(null)}/> : <Does actions={item.does}/>}
    {problem && <p className="library-problem"><Link2Off size={14} aria-hidden="true"/>{problem}</p>}
  </>;
}
