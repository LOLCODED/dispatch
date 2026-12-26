import { EventEmitter } from 'node:events';
import { PassThrough, Writable } from 'node:stream';

export function transport(handle, inspect = () => {}) {
  return (command, args, options) => {
    inspect(command, args, options);
    const child = new EventEmitter(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
    let stopped = false;
    child.kill = () => { if (!stopped) { stopped = true; queueMicrotask(() => child.emit('close', 0)); } };
    const emit = value => { const bytes = Buffer.from(typeof value === 'string' ? value : JSON.stringify(value) + '\n'); for (let i = 0; i < bytes.length; i += 7) child.stdout.write(bytes.subarray(i, i + 7)); };
    child.stdin = new Writable({ write(chunk, encoding, callback) { for (const line of chunk.toString().trim().split('\n')) { const request = JSON.parse(line); queueMicrotask(() => { if (!stopped) handle(request, emit, child); }); } callback(); } });
    queueMicrotask(() => child.emit('spawn'));
    return child;
  };
}
export function basic(request, emit, turn = () => {}) {
  if (request.method === 'initialize') emit({ id: request.id, result: {} });
  if (['thread/start', 'thread/resume'].includes(request.method)) emit({ id: request.id, result: { thread: { id: 'session-1' }, model: 'configured-model', reasoningEffort: null } });
  if (request.method === 'turn/start') { emit({ id: request.id, result: { turn: { id: 'turn-1' } } }); emit({ method: 'turn/started', params: { threadId: 'session-1', turn: { id: 'turn-1' } } }); turn(request, emit); }
}
export const complete = emit => { emit({ method: 'item/completed', params: { threadId: 'session-1', turnId: 'turn-1', item: { id: 'message', type: 'agentMessage', text: 'Done ✓' } } }); emit({ method: 'turn/completed', params: { threadId: 'session-1', turn: { id: 'turn-1', status: 'completed' } } }); };
