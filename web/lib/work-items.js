import { desktopBrief } from '../../src/briefing.mjs';
import { boardView } from '@/lib/board.mjs';
import { useChats } from '@/lib/chat-list';
import { useSavedElsewhere } from '@/lib/saved-elsewhere';
import { workItems } from '@/lib/work-list.mjs';

// Also names the devices whose saved work cannot be read right now.
export function useWorkItems({ state, scope, folderId = null }) {
  const { rows } = useChats(), saved = useSavedElsewhere(), view = boardView({ ...state, folderId });
  return { items: workItems({ view, brief: desktopBrief(view), rows, saved, scope: scope?.id, folder: folderId }), away: saved.filter(device => device.away).map(device => device.name) };
}
