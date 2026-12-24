export const commands = [
  { name: 'todo', does: 'Save a task for later' },
  { name: 'widget', does: 'Make or change a widget on Home' },
  { name: 'workflow', does: 'Repeat something on a schedule' },
  { name: 'forget', does: 'Remove something dispatch remembers' },
];

const canMakeWidgets = run => Boolean(run.director) && (run.kind !== 'answer' || run.readOnly === false);
export const chatCommands = run => canMakeWidgets(run) ? ['todo', 'widget', 'forget'] : ['todo', 'forget'];

const forget = /^\/forget(?:\s+([\s\S]+))?$/, todo = /^\/todo(?:\s+([\s\S]+))?$/;

export function parseCommand(input) {
  const text = String(input ?? '').trim();
  const saved = todo.exec(text);
  if (saved) return { name: 'todo', text: (saved[1] ?? '').trim() };
  if (text.includes('\n')) return null;
  const match = forget.exec(text);
  if (!match) return null;
  return { name: 'forget', text: (match[1] ?? '').trim() };
}

const allNames = commands.map(command => command.name), prefix = /^(\s*)(\/([a-z]+))(?=\s|$)/;

export function commandToken(input, names = allNames) {
  const text = String(input ?? ''), [, lead, name, word] = prefix.exec(text) ?? [];
  if (!names.includes(word) || (word === 'forget' && !parseCommand(text))) return null;
  return { lead, name, rest: text.slice(lead.length + name.length) };
}

export function matchingCommands(input, names) {
  const typed = /^\s*\/([a-z]*)$/i.exec(String(input ?? ''))?.[1].toLowerCase();
  return typed === undefined ? [] : commands.filter(({ name }) => names.includes(name) && name.startsWith(typed));
}
