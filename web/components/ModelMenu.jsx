import { useMemo } from 'react';
import { ChevronDown, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { EffortPicker } from '@/components/EffortPicker';
import { modelOptions, pickedModel } from '@/components/ModelPicker';
import { providerIcon } from '@/components/ProviderIcon';
import { SearchList } from '@/components/SearchSelect';
import { effortName, modelFor } from '@/lib/effort.mjs';
import { modelKey } from '@/lib/providers.mjs';
import './composer-choices.css';

// Model and effort of the next message in one menu. `fallback` is what runs when nothing is chosen here, so its effort can be changed too.
export function ModelMenu({ value, fallback = null, models, onChange, label, name = label, title, defaultLabel, disabled, children }) {
  const shown = value ?? fallback, key = modelKey(value), known = modelFor(models, shown), listed = models.some(model => modelKey(model) === key);
  const Icon = shown?.provider ? providerIcon(shown.provider) : Sparkles, text = known?.model ? known.displayName || known.model : shown?.model || 'Default model';
  const options = useMemo(() => modelOptions(models, key, defaultLabel, value?.model && !listed ? value.model : null), [models, key, defaultLabel, listed]);
  return <Popover>
    <PopoverTrigger asChild><Button type="button" variant="ghost" size="sm" className="composer-choice" aria-label={name} title={title} data-value={key} disabled={disabled}>
      <Icon size={16} aria-hidden="true"/><span>{text}</span>{shown?.effort && <small>{effortName(shown.effort)}</small>}<ChevronDown aria-hidden="true"/>
    </Button></PopoverTrigger>
    <PopoverContent className="search-select model-menu" data-grouped="" aria-label={`${label} choices`}>
      <SearchList options={options} groupLimit={3} filterLabel="Model providers" searchLabel="Search models" value={key} onChoose={option => onChange(pickedModel(models, option.value))}/>
      <EffortPicker label={label} model={known} value={shown?.effort ?? null} disabled={disabled} onChange={effort => onChange({ provider: shown.provider, model: shown.model ?? null, effort })}/>
      {children && <footer>{children}</footer>}
    </PopoverContent>
  </Popover>;
}
