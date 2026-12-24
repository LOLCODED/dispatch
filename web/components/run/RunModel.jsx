import { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { ModelMenu } from '@/components/ModelMenu';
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
    if (!next?.provider) return;
    setChoice(next); onError('');
    staged.current = next;
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, applyDelay);
  };
  return { value: choice ?? current, choose };
}

export function RunModel({ run, disabled, onUpdate, onError, flushRef }) {
  const { state } = useWorkspace(), { value, choose } = useModelSwitch(run, onUpdate, onError, flushRef);
  const models = state.modelCatalog?.models ?? [], locked = disabled || !canSwitchModel(run), label = 'Next turn model';
  if (!state.desktop) return <ModelPicker label={label} defaultLabel={value.model ? null : 'CLI default'} value={value.model ? value : null} models={models} disabled={locked} onChange={choose}/>;
  const fresh = value.provider !== runModel(run).provider || state.providerContracts?.[value.provider]?.modelSwitch === false;
  const description = [value.provider, value.model || 'CLI default', value.effort].filter(Boolean).join(' · ');
  return <ModelMenu label={label} name={`${label} · ${description}`} title={description} value={value.model ? value : null} fallback={value} defaultLabel={value.model ? null : 'CLI default'} models={models} disabled={locked} onChange={choose}>
    {run.kind === 'answer' && fresh && 'This starts a new session, which gets the recent conversation.'}
  </ModelMenu>;
}
