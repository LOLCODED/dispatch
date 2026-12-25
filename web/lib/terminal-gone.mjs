import { terminalNames } from './terminal-names.mjs';

const shownNames = 3, joined = new Intl.ListFormat('en');
const conversational = ['claude', 'codex'];

const reasons = {
  folder: 'the folder is gone, so the conversation cannot continue.',
  chat: 'a CLI opened in a chat’s own folder is not kept.',
  unsaved: 'no saved conversation was found. A session without a message has none.',
  unknown: 'dispatch could not tell which conversation was open. Look under Earlier sessions.',
  shell: 'a shell cannot continue after a restart.',
  other: 'dispatch cannot continue this CLI yet. It may be able to resume by itself.',
};

export function goneReason({ profile, sessionId, runId }, state) {
  if (profile === 'shell') return 'shell';
  if (!conversational.includes(profile)) return 'other';
  if (state === 'folder') return 'folder';
  if (runId) return 'chat';
  return sessionId ? 'unsaved' : 'unknown';
}

function names(terminals) {
  const all = terminals.map(({ name, profile }) => `${name} (${terminalNames[profile] ?? profile})`), extra = all.length - shownNames;
  return joined.format(extra > 0 ? [...all.slice(0, shownNames), `${extra} more`] : all);
}

export function goneSummary(gone) {
  const groups = Map.groupBy(gone, ({ reason }) => reason);
  return {
    title: `${gone.length} tab${gone.length === 1 ? '' : 's'} did not come back`,
    lines: Object.keys(reasons).filter(reason => groups.has(reason)).map(reason => `${names(groups.get(reason))}: ${reasons[reason]}`),
    earlier: groups.has('unknown'),
  };
}

// A layout of another workspace can hold the same terminal. Closing it on purpose is no loss anywhere.
export const withoutTerminals = (layouts, ids) => Object.fromEntries(Object.entries(layouts).map(([key, layout]) =>
  [key, layout.terminals ? { ...layout, terminals: layout.terminals.filter(({ id }) => !ids.includes(id)) } : layout]));
