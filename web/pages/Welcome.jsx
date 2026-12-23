import { useState } from 'react';
import { LayoutPicker } from '@/components/LayoutDemo';
import { MotionChoice, ThemeChoice } from '@/components/AppearanceChoices';
import { ConnectorList, ProviderList, agentProviders, useConnections } from '@/components/Connections';
import { SetupFrame } from '@/components/setup/SetupFrame';
import { useAction } from '@/lib/use-action';
import { usePreferences } from '@/lib/preferences';
import { api, useWorkspace } from '@/lib/workspace';

const steps = [
  { title: 'Connect an agent', words: 'Which agents should dispatch', accent: 'use?', lede: 'dispatch hands each task to an agent CLI you already use. Turn on the ones you want; dispatch checks nothing until you do.' },
  { title: 'Choose how runs look', words: 'How should a run', accent: 'look?', lede: 'Pick what fills the run page while an agent works. You can change this any time in Settings.' },
  { title: 'Connect your tracker', words: 'Where do your tickets', accent: 'live?', lede: 'Turn on a connector to pull tickets from your tracker. This is optional; nothing is read until a repository turns it on.' },
];

function useAgentReady(connections) {
  const { state } = useWorkspace();
  return agentProviders.some(provider => state.providerSettings?.[provider.id] === true && connections?.[provider.id]?.available === true);
}

function StepBody({ step, connections, busy, onProvider, onConnector }) {
  const { layout, setLayout } = usePreferences();
  if (step === 0) return <>
    <ProviderList connections={connections} busy={busy} onToggle={onProvider}/>
    <p className="muted">Local models and more provider options are in Settings.</p>
  </>;
  if (step === 1) return <>
    <LayoutPicker value={layout} onChange={setLayout}/>
    <div className="welcome-prefs"><span>Theme <ThemeChoice/></span><span>Motion <MotionChoice/></span></div>
  </>;
  return <ConnectorList connections={connections} busy={busy} onToggle={onConnector}/>;
}

export function Welcome({ onFinish }) {
  const { busy, error, perform } = useAction(), { connections, toggle, toggleConnector } = useConnections(perform);
  const [step, setStep] = useState(0), agentReady = useAgentReady(connections), last = step === steps.length - 1;
  const finish = () => perform(async () => { await api('/api/setup/complete', {}); window.dispatchEvent(new Event('dispatch-refresh')); onFinish(); });
  return <SetupFrame step={steps[step]} index={step} count={steps.length} ready={step !== 0 || agentReady} hint="Connect at least one agent to continue." busy={busy} error={error}
    onBack={step > 0 ? () => setStep(step - 1) : undefined} onNext={last ? finish : () => setStep(step + 1)} onSkip={finish}>
    <StepBody step={step} connections={connections} busy={busy} onProvider={toggle} onConnector={toggleConnector}/>
  </SetupFrame>;
}
