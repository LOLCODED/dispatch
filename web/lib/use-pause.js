import { useTaskEntry } from '@/components/run/ChatHandoff';
import { useBoardAction } from '@/lib/board-actions';
import { canPause } from '@/lib/pause.mjs';

export function usePause(run) {
  const entry = useTaskEntry(run.id), { busy, error, send } = useBoardAction();
  return { available: canPause(run, entry), busy, error, pause: () => send(`/api/board/items/${entry.key}/pause`) };
}
