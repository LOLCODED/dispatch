import { preferenceNow, setPreference, usePreference } from '@/lib/server-preferences';
import { api, useWorkspace } from '@/lib/workspace';
import { builtinWidgets } from '../../src/widget-layout.mjs';

const refresh = () => window.dispatchEvent(new Event('dispatch-refresh'));
const act = async (widget, action) => { const result = await api(`/api/widgets/${widget.id.slice(5)}/${action}`, {}); refresh(); return result; };

export const saveHome = items => setPreference('desktop.home', items);
export const takeOffHome = id => saveHome(preferenceNow('desktop.home').filter(item => item.id !== id));
export const allowWidget = widget => act(widget, 'add');
export const deleteWidget = widget => act(widget, 'delete');

export function useHomeWidgets() {
  const { state } = useWorkspace(), saved = usePreference('desktop.home');
  return saved.flatMap(item => {
    const made = state.widgets?.find(widget => widget.id === item.id);
    return made || builtinWidgets[item.id] ? [{ ...item, made, title: made?.title ?? builtinWidgets[item.id] }] : [];
  });
}

const composeEvent = 'dispatch-compose';
export const compose = text => window.dispatchEvent(new CustomEvent(composeEvent, { detail: text }));
export function onCompose(receive) {
  const listen = event => receive(event.detail);
  window.addEventListener(composeEvent, listen);
  return () => window.removeEventListener(composeEvent, listen);
}
