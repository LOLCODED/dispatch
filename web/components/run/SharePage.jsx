import { Share2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useSharePage } from '@/lib/share-page';

export function SharePage({ title, onShare }) {
  const sharing = useSharePage();
  if (!sharing) return null;
  const label = sharing.ready ? 'Share as a Claude artifact' : 'Share as a Claude artifact · needs Full access, picked in the message box';
  const press = () => { if (!sharing.ready) return; sharing.share(title); onShare?.(); };
  return <Button type="button" variant="ghost" size="icon-sm" aria-label={label} title={label} aria-disabled={!sharing.ready || undefined} onClick={press}><Share2 aria-hidden="true"/></Button>;
}
