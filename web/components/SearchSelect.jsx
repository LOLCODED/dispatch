import { useEffect, useId, useRef, useState } from 'react';
import { Popover } from 'radix-ui';
import { Check, ChevronDown } from 'lucide-react';
import { Pager, SearchInput, usePage } from '@/components/ListControls';
import { keepMovedFocus, optionsFrom, triggerLabel, useCollapsed } from '@/components/Select';

export function matchesQuery(option, query) {
  const text = `${option.group ?? ''} ${option.label} ${option.value}`.toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every(term => text.includes(term));
}

export function sectionsOf(options, query, collapsed) {
  const searching = Boolean(query.trim()), sections = [];
  for (const option of searching ? options.filter(option => matchesQuery(option, query)) : options) {
    const last = sections.at(-1);
    if (last && last.group === option.group) last.options.push(option);
    else sections.push({ group: option.group, options: [option] });
  }
  return sections.map(section => ({ ...section, closed: !searching && section.group != null && collapsed.includes(section.group) }));
}

function revealHighlighted(list) {
  const item = list?.querySelector('[data-highlighted]');
  if (!item) return;
  const top = item.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop, bottom = top + item.offsetHeight;
  if (top < list.scrollTop) list.scrollTop = top;
  else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
}

const selection = (value, multiple) => multiple ? option => value.includes(option.value) : option => option.value === String(value ?? '');
const shortList = (options, limit, selected) => options.filter((option, index) => index < limit || selected(option));

function SearchOptions({ id, sections, options, current, selected, multiple, hidden, searching, onToggle, onActive, onChoose, onFilter }) {
  const listRef = useRef(null), [scrolled, setScrolled] = useState(false);
  useEffect(() => revealHighlighted(listRef.current), [current]);
  useEffect(() => setScrolled(listRef.current?.scrollTop > 0));
  return <div id={id} ref={listRef} role="listbox" aria-multiselectable={multiple || undefined} className="select-viewport search-select-list" data-scrolled={scrolled || undefined} onScroll={event => setScrolled(event.currentTarget.scrollTop > 0)}>
    {sections.map(section => <div key={section.group ?? section.options[0].value} role="group" aria-label={section.group ?? undefined}>
      {section.group && onFilter && <div className="select-group-heading"><GroupName icon={section.options[0].icon}>{section.group}</GroupName>
        {section.total && <button type="button" aria-label={`Show all ${section.group}`} onClick={() => onFilter(section.group)}>Show all {section.total}</button>}
      </div>}
      {section.group && !onFilter && <button type="button" className="select-group" aria-expanded={!section.closed} disabled={searching} onMouseDown={event => event.preventDefault()} onClick={() => onToggle(section.group)}><ChevronDown size={12} aria-hidden="true"/>{section.group}<span className="count">{section.options.length}</span></button>}
      {!section.closed && section.options.map(option => <div key={option.value} id={`${id}-${options.indexOf(option)}`} role="option" aria-selected={selected(option)} aria-disabled={option.disabled || undefined} data-value={option.value} data-state={selected(option) ? 'checked' : 'unchecked'} data-highlighted={option === current ? '' : undefined} className="select-option" onPointerMove={() => !option.disabled && onActive(option.value)} onClick={() => !option.disabled && onChoose(option)}>
        <span>{option.label}</span>{option.hint && <small>{option.hint}</small>}{selected(option) && <Check size={13}/>}
      </div>)}
    </div>)}
    {!sections.length && <p className="search-select-empty">No matches</p>}
    {hidden > 0 && <p className="search-select-empty">{hidden} more · search to find them</p>}
  </div>;
}

const GroupName = ({ icon: Icon, children }) => <span className="select-group-name">{Icon && <Icon size={14} aria-hidden="true"/>}{children}</span>;

function GroupFilters({ options, groups, label, group, onFilter }) {
  return <div className="select-filters" role="group" aria-label={label}>
    {[null, ...groups].map(name => <button type="button" key={name ?? ''} aria-pressed={name === group} onClick={() => onFilter(name)}><GroupName icon={name && options.find(option => option.group === name).icon}>{name ?? 'All'}</GroupName></button>)}
  </div>;
}

function triggerText(options, selected, multiple, placeholder) {
  if (!multiple) return triggerLabel(options.find(selected));
  return options.filter(selected).map(option => option.label).join(', ') || placeholder;
}

// The list on its own, for a menu that holds more than one choice.
// With groupLimit, the overview shows a few choices per group. Filters and search page through the full catalog.
export function SearchList({ options, groupLimit, filterLabel, value, onChoose, searchLabel = 'Search', multiple = false, limit = Infinity }) {
  const listId = useId(), [collapsed, toggle] = useCollapsed(), selected = selection(value, multiple);
  const [query, setQuery] = useState(''), [active, setActive] = useState(multiple ? null : String(value ?? ''));
  const [group, setGroup] = useState(null), content = useRef(null);
  const searching = Boolean(query.trim()), browsing = groupLimit && (searching || group !== null);
  const groups = groupLimit ? [...new Set(options.map(item => item.group).filter(Boolean))] : [];
  const matches = browsing ? options.filter(item => (!group || item.group === group) && matchesQuery(item, query)) : [];
  const paged = usePage(matches, 8, JSON.stringify([group, query]));
  const listed = browsing ? paged.items : (searching || options.length <= limit) ? options : shortList(options, limit, selected);
  const sections = sectionsOf(listed, browsing ? '' : query, groupLimit ? [] : collapsed);
  if (groupLimit && !browsing) for (const section of sections) {
    if (!section.group || section.options.length <= groupLimit) continue;
    section.total = section.options.length;
    section.options = shortList(section.options, groupLimit, selected);
  }
  const focusSearch = () => content.current?.querySelector('input')?.focus();
  const filter = name => { setGroup(name); setActive(null); setQuery(''); paged.setPage(0); focusSearch(); };
  const search = text => {
    setQuery(text);
    if (groupLimit) { setActive(null); setGroup(null); paged.setPage(0); }
  };
  const changePage = next => { paged.setPage(next); setActive(null); focusSearch(); };
  const choices = sections.flatMap(section => section.closed ? [] : section.options).filter(option => !option.disabled);
  const current = choices.find(option => option.value === active) ?? choices[0];
  const choose = option => { setActive(option.value); onChoose(option); };
  const onKeyDown = event => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (paged.pages > 1 && ['PageDown', 'PageUp'].includes(event.key)) {
      event.preventDefault();
      changePage(Math.max(0, Math.min(paged.pages - 1, paged.page + (event.key === 'PageDown' ? 1 : -1))));
    }
    else if (step && choices.length) { event.preventDefault(); setActive(choices[(choices.indexOf(current) + step + choices.length) % choices.length].value); }
    else if (event.key === 'Enter' && current) { event.preventDefault(); choose(current); }
  };
  return <div ref={content} className="contents">
    <SearchInput value={query} onChange={search} label={searchLabel} placeholder={`${searchLabel}…`} role="combobox" aria-expanded="true" aria-controls={listId} aria-activedescendant={current ? `${listId}-${options.indexOf(current)}` : undefined} autoComplete="off" onKeyDown={onKeyDown}/>
    {groups.length > 1 && <GroupFilters options={options} groups={groups} label={filterLabel} group={group} onFilter={filter}/>}
    {groups.length === 1 && group && <button type="button" className="select-back" onClick={() => filter(null)}>Show less</button>}
    <SearchOptions id={listId} onFilter={groupLimit ? filter : undefined} sections={sections} options={options} current={current} selected={selected} multiple={multiple} hidden={browsing ? 0 : options.length - listed.length} searching={searching} onToggle={toggle} onActive={setActive} onChoose={choose}/>
    {browsing && <Pager paged={{ ...paged, setPage: changePage }} label={searchLabel + ' pages'}/>}
  </div>;
}

// Same option API and look as Select, with a filter field; a Popover keeps focus in the field, which Radix Select's own focus management would steal.
// `multiple` makes value an array and keeps the list open while ticking; `limit` lists that many options (plus any selected) until the user searches.
export function SearchSelect({ children, options = optionsFrom(children), groupLimit, filterLabel, value, onChange, id, disabled, icon: Icon, searchLabel = 'Search', multiple = false, limit = Infinity, placeholder = '', ...props }) {
  const [open, setOpen] = useState(false), selected = selection(value, multiple);
  const choose = option => {
    if (!multiple) setOpen(false);
    onChange?.({ target: { value: multiple ? selected(option) ? value.filter(item => item !== option.value) : [...value, option.value] : option.value } });
  };
  return <Popover.Root open={open} onOpenChange={setOpen}>
    <Popover.Trigger id={id} disabled={disabled} data-value={multiple ? value.join(',') : value ?? ''} className="select-trigger" {...props}>{Icon && <Icon size={14} aria-hidden="true" className="select-icon"/>}<span className={multiple && !value.length ? 'muted' : undefined}>{triggerText(options, selected, multiple, placeholder)}</span><ChevronDown size={13} aria-hidden="true"/></Popover.Trigger>
    <Popover.Portal><Popover.Content align="start" sideOffset={6} collisionPadding={groupLimit ? 8 : 0} className="select-popup search-select" data-grouped={groupLimit ? '' : undefined} onCloseAutoFocus={keepMovedFocus}>
      <SearchList options={options} groupLimit={groupLimit} filterLabel={filterLabel} value={value} onChoose={choose} searchLabel={searchLabel} multiple={multiple} limit={limit}/>
    </Popover.Content></Popover.Portal>
  </Popover.Root>;
}
