import { Notice, NoticeAction, Problem } from '@/components/ui/notice';
import { manages, refresh, useDevices } from '@/lib/devices';
import { frameOf } from '@/lib/there.mjs';
import { useAction } from '@/lib/use-action';
import { api, useWorkspace } from '@/lib/workspace';

function Missing({ item: { id, name, problem, server }, ...look }) {
  const { busy: pressed, error, perform } = useAction(), busy = pressed || Boolean(problem.busy), { host, made, permitted } = problem, off = server && !server.online, where = server ? `${name} on ${server.name}` : name;
  const act = action => perform(async () => { await (server ? api('/api/devices/made', { id, action }) : api('/api/starters/remote', { project: id, action })); refresh(); });
  const allow = () => perform(async () => { await api(server ? frameOf(server.origin, '/api/connectors') : '/api/connectors', { id: problem.connector, actions: { [problem.action]: true } }); await act('retry'); });
  const title = made ? `${where} is not in its private repository on ${host} yet` : `${where} has no private repository yet`;
  return <><Notice kind="caution" {...look} title={title} onDismiss={busy || off ? undefined : () => act('dismiss')}
    actions={<NoticeAction kind="caution" disabled={busy || off} title={off ? `${server.name} is offline` : undefined} onClick={permitted ? () => act('retry') : allow}>{busy ? 'Trying…' : permitted ? 'Try again' : 'Turn on and try again'}</NoticeAction>}>
    {problem.message}</Notice><Problem>{error}</Problem></>;
}

// New repositories whose private one could not be made, here or on a device that made one for this computer.
export function MissingRemotes({ only, ...look }) {
  const { state } = useWorkspace(), { made, servers } = useDevices();
  const away = made.map(item => ({ ...item, server: servers.find(({ origin }) => origin === item.origin) })).filter(({ problem, server }) => problem && server && manages(server) && !server.revoked);
  return [...(state.missingRemotes ?? []), ...away].filter(({ id }) => !only || only.includes(id)).map(item => <Missing key={item.id} item={item} {...look}/>);
}
