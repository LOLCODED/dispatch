import { SearchSelect } from '@/components/SearchSelect';
import { useId, useMemo } from 'react';
import { Sparkles } from 'lucide-react';
import { EffortPicker } from '@/components/EffortPicker';
import { providerIcon } from '@/components/ProviderIcon';
import { navigate } from '@/lib/workspace';
import { modelKey, providerName } from '@/lib/providers.mjs';
import { modelFor } from '@/lib/effort.mjs';

const addProviderValue = '__add_provider__';

export function modelOptions(models, key, defaultLabel, unavailable, addProvider) {
  const groups = new Map();
  for (const model of models) {
    if (!groups.has(model.provider)) groups.set(model.provider, []);
    groups.get(model.provider).push(model);
  }
  const options = defaultLabel == null ? [] : [{ value: '', label: defaultLabel }];
  if (unavailable) options.push({ value: key, label: unavailable + ' · unavailable', disabled: true });
  // Keep catalog order within each provider, promoting the current choice and provider default.
  const rank = model => modelKey(model) === key ? 0 : model.isDefault ? 1 : 2;
  for (const [provider, group] of groups) {
    const name = providerName(provider);
    for (const model of group.sort((a, b) => rank(a) - rank(b))) {
      options.push({ value: modelKey(model), label: model.displayName || model.model, group: name, icon: providerIcon(provider), hint: model.isDefault ? 'Default' : undefined });
    }
  }
  if (addProvider) options.push({ value: addProviderValue, label: '+ Add new provider' });
  return options;
}

export const pickedModel = (models, key) => {
  const model = models.find(item => modelKey(item) === key);
  return model ? { provider: model.provider, model: model.model, effort: model.defaultReasoningEffort ?? null } : null;
};

export function ModelPicker({ value, onChange, models, label = 'Model', title, defaultLabel = 'Auto', disabled = false, addProvider = false }) {
  const id = useId(), key = modelKey(value), selected = models.find(model => modelKey(model) === key);
  const unavailable = !selected && value?.model;
  const options = useMemo(() => modelOptions(models, key, defaultLabel, unavailable, addProvider), [models, key, defaultLabel, unavailable, addProvider]);
  const chooseModel = event => {
    if (event.target.value === addProviderValue) { navigate('/setup/integrations#providers'); return; }
    onChange(pickedModel(models, event.target.value));
  };
  return <div className="model-picker">
    <label className="sr-only" htmlFor={id}>{label}</label>
    <SearchSelect id={id} title={title} icon={value?.provider ? providerIcon(value.provider) : Sparkles} disabled={disabled} value={key} onChange={chooseModel} searchLabel="Search models"
      options={options} groupLimit={3} filterLabel="Model providers"/>
    {value && <EffortPicker label={label} model={modelFor(models, value)} value={value.effort} disabled={disabled} onChange={effort => onChange({ ...value, effort })}/>}
  </div>;
}
