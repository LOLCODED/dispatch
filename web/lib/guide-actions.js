import { useSyncExternalStore } from 'react';
import { api } from '@/lib/workspace';

// A guide may sit in an earlier turn, which is not loaded again when it is removed, so the change is kept here too.
let changes = {};
const listeners = new Set(), listen = heard => { listeners.add(heard); return () => listeners.delete(heard); };
export const useGuideChanges = () => useSyncExternalStore(listen, () => changes);
export async function toggleRemoved(runId, key) {
  const { removed } = await api(`/api/runs/${runId}/guides/${key}/remove`, {});
  changes = { ...changes, [key]: removed }; listeners.forEach(heard => heard());
}

export async function savePdf(url, title) {
  const response = await fetch(`${url}?pdf`);
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? 'The PDF could not be made.');
  const link = document.createElement('a'), file = URL.createObjectURL(await response.blob());
  Object.assign(link, { href: file, download: `${title}.pdf` }); link.click();
  setTimeout(() => URL.revokeObjectURL(file), 10_000);
}
