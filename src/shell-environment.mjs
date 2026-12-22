import { userInfo } from 'node:os';
import { runProcess } from './process.mjs';

const marker = '__dispatch_environment__';
// Provider keys would silently move a turn from the CLI's own login to metered API billing.
const withheld = new Set(['PORT', 'INIT_CWD', 'PWD', 'OLDPWD', 'SHLVL', '_', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'OPENAI_API_KEY', 'CODEX_API_KEY']);
const passes = name => !withheld.has(name) && !/^(?:DISPATCH_|npm_)/.test(name);

let shellVariables = {};

export function parseEnvironment(output) {
  const start = output.lastIndexOf(marker);
  if (start < 0) return {};
  return Object.fromEntries(output.slice(start + marker.length).split('\0').filter(entry => /^[A-Za-z_]\w*=/.test(entry))
    .map(entry => [entry.slice(0, entry.indexOf('=')), entry.slice(entry.indexOf('=') + 1)]));
}

// A service started outside a terminal misses what the shell's startup files set, such as the SSH agent or cloud settings.
export async function loadShellEnvironment({ execute = runProcess, shell = process.env.SHELL || userInfo().shell } = {}) {
  if (!shell || process.platform === 'win32') return;
  try {
    let output = '';
    const result = await execute(shell, ['-l', '-i', '-c', `printf %s ${marker}; env -0`], { timeoutMs: 10_000, onStdout: chunk => { output = (output + chunk).slice(-1_000_000); } });
    if (result.exitCode === 0) shellVariables = parseEnvironment(output);
  } catch { /* The service's own environment still applies. */ }
}

function mergedPath(...paths) {
  return [...new Set(paths.filter(Boolean).flatMap(path => path.split(':')).filter(Boolean))].join(':');
}

export function fullEnvironment(env = process.env, shell = shellVariables) {
  const merged = Object.fromEntries(Object.entries({ ...shell, ...env }).filter(([name]) => passes(name)));
  const path = mergedPath(shell.PATH, env.PATH);
  return { ...merged, ...(path && { PATH: path }) };
}
