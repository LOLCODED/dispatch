import { newChat } from '@/lib/chat-list';
import { savePreference, preference } from '@/lib/workspace';

const openEvent = 'dispatch-open-starter';
export const openStarter = (id, origin = null) => window.dispatchEvent(new CustomEvent(openEvent, { detail: { id, origin } }));
export function onOpenStarter(open) {
  const receive = event => open(event.detail);
  window.addEventListener(openEvent, receive);
  return () => window.removeEventListener(openEvent, receive);
}

// Another device this computer may manage that can start something this one cannot.
export const startersElsewhere = (servers, own) => servers.filter(server => !server.revoked && server.access.includes('manage')).flatMap(server => (server.connections ?? [])
  .filter(({ id, starter }) => starter && !own.some(item => item.id === id)).map(({ id, starter }) => ({ id, label: starter, server })));

export const draftKey = projectId => projectId ? `desk.draft.${projectId}` : 'desk.draft';

// The message waits in the box. A draft that was already there stays above it, unless it is this one or one of `instead`.
export function draftChat({ project = null, scope = null, prompt, instead = [] }) {
  const key = draftKey(!project && scope?.id), before = preference(key).trimEnd(), kept = [prompt, ...instead].includes(before) ? '' : before;
  savePreference(key, [kept, prompt].filter(Boolean).join('\n\n'));
  newChat(project ? { automatic: true, projectIds: [project.id] } : scope);
}
