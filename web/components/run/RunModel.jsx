import { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Popover } from 'radix-ui';
import { Cpu, ChevronDown } from 'lucide-react';
import { providerIcon } from '@/components/ProviderIcon';
import { ModelPicker } from '@/components/ModelPicker';
import { api, useWorkspace } from '@/lib/workspace';
import { canSwitchModel, runModel } from '@/lib/execution';
import { modelKey } from '@/lib/providers.mjs';

const applyDelay = 400;

// Dragging the effort slider changes the choice on every stop, so only the settled choice is sent.
function useModelSwitch(run, onUpdate, onError, flushRef) {
  const current = run.nextExecution ?? runModel(run), [choice, setChoice] = useState(null), timer = useRef(null);
  const staged = useRef(null), saving = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!staged.current && !saving.current) setChoice(null);
  }, [run.id, modelKey(current), current.effort]);
  function flush() {
    clearTimeout(timer.current);
    const next = staged.current;
    if (!next) return saving.current;
    staged.current = null;
    const request = Promise.resolve(saving.current).catch(() => {}).then(() => api(`/api/runs/${run.id}/model`, next));
    saving.current = request;
    request.then(updated => {
      if (saving.current === request && !staged.current) onUpdate(updated);
    }, failure => {
      if (saving.current === request && !staged.current) { setChoice(null); onError(failure.message); }
    }).finally(() => { if (saving.current === request) saving.current = null; });
    return request;
  }
  useImperativeHandle(flushRef, () => flush);
  const choose = next => {
    if (!next?.model) return;
    setChoice(next); onError('');
    staged.current = next;
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, applyDelay);
  };
  return { value: choice ?? current, choose };
}

export function RunModel({ run, disabled, onUpdate, onError, flushRef }) {
  const { state } = useWorkspace(), { value, choose } = useModelSwitch(run, onUpdate, onError, flushRef);
  const picker = <ModelPicker label="Next turn model" defaultLabel={value.model ? null : 'CLI default'} value={value.model ? value : null} models={state.modelCatalog?.models ?? []} disabled={disabled || !canSwitchModel(run)} onChange={choose}/>;
  if (!state.desktop) return picker;
  const selected = state.modelCatalog?.models?.find(m => modelKey(m) === modelKey(value));
  const Icon = value.provider ? providerIcon(value.provider) : Cpu, label = selected?.displayName || value.model || 'CLI default';
  const fresh = value.provider !== runModel(run).provider || state.providerContracts?.[value.provider]?.modelSwitch === false;
  const description = [value.provider, value.model || 'CLI default', value.effort].filter(Boolean).join(' · ');
  return <Popover.Root>
    <Popover.Trigger type="button" className="turn-model" aria-label={'Next turn model · ' + description} title={description}
      disabled={disabled || !canSwitchModel(run)}>
      <Icon size={16} aria-hidden="true"/><span>{label}</span><ChevronDown size={13}/>
    </Popover.Trigger>
    <Popover.Portal><Popover.Content className="turn-options" side="top" align="start" collisionPadding={10}
      sideOffset={10} aria-label="Next turn settings">{picker}
        {run.kind === 'answer' && <small className="muted">{fresh ?
          'A new session will receive recent conversation excerpts with your next message.' :
          'Applies to your next message. Changing providers starts a new session with recent excerpts.'}</small>}
      </Popover.Content></Popover.Portal>
  </Popover.Root>;
}
