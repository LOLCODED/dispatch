import { useEffect, useState } from 'react';
import { AgentSetup } from '@/components/devices/AgentSetup';
import { useConnectorCatalog } from '@/components/Connections';
import { SetupFrame } from '@/components/setup/SetupFrame';
import { SetupMap } from '@/components/setup/SetupMap';
import { Find, Invites, Look, Names, PickProfile, RunHere, ShareThis, Tickets, Where } from '@/components/setup/steps';
import { refresh, useDevices } from '@/lib/devices';
import { showProfile } from '@/lib/shell.mjs';
import { useAction } from '@/lib/use-action';
import { api, useWorkspace } from '@/lib/workspace';
import '@/components/devices/devices.css';

const titles = {
  where: { title: 'Begin', words: 'Do you already use dispatch', accent: 'elsewhere?', lede: 'On another computer or a server of your own. You can also connect it later.' },
  find: { title: 'Connect', words: 'Which device should this one', accent: 'join?', lede: 'You approve it on the other device. Connecting copies nothing and runs nothing by itself.' },
  profile: { title: 'Choose a profile', words: 'What do you want to work on', accent: 'here?', lede: 'The profile stays where it is kept. This computer shows the same chats, projects and widgets.' },
  names: { title: 'Name things', words: 'What should we call', accent: 'these?', lede: 'A profile is what you work on. A device is where it runs. You can have several of both.' },
  agents: { title: 'Agents', words: 'Which agents should run', accent: 'here?', lede: 'dispatch uses agent CLIs with your own sign-ins. Install one, or turn on one you have.' },
  look: { title: 'Look', words: 'How should a chat', accent: 'look?', lede: 'Pick what fills the page while an agent works. You can change this any time in Settings.' },
  tickets: { title: 'Tickets', words: 'Where do your tickets', accent: 'live?', lede: 'Turn on a connector to pull tickets in. This is optional; nothing is read until a repository turns it on.' },
  share: { title: 'Other devices', words: 'Should your other devices reach', accent: 'this one?', lede: 'Then a laptop or phone can open its profiles, or run chats here.' },
  runs: { title: 'Running chats', words: 'May your computers run chats', accent: 'here?', lede: 'They would use the agents signed in on this server, and keep going when you close your laptop.' },
  invite: { title: 'Connect', words: 'What do you want to', accent: 'connect?', lede: 'This browser is already in. Another device asks to join, and you approve it here.' },
};

const oneName = { title: 'Name this computer', words: 'What should we call', accent: 'this computer?', lede: 'Your other devices see this name, and whose accounts its chats use.' };

function titleOf({ step, ownProfile, asking }) {
  if (step === 'names' && !ownProfile) return oneName;
  if (step === 'find' && asking) return { title: 'Connect', words: asking.unattended ? 'Now enter a code from' : 'Now approve it on', accent: `${asking.device}.`, lede: 'Connecting copies nothing and runs nothing by itself.' };
  return titles[step];
}

const stepsFor = ({ server, joining, again, tickets }) => server ? ['names', 'agents', 'look', 'runs', 'invite']
  : [...(again ? [] : ['where', ...(joining ? ['find', 'profile'] : [])]), 'names', 'agents', 'look', ...(tickets ? ['tickets'] : []), 'share'];

function useNames({ self, current }) {
  const [names, setNames] = useState({ profile: current?.name ?? '', device: self.name ?? '', account: self.account ?? '' });
  const save = async withProfile => {
    if (withProfile && names.profile.trim() !== current?.name) await api('/api/devices/name', { name: names.profile });
    for (const [key, field] of [['name', 'device'], ['account', 'account']]) if (names[field].trim() !== (self[key] ?? '')) await api('/api/settings', { key: `devices.${key}`, value: names[field].trim() });
    refresh();
  };
  return { names, setNames, save };
}

// Connecting to a device moves the setup on by itself, as soon as it is approved.
function useJoined(step, go) {
  const { joining, servers } = useDevices(), [origin, setOrigin] = useState(null), device = joining?.state === 'connected' ? joining.device : null;
  useEffect(() => {
    if (step !== 'find' || !device) return;
    setOrigin(device.origin); go('profile');
    api('/api/devices/joining', { action: 'done' }).then(refresh, () => {});
  }, [step, device?.origin]);
  return servers.find(server => server.origin === origin) ?? null;
}

function Body({ step, setup }) {
  const { go, self, joined, chosen, open, fresh, names, setNames, action, setAgents, sharing, setSharing } = setup;
  const bodies = {
    where: () => <Where onFresh={() => { setup.join(false); go('names'); }} onJoin={() => { setup.join(true); go('find'); }}/>,
    find: () => <Find {...action}/>,
    profile: () => joined && <PickProfile device={joined} busy={action.busy} chosen={chosen} onChoose={open} onFresh={fresh}/>,
    names: () => <Names names={names} setNames={setNames} withProfile={setup.ownProfile} server={self.staysOn}/>,
    agents: () => <AgentSetup place={self.name} onAgents={setAgents}/>, look: () => <Look/>, tickets: () => <Tickets {...action}/>,
    share: () => <ShareThis self={self} open={sharing} setOpen={setSharing} {...action}/>, runs: () => <RunHere self={self} {...action}/>, invite: () => <Invites self={self} {...action}/>,
  };
  return bodies[step]();
}

function useSetup(onFinish) {
  const { state } = useWorkspace(), { self, profiles, joining: joiningNow } = useDevices(), action = useAction(), tickets = useConnectorCatalog().length > 0;
  const [again] = useState(!state.setupNeeded), [joining, join] = useState(false), steps = stepsFor({ server: self.staysOn, joining, again, tickets }), [step, go] = useState(steps[0]);
  const [chosen, choose] = useState(null), [agents, setAgents] = useState([]), [sharing, setSharing] = useState(false), current = profiles.find(profile => profile.current), joined = useJoined(step, go);
  const naming = useNames({ self, current }), ownProfile = !chosen && !current?.keptOn, { perform } = action;
  const open = profile => perform(async () => {
    const { id } = await api('/api/devices/open', { origin: joined.origin, id: profile.id });
    if (current && id !== current.id) { showProfile(id); return; }
    choose(profile); refresh(); go('names');
  });
  const finish = () => perform(async () => { await api('/api/setup/complete', {}); refresh(); onFinish(); });
  const move = by => { action.setError(''); go(steps[steps.indexOf(step) + by]); };
  const next = () => step === steps.at(-1) ? finish() : step === 'names' ? perform(async () => { await naming.save(ownProfile); move(1); }) : move(1);
  return { ...naming, self, steps, step, go, join, chosen, choose, open, fresh: () => go('names'), joined, agents, setAgents, sharing, setSharing, ownProfile, asking: joiningNow?.state === 'waiting' ? joiningNow : null, action, finish, move, next };
}

const waits = new Set(['where', 'find', 'profile']);

// The same setup for a first computer, one that joins others, and a server. Each sees only the questions that concern it.
export function Start({ onFinish }) {
  const setup = useSetup(onFinish), { step, steps, names, self, joined, chosen, action, ownProfile } = setup, { busy, error, perform } = action, index = steps.indexOf(step);
  const named = names.device.trim() && (!ownProfile || names.profile.trim()), aside = <SetupMap profile={chosen?.name ?? names.profile} self={{ ...self, name: names.device.trim() || self.name, account: names.account.trim() }}
    home={chosen && joined} agents={setup.agents} open={self.reach === 'on'} others={joined && !chosen ? [joined] : []}/>;
  return <SetupFrame step={titleOf(setup)} index={index} count={steps.length} ready={step !== 'names' || Boolean(named)} hint="Give each a name to continue." busy={busy} error={error} aside={aside}
    onBack={index > 0 && !(chosen && step === 'names') ? () => setup.move(-1) : undefined} onNext={waits.has(step) ? undefined : setup.next} onSkip={step === 'find' ? undefined : setup.finish}>
    <Body step={step} setup={{ ...setup, action: { busy, perform } }}/>
  </SetupFrame>;
}
