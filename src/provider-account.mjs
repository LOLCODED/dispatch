import { readAppServer } from './codex-read.mjs';

const email = value => typeof value === 'string' && value.length <= 200 && /^[^\s@<>]+@[^\s@<>]+$/.test(value) ? value : null;
// A CLI may print a notice before its JSON.
export const statusReport = output => JSON.parse(output.slice(output.indexOf('{'), output.lastIndexOf('}') + 1));

const readCodex = () => readAppServer({ timeoutMs: 8000, fallback: null,
  onReady: send => send({ id: 2, method: 'account/read', params: { refreshToken: false } }),
  onResponse: ({ id, result }, { finish }) => { if (id === 2) finish(result?.account?.email ?? null); } });

const readers = {
  claude: async run => statusReport((await run(['auth', 'status'])).output).email,
  codex: (run, codex) => codex(),
  cursor: async run => statusReport((await run(['about', '--format', 'json'])).output).userEmail,
};

// The address of the signed-in account as the CLI itself reports it, or null, for example with an API key.
export async function accountOf(id, run, codex = readCodex) {
  try { return email(await readers[id]?.(run, codex)); } catch { return null; }
}
