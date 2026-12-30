import { accessSync, constants, statSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { InputError } from './engine.mjs';
import { sessionPattern } from './cli-sessions.mjs';
import { localEnvironment } from './local-tools.mjs';
import { runProcess } from './process.mjs';
import { accountOf, statusReport } from './provider-account.mjs';

function hostShell() {
  if (process.env.SHELL) return process.env.SHELL;
  try {
    const shell = userInfo().shell;
    if (shell) return shell;
  } catch { /* The host may run without a user database entry. */ }
  return process.platform === 'darwin' ? '/bin/zsh' : '/bin/sh';
}

const commands = {
  codex: ['codex'], claude: ['claude'], grok: ['grok'], cursor: ['cursor-agent', 'agent'],
  opencode: ['opencode'], pi: ['pi'], shell: [hostShell()],
};
const loginArgs = { codex: ['login'], claude: ['auth', 'login'], cursor: ['login'] };
const logoutArgs = { codex: ['logout'], claude: ['auth', 'logout'], cursor: ['logout'] };

// Codex signs in through a browser on the same machine. For someone who is not at it, it gives a code to enter anywhere instead.
const remoteLoginArgs = { codex: ['--device-auth'] };

// `history` is true for the CLI's own list of sessions, or the id of the one to continue.
export function commandFor(profile, access, history = false) {
  if (history) {
    if (access !== 'standard' || !['codex', 'claude'].includes(profile)) throw new InputError('History requires a supported CLI with default access.');
    if (history !== true && (typeof history !== 'string' || !sessionPattern.test(history))) throw new InputError('Choose a session from the list.');
    return [...(profile === 'codex' ? ['codex', 'resume'] : ['claude', '--resume']), ...(history === true ? [] : [history])];
  }
  if (typeof profile !== 'string' || !Object.hasOwn(commands, profile)) throw new InputError('Unknown terminal profile.');
  const args = [commands[profile][0]];
  if (profile === 'shell') args.push('-l');
  if (access === 'standard') return args;
  if (profile === 'codex') {
    if (access === 'full') return [...args, '--sandbox', 'danger-full-access', '--ask-for-approval', 'never'];
    if (access === 'workspace' || access === 'read-only')
      return [...args, '--sandbox', access === 'workspace' ? 'workspace-write' : access, '--ask-for-approval', 'never'];
  }
  if (profile === 'claude' && access === 'full') return [...args, '--permission-mode', 'bypassPermissions'];
  throw new InputError('This profile does not support that access mode.');
}

// Resolve against the service's PATH, never against a selected repository. Keep the
// original executable name for multicall CLIs, but compare aliases by file identity.
function locate(names, path) {
  for (const name of names) {
    const candidates = isAbsolute(name) ? [name] : path.split(delimiter).filter(isAbsolute).map(dir => join(dir, name));
    for (const command of candidates) {
      try {
        accessSync(command, constants.X_OK);
        const file = statSync(command);
        if (file.isFile()) return { command, key: [file.dev, file.ino, file.mtimeMs].join(':') };
      } catch { /* Try the next installed alias. */ }
    }
  }
}

const inHome = (execute, command, timeoutMs = 4000) => args => execute(command, args, { cwd: homedir(), inheritEnv: false, env: localEnvironment(), timeoutMs, maxOutput: 32000 });

async function check(profile, command, execute) {
  const run = inHome(execute, command);
  if (profile === 'grok' || profile === 'cursor') {
    // Never send a status subcommand to a TUI that might interpret it as a prompt.
    const help = await run(['--help']);
    if (help.exitCode !== 0 || help.timedOut) return { state: 'error' };
    if (/\bGrok Build\b/i.test(help.output) || (/\busage:\s+grok\b/i.test(help.output) && /\blogin\b/i.test(help.output))) {
      return { state: 'native', unified: profile === 'cursor' };
    }
    if (profile !== 'cursor' || !/Cursor Agent/i.test(help.output) || !/^\s*status(?:\|whoami)?\s/m.test(help.output)) return { state: 'error' };
    const status = await run(['status', '--format', 'json']);
    if (status.timedOut || status.cancelled) return { state: 'error' };
    const report = statusReport(status.output);
    if (report?.isAuthenticated === false) return { state: 'login' };
    return { state: status.exitCode === 0 && report?.isAuthenticated === true ? 'ready' : 'error' };
  }
  if (profile === 'opencode' || profile === 'pi') return { state: 'native' };
  const status = await run(profile === 'codex' ? ['login', 'status'] : ['auth', 'status']);
  if (status.timedOut || status.cancelled) return { state: 'error' };
  if (profile === 'claude') {
    const report = statusReport(status.output);
    if (report?.loggedIn === false) return { state: 'login' };
    return { state: status.exitCode === 0 && report?.loggedIn === true ? 'ready' : 'error' };
  }
  if (status.exitCode === 0) return { state: 'ready' };
  return { state: status.exitCode === 1 ? 'login' : 'error' };
}

// Only the launcher asks for these checks. A terminal connection never enables
// a provider for tracked work or sends provider output to the web view.
export class TerminalProfiles {
  cache = new Map();
  constructor(providers, { path = process.env.PATH ?? '', execute = runProcess, hosted = false, account = accountOf } = {}) {
    this.readAccount = account;
    this.hosted = hosted;
    this.providers = providers;
    this.path = path;
    this.execute = execute;
  }
  async inspect(profile, { connect = false, refresh = false } = {}) {
    if (typeof profile !== 'string' || !Object.hasOwn(commands, profile)) throw new InputError('Unknown terminal profile.');
    const file = locate(commands[profile], this.path);
    if (!file) {
      this.cache.delete(profile);
      return { state: 'missing' };
    }
    if (profile === 'shell') return { ...file, state: 'ready' };
    const enabled = this.providers.isEnabled(profile);
    let entry = this.cache.get(profile);
    if (entry?.key !== file.key || entry.enabled !== enabled) {
      entry = { key: file.key, enabled };
      this.cache.set(profile, entry);
    }
    if (connect) entry.consent = true;
    if (!enabled && !entry.consent) return { ...file, state: 'connect' };
    if (!entry.pending && (refresh || !entry.result || Date.now() >= entry.expires)) {
      entry.pending = check(profile, file.command, this.execute).catch(() => ({ state: 'error' })).then(result => {
        entry.result = result;
        entry.expires = Date.now() + (result.state === 'error' ? 5000 : 60000);
        entry.pending = null;
      });
    }
    await entry.pending;
    return { ...file, ...entry.result };
  }
  async list({ profile, refresh = false } = {}) {
    if (profile !== undefined && (typeof profile !== 'string' || !Object.hasOwn(commands, profile))) throw new InputError('Unknown terminal profile.');
    const rows = await Promise.all(Object.keys(commands).map(async id =>
      [id, await this.inspect(id, { connect: id === profile, refresh: refresh === true || id === profile })]));
    const profiles = Object.fromEntries(rows);
    if ((profiles.grok.key && profiles.grok.key === profiles.cursor.key) || (!profiles.grok.key && profiles.cursor.unified)) {
      profiles.cursor.unified = true;
      delete profiles.grok;
    }
    return Object.fromEntries(Object.entries(profiles).map(([id, { state, unified }]) => [id, { state, ...(unified && { unified }) }]));
  }
  async resolve(profile, { access, history, login, away }) {
    const [, ...options] = commandFor(profile, access, history);
    const { command, state } = await this.inspect(profile);
    if (profile === 'shell' && state === 'missing') throw new InputError('Check the default shell on this host and try again.', 409);
    if (login && state === 'login' && Object.hasOwn(loginArgs, profile)) return [command, ...loginArgs[profile], ...(this.hosted || away ? remoteLoginArgs[profile] ?? [] : [])];
    if (login || !['ready', 'native'].includes(state)) throw new InputError('Check this provider in CLI before starting.', 409);
    return [command, ...options];
  }
  // Whose account a ready CLI uses. Asked for only where the owner looks at sign-ins, and kept as long as the check it belongs to.
  async account(profile) {
    const { command, state } = await this.inspect(profile), entry = this.cache.get(profile);
    if (state !== 'ready' || !Object.hasOwn(logoutArgs, profile)) return null;
    entry.result.account ??= this.readAccount(profile, inHome(this.execute, command, 10_000));
    return entry.result.account;
  }
  async signOut(profile) {
    if (typeof profile !== 'string' || !Object.hasOwn(logoutArgs, profile)) throw new InputError('Choose a provider that signs in through its own command.');
    const { command, state } = await this.inspect(profile, { refresh: true });
    if (state !== 'ready') throw new InputError('This provider is not signed in.', 409);
    const result = await inHome(this.execute, command, 30_000)(logoutArgs[profile]);
    this.invalidate(profile);
    if ((await this.inspect(profile, { refresh: true })).state === 'login') return;
    throw new InputError(result.exitCode === 0 ? 'It is still signed in another way, such as an API key on this device.' : 'Its own sign-out command failed. Try it in a terminal.', 502);
  }
  invalidate(profile) {
    const entry = this.cache.get(profile);
    if (entry) entry.expires = 0;
  }
}
