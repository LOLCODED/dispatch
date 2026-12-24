import { useEffect, useLayoutEffect, useRef } from 'react';
import { Textarea } from '@/components/ui/textarea';
import { CommandMenu, useCommandMenu } from '@/components/CommandMenu';
import { commandToken } from '@/lib/commands.mjs';

const mirrored = ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'tabSize', 'paddingTop', 'paddingLeft', 'paddingBottom', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth'];

function mirror(field, backdrop) {
  const style = getComputedStyle(field);
  for (const property of mirrored) backdrop.style[property] = style[property];
  const scrollbar = field.offsetWidth - field.clientWidth - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth);
  backdrop.style.paddingRight = `${parseFloat(style.paddingRight) + scrollbar}px`;
  backdrop.scrollTop = field.scrollTop;
}

// A textarea cannot colour part of its text, so a mirrored backdrop paints the command while the field's own text turns transparent.
// `commands` names the ones this box can act on: only those are listed after a slash and coloured.
export function CommandTextarea({ ref, value, commands = [], onScroll, onChange, onKeyDown, onBlur, ...props }) {
  const field = useRef(null), backdrop = useRef(null), token = commandToken(value, commands), active = Boolean(token);
  const menu = useCommandMenu(value, commands, text => onChange({ target: { value: text } }));
  const attach = node => { field.current = node; if (typeof ref === 'function') ref(node); else if (ref) ref.current = node; };
  useLayoutEffect(() => { if (token && field.current && backdrop.current) mirror(field.current, backdrop.current); });
  useEffect(() => {
    if (!active || !field.current) return undefined;
    const observer = new ResizeObserver(() => { if (field.current && backdrop.current) mirror(field.current, backdrop.current); });
    observer.observe(field.current);
    return () => observer.disconnect();
  }, [active]);
  return <div className="command-field" data-command={token ? '' : undefined}>
    {token && <div ref={backdrop} className="command-backdrop" aria-hidden="true">{token.lead}<span className="command-name">{token.name}</span>{token.rest}{'\n'}</div>}
    <Textarea ref={attach} value={value} onScroll={event => { if (backdrop.current) backdrop.current.scrollTop = event.currentTarget.scrollTop; onScroll?.(event); }}
      onChange={event => { menu.typed(); onChange?.(event); }} onKeyDown={event => { if (!menu.onKeyDown(event)) onKeyDown?.(event); }} onBlur={event => { menu.close(); onBlur?.(event); }} {...menu.field} {...props}/>
    <CommandMenu menu={menu} field={field}/>
  </div>;
}
