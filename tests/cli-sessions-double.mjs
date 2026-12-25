import { mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const jsonl = records => records.map(record => JSON.stringify(record)).join('\n') + '\n';
export const sessionId = number => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;

function write(path, records, at) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof records === 'string' ? records : jsonl(records));
  utimesSync(path, new Date(at), new Date(at));
  return path;
}

export const claudeSaid = (type, text, extra) => ({ type, message: { role: type, content: type === 'user' ? text : [{ type: 'text', text }] }, ...extra });
export function claudeSession(home, number, { cwd, at = '2026-05-01T10:00:00Z', entrypoint = 'cli', talk = [], extra = [] }) {
  const opening = { type: 'user', isMeta: true, cwd, entrypoint, message: { role: 'user', content: 'Caveat: hidden' } };
  return write(join(home, '.claude/projects/folder', `${sessionId(number)}.jsonl`), [opening, ...talk.map(([type, text]) => claudeSaid(type, text, { cwd, entrypoint })), ...extra], at);
}

export function codexSession(home, number, { cwd, at = '2026-05-01T10:00:00Z', began = at, originator = 'codex-tui', source = 'cli', talk = [] }) {
  const said = ([role, text]) => ({ type: 'response_item', payload: { type: 'message', role, content: [{ type: role === 'user' ? 'input_text' : 'output_text', text }] } });
  return write(join(home, '.codex/sessions/2026/05/01', `rollout-2026-05-01T10-00-00-${sessionId(number)}.jsonl`),
    [{ type: 'session_meta', payload: { id: sessionId(number), timestamp: began, cwd, originator, source } }, said(['user', '<environment_context>hidden</environment_context>']), ...talk.map(said)], at);
}

export const codexNames = (home, names) => write(join(home, '.codex/session_index.jsonl'), names.map(([number, name]) => ({ id: sessionId(number), thread_name: name })), Date.now());
