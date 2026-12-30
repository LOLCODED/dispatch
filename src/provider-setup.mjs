import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { InputError } from './engine.mjs';
import { providerCatalog, providerName } from './providers.mjs';

// Each provider's own installer, as its documentation gives it. All of them write to the user's own folders, never as root.
const installers = {
  claude: { command: 'curl -fsSL https://claude.ai/install.sh | bash', guide: 'https://code.claude.com/docs/en/setup', folder: '~/.local/bin' },
  codex: { command: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh', guide: 'https://developers.openai.com/codex/cli', folder: '~/.local/bin' },
  cursor: { command: 'curl -fsSL https://cursor.com/install | bash', guide: 'https://cursor.com/docs/cli/installation', folder: '~/.local/bin' },
  opencode: { command: 'curl -fsSL https://opencode.ai/v2/install | bash', guide: 'https://opencode.ai/docs', folder: '~/.opencode/bin' },
  pi: { command: 'npm install -g --prefix "$HOME/.local" --ignore-scripts @earendil-works/pi-coding-agent', guide: 'https://pi.dev', folder: '~/.local/bin' },
};
const supported = ['linux', 'darwin'];

export function installerFor(id, platform = process.platform) {
  if (!Object.hasOwn(installers, id)) throw new InputError('Choose a provider.');
  const { command, ...rest } = installers[id];
  return { ...rest, command: supported.includes(platform) ? command : null };
}

export const installableProviders = Object.keys(installers);

// missing, connect (installed, not turned on), login, ready, native (signs in by itself) or error.
export async function providerStates(terminals, options) {
  const found = await terminals.profiles.list(options);
  return Promise.all(providerCatalog.filter(({ id }) => Object.hasOwn(installers, id)).map(async ({ id, name }) => ({ id, name, state: found[id]?.state ?? 'missing', account: found[id]?.state === 'ready' ? await terminals.profiles.account(id) : null, ...installerFor(id) })));
}

// The sign-in belongs to the CLI, so a chat that is working with it would fail halfway.
export async function signOutProvider(terminals, engine, id) {
  const working = engine.runs.filter(run => engine.active.has(run.id) && run.execution?.provider === id).length;
  if (working) throw new InputError(`${working === 1 ? 'A chat is' : `${working} chats are`} working with ${providerName(id)}. Stop ${working === 1 ? 'it' : 'them'} or wait, then sign out.`, 409);
  await terminals.profiles.signOut(id);
}

// Installers add these folders to a login shell, which a running service never reads again.
export function withUserPrograms(path = '', home = homedir()) {
  const folders = [join(home, '.local/bin'), join(home, '.opencode/bin')], known = path.split(delimiter);
  return [...known.filter(Boolean), ...folders.filter(folder => !known.includes(folder))].join(delimiter);
}
