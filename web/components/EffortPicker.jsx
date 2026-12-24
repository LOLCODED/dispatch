import { Slider } from 'radix-ui';
import { Zap } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { effortChoices } from '@/lib/effort.mjs';
import './effort-picker.css';

// One slider drawn as rising bars, so it works with a drag, a click and the arrow keys.
function EffortBars({ label, stops, value, boosted, disabled, onChange }) {
  const index = Math.max(0, stops.findIndex(stop => stop.value === value)), bars = stops.filter(stop => stop.value !== null), lit = boosted ? bars.length : bars.indexOf(stops[index]) + 1;
  const text = boosted ?? stops[index].label;
  return <Slider.Root className="effort-bars" min={0} max={Math.max(1, stops.length - 1)} step={1} value={[boosted ? stops.length - 1 : index]} disabled={disabled || stops.length < 2}
    onValueChange={([next]) => onChange(stops[next].value)} onValueCommit={([next]) => { if (boosted) onChange(stops[next].value); }}>
    <Slider.Track className="effort-track">{bars.map((bar, position) => <span key={bar.value} title={bar.label} data-lit={position < lit || undefined} style={{ height: `${30 + 70 * (position + 1) / bars.length}%` }}/>)}</Slider.Track>
    <Slider.Thumb className="effort-thumb" aria-label={`${label} reasoning`} aria-valuetext={text} data-value={value ?? ''}/>
  </Slider.Root>;
}

export function EffortPicker({ label, model, value = null, disabled, onChange }) {
  const { stops, boost } = effortChoices(model, value), boosted = Boolean(boost) && boost.value === value;
  if (!model || stops.length < 2 && stops[0]?.value == null && !boost) return null;
  return <div className="effort-picker">
    <p><span>Effort</span><span className="effort-value" data-boost={boosted || undefined} aria-hidden="true">{boosted ? boost.label : stops.find(stop => stop.value === value)?.label ?? stops[0].label}</span></p>
    <div><EffortBars label={label} stops={stops} value={value} boosted={boosted ? boost.label : null} disabled={disabled} onChange={onChange}/>
      {boost && <Button type="button" variant={boosted ? 'default' : 'outline'} size="sm" aria-pressed={boosted} title={boost.note} disabled={disabled} onClick={() => onChange(boosted ? model.defaultReasoningEffort ?? null : boost.value)}><Zap aria-hidden="true"/>{boost.label}</Button>}</div>
  </div>;
}
