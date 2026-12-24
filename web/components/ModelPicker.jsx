import { SearchSelect } from '@/components/SearchSelect';
import { useId, useMemo } from 'react';
import { Slider } from 'radix-ui';
import { Brain, Sparkles } from 'lucide-react';
import { providerIcon } from '@/components/ProviderIcon';
import { navigate } from '@/lib/workspace';
import { modelKey, providerName } from '@/lib/providers.mjs';

const addProviderValue = '__add_provider__';

function effortStops(selected, effort) {
  const supported = (selected.supportedReasoningEfforts ?? []).map(option => option.reasoningEffort);
  const stale = effort && !supported.includes(effort) ? [effort] : [];
  return [...(selected.defaultReasoningEffort ? [] : [null]), ...stale, ...supported].map(value => ({ value, label: value == null ? 'CLI default' : stale.includes(value) ? `${value} · unavailable` : value }));
}

function EffortSlider({ label, selected, value, disabled, onChange }) {
  const stops = effortStops(selected, value.effort ?? null);
  const index = Math.max(0, stops.findIndex(stop => stop.value === (value.effort ?? null)));
  if (stops.length < 2 && stops[0]?.value == null) return null;
  return <div className="effort-slider"><Brain size={14} aria-hidden="true" className="select-icon"/>
    <Slider.Root className="slider" min={0} max={Math.max(1, stops.length - 1)} step={1} value={[index]} disabled={disabled || stops.length < 2} onValueChange={([next]) => onChange({ ...value, effort: stops[next].value })}>
      <Slider.Track className="slider-track"><Slider.Range className="slider-range"/></Slider.Track>
      <Slider.Thumb className="slider-thumb" aria-label={`${label} reasoning`} aria-valuetext={stops[index].label} data-value={value.effort ?? ''}/>
    </Slider.Root>
    <span className="effort-value" aria-hidden="true">{stops[index].label}</span>
  </div>;
}

function modelOptions(models, key, defaultLabel, unavailable, addProvider) {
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
      options.push({ value: modelKey(model), label: model.displayName || model.model, group: name, hint: model.isDefault ? 'Default' : undefined });
    }
  }
  if (addProvider) options.push({ value: addProviderValue, label: '+ Add new provider' });
  return options;
}

export function ModelPicker({ value, onChange, models, label = 'Model', title, defaultLabel = 'Auto', disabled = false, addProvider = false }) {
  const id = useId(), key = modelKey(value), selected = models.find(model => modelKey(model) === key);
  const unavailable = !selected && value?.model;
  const options = useMemo(() => modelOptions(models, key, defaultLabel, unavailable, addProvider), [models, key, defaultLabel, unavailable, addProvider]);
  const chooseModel = event => {
    if (event.target.value === addProviderValue) { navigate('/setup/integrations#providers'); return; }
    const model = models.find(model => modelKey(model) === event.target.value);
    onChange(model ? { provider: model.provider, model: model.model, effort: model.defaultReasoningEffort ?? null } : null);
  };
  return <div className="model-picker">
    <label className="sr-only" htmlFor={id}>{label}</label>
    <SearchSelect id={id} title={title} icon={value?.provider ? providerIcon(value.provider) : Sparkles} disabled={disabled} value={key} onChange={chooseModel} searchLabel="Search models"
      options={options} groupLimit={3} filterLabel="Model providers"/>
    {selected && <EffortSlider label={label} selected={selected} value={value} disabled={disabled} onChange={onChange}/>}
  </div>;
}
