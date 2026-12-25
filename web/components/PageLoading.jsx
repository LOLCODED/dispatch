import { SkeletonPage } from '@/components/ui/skeleton';
import { useWorkspace } from '@/lib/workspace';

// Words only when something is wrong: dispatch does not answer.
export function PageLoading() {
  const { connected } = useWorkspace();
  return connected ? <SkeletonPage label="Opening dispatch"/> : <main className="desk-empty" role="status">Connecting to dispatch…</main>;
}
