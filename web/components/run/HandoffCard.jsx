import { AccountText } from '@/components/devices/AccountText';
import { useState } from 'react';
import { ArrowUpRight, Check, ChevronDown, Copy, CornerDownLeft, Laptop, MessageSquarePlus, Send, SquareTerminal, TriangleAlert, X } from 'lucide-react';
import { AgentText } from '@/components/AgentText';
import { DeviceIcon } from '@/components/devices/DeviceIcon';
import { ModelMenu } from '@/components/ModelMenu';
import { providerIcon, ProviderText } from '@/components/ProviderIcon';
import { Button } from '@/components/ui/button';
import { CommandLine } from '@/components/ui/command-shell';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Problem } from '@/components/ui/notice';
import { Textarea } from '@/components/ui/textarea';
import { lastSeen, useDevices } from '@/lib/devices';
import { isUnderWay, missingThere, pickupCommand, progressText } from '@/lib/handoff.mjs';
import { useAction } from '@/lib/use-action';
import { api, Link, navigate, useWorkspace } from '@/lib/workspace';
import './handoff-card.css';

const cliProviders = ['claude', 'codex'];
const otherPlaces = { chat: { name: 'A new chat', detail: 'On this device', Icon: MessageSquarePlus }, cli: { name: 'A CLI tab', detail: 'Claude Code or Codex, on this device', Icon: SquareTerminal }, elsewhere: { name: 'A device without dispatch', detail: 'One line for its terminal', Icon: Laptop } };

function useHandoff({ id }) {
  const { busy, error, perform } = useAction();
  const act = (action, more) => perform(async () => { const result = await api(`/api/handoffs/${id}`, { action, ...more }); window.dispatchEvent(new Event('dispatch-refresh')); if (result.runId) navigate(`/runs/${result.runId}`); return result; });
  return { busy, error, act };
}

function PlacePicker({ place, server, named, onChoose }) {
  const { usable } = useDevices(), other = otherPlaces[place.where], Icon = other?.Icon, label = server?.name ?? (place.where === 'elsewhere' && named || other.name);
  const option = (where, { name, detail, Icon: Mark }) => <DropdownMenuItem key={where} className="device-option" aria-current={place.where === where || undefined} onSelect={() => onChoose({ where })}><Mark aria-hidden="true"/><span><strong>{name}</strong><small>{detail}</small></span>{place.where === where && <Check aria-hidden="true"/>}</DropdownMenuItem>;
  return <DropdownMenu>
    <DropdownMenuTrigger asChild><Button type="button" variant="outline" size="sm" className="device-picker" aria-label={`Goes to ${label}. Change`}>{Icon ? <Icon aria-hidden="true"/> : <DeviceIcon device={server}/>}<span>{label}</span><ChevronDown aria-hidden="true"/></Button></DropdownMenuTrigger>
    <DropdownMenuContent align="start" className="device-menu"><DropdownMenuLabel>Where this goes</DropdownMenuLabel>
      {usable.map(item => <DropdownMenuItem key={item.origin} className="device-option" aria-current={item.origin === place.origin || undefined} onSelect={() => onChoose({ where: 'device', origin: item.origin })}><DeviceIcon device={item}/><span><strong>{item.name}</strong><small>{item.online ? <AccountText device={item}/> : lastSeen(item.seen)}</small></span>{item.origin === place.origin && <Check aria-hidden="true"/>}</DropdownMenuItem>)}
      {usable.length > 0 && <DropdownMenuSeparator/>}{Object.entries(otherPlaces).map(([where, about]) => option(where, about))}
    </DropdownMenuContent>
  </DropdownMenu>;
}

function Prompt({ value, onChange }) {
  const [editing, edit] = useState(false);
  if (editing) return <Textarea aria-label="Prompt" value={value} maxLength={12000} autoFocus onChange={event => onChange(event.target.value)}/>;
  return <div className="handoff-prompt"><AgentText results={false}>{value}</AgentText><Button type="button" variant="ghost" size="sm" onClick={() => edit(true)}>Edit</Button></div>;
}

function Pickup({ command }) {
  const [copied, setCopied] = useState(false), { error, perform } = useAction();
  return <div className="handoff-pickup"><p>Paste this into a terminal there. To see its work here too, <Link href="/setup/devices">connect that device</Link>.</p>
    <div className="command-well"><CommandLine command={command}/></div>
    <Button type="button" size="sm" onClick={() => perform(async () => { await navigator.clipboard.writeText(command); setCopied(true); })}>{copied ? <Check aria-hidden="true"/> : <Copy aria-hidden="true"/>}{copied ? 'Copied' : 'Copy the line'}</Button><Problem>{error}</Problem></div>;
}

function Missing({ items, onUse }) {
  return items.map(({ kind, text, provider, use, label }) => { const Icon = provider ? providerIcon(provider) : TriangleAlert, Other = use && providerIcon(use.provider); return <p key={kind} className="handoff-missing" role="status"><Icon size={15} aria-hidden="true"/><span>{text}</span>{use && <Button type="button" variant="outline" size="sm" onClick={() => onUse(use)}><Other size={14} aria-hidden="true"/>{label}</Button>}</p>; });
}

export function HandoffCard({ item }) {
  const { state } = useWorkspace(), { usable, self } = useDevices(), { busy, error, act } = useHandoff(item);
  const [place, setPlace] = useState({ where: item.where, origin: item.origin }), [execution, setExecution] = useState(item.execution), [prompt, setPrompt] = useState(item.prompt);
  const server = place.where === 'device' ? usable.find(device => device.origin === place.origin) : null, remote = item.projectId ? self.repositories?.[item.projectId] : null, all = (server ? server.models : state.modelCatalog?.models) ?? [], models = place.where === 'cli' ? all.filter(model => cliProviders.includes(model.provider)) : all;
  const missing = missingThere({ server, execution, remote }), clone = missing.some(({ kind }) => kind === 'repository'), away = place.where === 'elsewhere', lost = place.where === 'device' && !server;
  const wrongCli = place.where === 'cli' && !cliProviders.includes(execution?.provider), blocked = lost || wrongCli || missing.some(({ stops }) => stops) || !prompt.trim();
  const send = () => act('send', { ...place, execution, prompt, clone });
  return <section className="handoff-card" aria-label="Hand this over">
    <header><Send aria-hidden="true"/><strong>{item.title}</strong></header>
    <div className="handoff-target"><PlacePicker place={place} server={server} named={item.device} onChoose={setPlace}/><ModelMenu label="Model" models={models} value={execution} onChange={setExecution} defaultLabel="Its own default"/></div>
    <p className="handoff-reason">{item.reason}</p>
    <Prompt value={prompt} onChange={setPrompt}/>
    {lost && <p className="handoff-missing" role="status"><TriangleAlert size={15} aria-hidden="true"/><span>That device is no longer connected. Choose another place.</span></p>}
    {wrongCli && <p className="handoff-missing" role="status"><SquareTerminal size={15} aria-hidden="true"/><span>A CLI tab runs Claude Code or Codex. Choose one of their models.</span></p>}
    <Missing items={missing} onUse={setExecution}/>
    {away ? <Pickup command={pickupCommand({ prompt, execution, remote })}/> : null}
    <footer>{!away && <Button type="button" size="sm" disabled={busy || blocked} onClick={send}>{clone ? 'Clone it there and send' : 'Send'}</Button>}<span className="grow"/><Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => act('decline')}>No thanks</Button></footer>
    <Problem>{error}</Problem>
  </section>;
}

const marks = { done: Check, failed: X, gone: X, asks: TriangleAlert };
// What was handed over, where it was handed over: one line while it goes on, and its answer once there is one.
export function HandoffLine({ item, current }) {
  const { progress, execution } = item, { busy, error, act } = useHandoff(item), Mark = marks[progress.status] ?? Send;
  return <section className="handoff-line" aria-label={`Handed over: ${item.title}`} data-status={progress.status}>
    <div>{isUnderWay(progress) ? <i className="work-live" aria-hidden="true"/> : <Mark size={16} aria-hidden="true"/>}<span><strong>{item.title}</strong><small>{progress.name}{execution?.provider && <> · <ProviderText provider={execution.provider}/></>} · {progressText(progress)}</small></span>
      {progress.href && <Button asChild variant="outline" size="sm"><Link href={progress.href}><ArrowUpRight aria-hidden="true"/>{progress.status === 'asks' ? 'Answer it' : 'Open'}</Link></Button>}</div>
    {progress.answer && <div className="handoff-answer"><AgentText results={false}>{progress.answer}</AgentText>{current && !item.returned && <Button type="button" size="sm" disabled={busy} onClick={() => act('return')}><CornerDownLeft aria-hidden="true"/>Carry on with this</Button>}</div>}
    <Problem>{error}</Problem>
  </section>;
}
