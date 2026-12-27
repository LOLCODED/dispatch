import { useState } from 'react';
import { Check, ChevronRight, Maximize2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Fold } from '@/components/run/WorkLog';
import { Talk, talkFacts, talkIcon } from '@/components/run/ReadLine';
import { IconButton } from '@/components/IconButton';
import { AgentText } from '@/components/AgentText';
import { plainMessage } from '../../src/agent-message.mjs';
import { Textarea } from '@/components/ui/textarea';
import { answerOptions } from '@/lib/question.mjs';
import { submitOnShortcut } from '@/lib/keybinds.mjs';
import { usePreferences } from '@/lib/preferences';

const optionKey = index => String.fromCharCode(65 + index);

function chooseByKey(event, choices, onChange) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.target.closest('textarea, input')) return;
  const index = event.key.toUpperCase().charCodeAt(0) - 65;
  if (event.key.length !== 1 || index < 0 || index > choices.length) return;
  event.preventDefault();
  if (index === choices.length) event.currentTarget.querySelector('textarea')?.focus();
  else onChange(choices[index].label);
}

// A conversation has to be read before it can be the answer, so the first press opens it and only the button in it chooses.
function TalkOption({ option, letter, chosen, open, onOpen, onChoose }) {
  const { preview } = option, Icon = talkIcon(preview);
  return <div className="answer-talk" data-open={open || undefined}>
    <Button type="button" variant="ghost" className="answer-option" aria-expanded={open} aria-pressed={chosen} onClick={onOpen}><kbd aria-hidden="true">{chosen ? <Check size={13}/> : letter}</kbd>
      <span className="answer-text"><span><Icon size={15} aria-hidden="true"/>{option.text}</span><small>{[option.description, talkFacts(preview)].filter(Boolean).join(' · ')}</small></span><ChevronRight size={16} aria-hidden="true"/></Button>
    <Fold open={open}><Talk parts={preview.parts}/><footer><Button type="button" size="sm" variant={chosen ? 'secondary' : 'default'} onClick={onChoose}>{chosen ? 'Chosen' : 'Choose this one'}</Button></footer></Fold>
  </div>;
}

export function ChoiceQuestion({ question, options = [], value, other, onChange, onOtherChange, label = 'Other answer', markdown = false, details, picture = () => null, onEnlarge, children }) {
  const { keybinds } = usePreferences(), [reading, read] = useState(null);
  const choices = answerOptions(options), custom = value === '__other__';
  const send = event => {
    if (event.nativeEvent.isComposing || event.repeat) return;
    const submit = event.currentTarget.form?.querySelector('button[type="submit"]');
    if (submit && !submit.disabled) submitOnShortcut(event, keybinds.send);
  };
  return <fieldset className="choice-question" onKeyDown={event => chooseByKey(event, choices, label => choices.find(option => option.label === label)?.preview ? read(label) : onChange(label))}>
    <legend>{markdown ? <AgentText results={false}>{question}</AgentText> : plainMessage(question)}</legend>
    {details && <details className="question-details"><summary>Assessment details</summary><AgentText>{details}</AgentText></details>}
    {children}
    <div className="answer-options" data-pictures={choices.some(picture) || undefined} role="group" aria-label="Answer choices">
      {choices.map((option, index) => {
        if (option.preview) return <TalkOption key={option.label} option={option} letter={optionKey(index)} chosen={value === option.label} open={reading === option.label} onOpen={() => read(reading === option.label ? null : option.label)} onChoose={() => onChange(option.label)}/>;
        const shown = picture(option);
        const choice = <button key={option.label} type="button" className="answer-option" aria-pressed={value === option.label} onClick={() => onChange(option.label)}>
          {shown}
          <kbd aria-hidden="true">{optionKey(index)}</kbd>
          <span className="answer-text"><span>{option.text}</span>{option.description && <small>{option.description}</small>}</span>
        </button>;
        return shown ? <div key={option.label} className="answer-card">{choice}<IconButton type="button" size="icon-sm" variant="secondary" label={`Look closer at ${option.text}`} icon={Maximize2} onClick={() => onEnlarge(option)}/></div> : choice;
      })}
      <div className={`answer-option answer-custom ${custom ? 'is-selected' : ''}`}>
        {choices.length > 0 && <kbd aria-hidden="true">{optionKey(choices.length)}</kbd>}
        <Textarea aria-label={label} value={other} placeholder={choices.length ? 'Or type your own answer…' : 'Type your answer…'} onFocus={() => onChange('__other__')} onChange={event => { onChange('__other__'); onOtherChange(event.target.value); }} onKeyDown={send} maxLength={4000} rows={1}/>
      </div>
    </div>
  </fieldset>;
}
