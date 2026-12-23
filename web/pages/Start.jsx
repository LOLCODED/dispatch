import { useState } from 'react';
import { motion } from 'motion/react';
import { ChevronRight, Laptop, Link2 } from 'lucide-react';
import { ConnectDevice } from '@/components/devices/ConnectDevice';
import { AgentSetup } from '@/components/devices/AgentSetup';
import { Button } from '@/components/ui/button';
import { Problem } from '@/components/ui/notice';
import { refresh, useDevices } from '@/lib/devices';
import { ease } from '@/lib/motion';
import { useAction } from '@/lib/use-action';
import { api, navigate } from '@/lib/workspace';
import '@/components/devices/devices.css';

function Choice({ icon: Icon, title, children, onClick }) {
  return <Button variant="outline" className="start-choice" onClick={onClick}><Icon aria-hidden="true"/><span><strong>{title}</strong><small>{children}</small></span><ChevronRight aria-hidden="true"/></Button>;
}

// The first thing a new install shows. Both answers end in the same app, and either can be changed later.
export function Start({ onFinish }) {
  const { self } = useDevices(), [step, go] = useState('choose'), { busy, error, perform } = useAction();
  const leave = () => { onFinish(); refresh(); navigate('/', { replace: true }); };
  const finish = () => perform(async () => { await api('/api/setup/complete', {}); leave(); });
  return <main className="start-page"><motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25, ease }}>
    {step === 'agents' ? <><h1>Agents on this computer</h1><p className="lead">Install one or sign in to one you have. You can also skip this and use another device’s agents.</p>
      <AgentSetup place={self.name}/><footer><Button variant="ghost" onClick={() => go('choose')}>Back</Button><Button disabled={busy} onClick={finish}>Start using dispatch</Button></footer></>
      : <><h1>Do you already use dispatch on another device?</h1><p className="lead">You can do the other one later.</p>
        <Choice icon={Laptop} title="No, start here" onClick={() => go('agents')}>Makes a new profile on this computer.</Choice>
        <Choice icon={Link2} title="Yes, connect to it" onClick={() => go('connect')}>Opens your profiles from it, and can run chats on it.</Choice></>}
    <Problem>{error}</Problem>
    {step === 'connect' && <ConnectDevice onClose={() => go('choose')} onOpened={leave} onConnected={finish}/>}
  </motion.div></main>;
}
