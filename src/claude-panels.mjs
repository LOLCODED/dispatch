import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { panelUri } from './tool-panels.mjs';

const limits = { answerMs: 15_000, connectMs: 20_000, againMs: 400, keptMs: 1_800_000 };
const safeName = name => String(name).replace(/[^a-zA-Z0-9_-]/g, '_');
const pause = ms => new Promise(done => setTimeout(done, ms));
const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--settings', '{"disableAllHooks":true}'];

// Claude Code answers these questions about its tool servers without a message to the model.
function openControl({ command, cwd, env, spawnProcess }) {
  const child = spawnProcess(command, args, { cwd, env, stdio: ['pipe', 'pipe', 'ignore'] }), waiting = new Map();
  let count = 0;
  const end = () => { for (const { reject } of waiting.values()) reject(new Error('Claude Code closed.')); waiting.clear(); };
  child.on('error', end); child.on('close', end); child.stdin.on('error', () => {});
  createInterface({ input: child.stdout }).on('line', line => {
    let response; try { response = JSON.parse(line).response; } catch { return; }
    const asked = waiting.get(response?.request_id); if (!asked) return;
    waiting.delete(response.request_id); clearTimeout(asked.timer);
    if (response.subtype === 'success') asked.resolve(response.response); else asked.reject(new Error(String(response.error)));
  });
  const ask = request => new Promise((resolve, reject) => {
    const id = `dispatch-${++count}`, timer = setTimeout(() => { waiting.delete(id); reject(new Error('Claude Code did not answer.')); }, limits.answerMs);
    waiting.set(id, { resolve, reject, timer });
    child.stdin.write(`${JSON.stringify({ type: 'control_request', request_id: id, request })}\n`);
  });
  return { ask, close: () => { child.stdin.end(); child.kill('SIGTERM'); } };
}

async function connected(ask, prefix) {
  const until = Date.now() + limits.connectMs;
  while (true) {
    const { mcpServers = [] } = await ask({ subtype: 'mcp_status' }), wanted = mcpServers.find(server => prefix.startsWith(`mcp__${safeName(server.name)}__`));
    if (!wanted || wanted.status !== 'pending' || Date.now() > until) return mcpServers;
    await pause(limits.againMs);
  }
}

// Which tools of this folder's servers have a panel, and the page of the one that was used.
async function pagesFor(options, name) {
  const control = openControl(options);
  try {
    await control.ask({ subtype: 'initialize' });
    const pages = new Map();
    for (const server of await connected(control.ask, name)) for (const tool of server.tools ?? []) {
      const uri = panelUri(tool._meta), full = `mcp__${safeName(server.name)}__${safeName(tool.name)}`;
      if (uri) pages.set(full, await control.ask({ subtype: 'mcp_read_resource', server_name: server.name, serverName: server.name, uri }).then(read => read.contents?.[0] ?? null, () => null));
    }
    return pages;
  } finally { control.close(); }
}

export class ClaudePanels {
  constructor({ command = 'claude', spawnProcess = spawn, now = Date.now } = {}) { Object.assign(this, { command, spawnProcess, now, folders: new Map() }); }

  // Asked when a tool starts, so the page is usually here by the time the tool is done.
  page(name, { cwd, env }) {
    if (!/^mcp__(?!dispatch__|claude-in-chrome__).+__/.test(name)) return null;
    const server = name.split('__')[1], key = `${cwd}\n${server}`, kept = this.folders.get(key);
    if (!kept || this.now() - kept.at > limits.keptMs) this.folders.set(key, { at: this.now(), pages: pagesFor({ command: this.command, cwd, env, spawnProcess: this.spawnProcess }, name).catch(() => { this.folders.delete(key); return new Map(); }) });
    return this.folders.get(key).pages.then(pages => pages.get(name) ?? null);
  }
}
