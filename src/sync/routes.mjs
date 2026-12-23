import { InputError } from '../engine.mjs';

const text = (value, limit) => typeof value === 'string' && value.trim() ? value.trim().slice(0, limit) : null;

function chatChange(thread, input) {
  const change = {};
  if (input.title !== undefined) change.title = text(input.title, 160);
  if (input.pinned !== undefined) change.pinned = input.pinned === true;
  if (input.settled !== undefined) change.settled = input.settled === true ? thread.latest.id : null;
  if (input.project !== undefined) change.project = text(input.project?.name, 60) ? { name: text(input.project.name, 60), ticket: text(input.project.ticket, 60), title: text(input.project.title, 200) } : null;
  if (!Object.keys(change).length) throw new InputError('Choose what to change.');
  return change;
}

async function continueHere(sync, live, id, input) {
  const shared = await sync.continuation(id);
  const run = await live.create({ input: input.input, projectId: 'auto' }, { director: true, conversational: true, ownerAccess: true, shared });
  live.engine.store.save();
  return { id: run.id };
}

export async function sharedRoute({ sync, live, joining }, req, path, readBody) {
  if (req.method === 'GET' && path === '/api/shared') return [200, sync.status()];
  const chat = path.match(/^\/api\/shared\/chats\/([a-f0-9-]+)(\/messages)?$/);
  if (req.method === 'GET' && chat && !chat[2]) {
    const { thread, turns } = sync.thread(chat[1]);
    return [200, { ...thread, here: thread.latest.device === sync.device.id, turns, missing: (await sync.localRepositories(turns)).filter(item => !item.path) }];
  }
  if (req.method !== 'POST') return;
  const input = await readBody(req);
  if (path === '/api/shared/connect') { await joining.withCode({ ...input, wants: ['profile'] }); return [200, sync.status()]; }
  if (path === '/api/shared/disconnect') return [200, await sync.disconnect({ erase: input.erase === true, force: input.force === true })];
  const workflow = path.match(/^\/api\/shared\/workflows(?:\/([a-f0-9-]+))?$/);
  if (workflow) { const changed = await sync.profile.change(workflow[1] ?? null, input); await sync.tick(); return [200, changed]; }
  if (chat?.[2]) return [201, await continueHere(sync, live, chat[1], input)];
  if (!chat) return;
  const { thread } = sync.thread(chat[1]);
  sync.change(thread.id, chatChange(thread, input));
  sync.schedule(0);
  return [200, { changed: true }];
}
