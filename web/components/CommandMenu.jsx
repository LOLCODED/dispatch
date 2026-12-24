import { useId, useState } from 'react';
import { CalendarClock, Eraser, LayoutGrid, ListPlus } from 'lucide-react';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { matchingCommands } from '@/lib/commands.mjs';
import './command-menu.css';

const icons = { todo: ListPlus, widget: LayoutGrid, workflow: CalendarClock, forget: Eraser };
const steps = { ArrowDown: 1, ArrowUp: -1 };
const plainKey = event => !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey && !event.nativeEvent.isComposing;

export function useCommandMenu(value, names, onPick) {
  const id = useId(), [typing, setTyping] = useState(false), [active, setActive] = useState('');
  const choices = typing ? matchingCommands(value, names) : [], current = choices.find(({ name }) => name === active) ?? choices[0];
  const close = () => { setTyping(false); setActive(''); };
  const pick = name => { close(); onPick(`/${name} `); };
  const onKeyDown = event => {
    if (!current || !plainKey(event)) return false;
    const step = steps[event.key];
    if (step) setActive(choices[(choices.indexOf(current) + step + choices.length) % choices.length].name);
    else if (event.key === 'Escape') close();
    else if (event.key === 'Enter' || event.key === 'Tab') pick(current.name);
    else return false;
    event.preventDefault(); event.stopPropagation();
    return true;
  };
  const field = current ? { 'aria-autocomplete': 'list', 'aria-controls': id, 'aria-activedescendant': `${id}-${current.name}` } : {};
  return { id, choices, current, field, typed: () => { setTyping(true); setActive(''); }, close, pick, point: setActive, onKeyDown };
}

const keepFocus = event => event.preventDefault();

const frameOf = field => ({ current: { getBoundingClientRect: () => (field.current?.form ?? field.current).getBoundingClientRect() } });

export function CommandMenu({ menu, field }) {
  const [frame] = useState(() => frameOf(field));
  return <Popover open={Boolean(menu.current)} onOpenChange={open => { if (!open) menu.close(); }}>
    <PopoverAnchor virtualRef={frame}/>
    <PopoverContent side="top" className="command-menu" role="listbox" id={menu.id} aria-label="Commands" onOpenAutoFocus={keepFocus} onCloseAutoFocus={keepFocus} onMouseDown={keepFocus}>
      {menu.choices.map(({ name, does }) => { const Icon = icons[name]; return <div key={name} id={`${menu.id}-${name}`} role="option" className="command-option" aria-selected={name === menu.current.name}
        onMouseMove={() => menu.point(name)} onClick={() => menu.pick(name)}>
        <Icon size={16} aria-hidden="true"/><b>/{name}</b><span>{does}</span>
      </div>; })}
    </PopoverContent>
  </Popover>;
}
