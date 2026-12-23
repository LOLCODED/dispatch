import { useId } from 'react';
import './option-list.css';

export function OptionList({ label, options, value, disabled, onChange }) {
  const name = useId();
  return <div className="option-list" role="radiogroup" aria-label={label}>
    {options.map(({ id, label: title, aside, note, disabled: off }) => <label key={id} className="option-row" data-off={off || undefined}>
      <input type="radio" name={name} value={id} checked={value === id} disabled={disabled || off} onChange={() => onChange(id)}/>
      <span className="option-text"><span>{title}</span>{note && <small>{note}</small>}</span>
      {aside && <span className="option-aside">{aside}</span>}
    </label>)}
  </div>;
}
