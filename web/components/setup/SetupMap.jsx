import { AnimatePresence, motion } from 'motion/react';
import { Bot, Check, CircleUserRound, Link2 } from 'lucide-react';
import { providerIcons } from '@/components/Connections';
import { DeviceIcon } from '@/components/devices/DeviceIcon';
import { settle } from '@/lib/motion';

const pop = { initial: { opacity: 0, scale: 0.92 }, animate: { opacity: 1, scale: 1 }, exit: { opacity: 0, scale: 0.92 }, transition: settle };
const ready = agent => ['ready', 'native'].includes(agent.state);

function DeviceNode({ device, note, agents, here }) {
  return <motion.div layout className="setup-node" data-device {...pop}>
    <DeviceIcon device={device}/><span><strong>{device.name}</strong><small>{note}</small></span>
    {agents?.length > 0 && <ul aria-label={`Agents on ${device.name}`}>{agents.map(agent => { const Icon = providerIcons[agent.id] ?? Bot; return <motion.li key={agent.id} data-ready={ready(agent) || undefined} title={agent.name} {...pop}><Icon aria-hidden="true"/><span className="sr-only">{agent.name}{ready(agent) ? ', ready' : ''}</span></motion.li>; })}</ul>}
    {here && <small className="setup-here">You are here</small>}
  </motion.div>;
}

// What the answers so far add up to: a profile, the device it is kept on, and the devices that can use it.
export function SetupMap({ profile, self, home, agents = [], open, others = [] }) {
  const installed = agents.filter(agent => agent.state !== 'missing'), keeper = home ?? self;
  return <aside className="setup-map" aria-label="Your setup so far">
    <motion.div layout className="setup-node" data-profile><CircleUserRound aria-hidden="true"/><span><strong>{profile || 'New profile'}</strong><small>Profile · what you work on</small></span></motion.div>
    <motion.p layout className="setup-link">kept on</motion.p>
    <AnimatePresence mode="popLayout" initial={false}>
      <DeviceNode key={keeper.name} device={keeper} note={home ? 'Device · keeps it for all of them' : `Device · ${self.account ? `${self.account} accounts` : 'where chats run'}`} agents={home ? home.providers?.filter(item => item.ready).map(item => ({ ...item, state: 'ready' })) : installed} here={!home}/>
      {home && <motion.p layout key="opens" className="setup-link" {...pop}>opened on</motion.p>}
      {home && <DeviceNode key="self" device={self} note={`Device · ${self.account ? `${self.account} accounts` : 'can run chats too'}`} agents={installed} here/>}
      {open && <motion.p layout key="open" className="setup-note" {...pop}><Link2 aria-hidden="true"/>Your other devices can ask to use it</motion.p>}
      {others.map(device => <motion.p layout key={device.id ?? device.name} className="setup-note" {...pop}><Check aria-hidden="true"/>{device.name} is connected</motion.p>)}
    </AnimatePresence>
  </aside>;
}
