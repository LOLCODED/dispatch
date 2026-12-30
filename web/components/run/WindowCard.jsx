import { Check, MonitorUp, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Problem } from '@/components/ui/notice';
import { useAction } from '@/lib/use-action';
import { canShareWindow, shareWindow } from '@/lib/window-share';
import { api } from '@/lib/workspace';
import './app-view.css';
import './steer-card.css';

export function WindowCard({ run, request }) {
  const { window: asked, questions: [{ options: [decline] }] } = request, { busy, error, perform } = useAction(), able = canShareWindow();
  const choose = () => perform(() => shareWindow(run.id, { requestId: request.id }));
  const refuse = () => perform(() => api(`/api/runs/${run.id}/respond`, { requestId: request.id, answers: { window: decline.label } }));
  return <div className="command-turn">
    <section className="steer-card" aria-label={`Show ${asked.name}`}>
      <header><MonitorUp aria-hidden="true"/><strong>Let this chat see {asked.name}?</strong></header>
      <p><span>{able ? 'You choose the window. The agent can look at it, not use it, and you can stop at any time.' : 'Open this chat in a browser on the computer where the window is.'}</span></p>
      <footer>{able && <Button type="button" size="sm" disabled={busy} onClick={choose}><MonitorUp aria-hidden="true"/>Choose the window</Button>}<span className="grow"/>
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={refuse}>{decline.label}</Button></footer>
    </section>
    <Problem>{error}</Problem>
  </div>;
}

export function WindowRecord({ request: { window: asked } }) {
  const shown = asked.state === 'shown', Mark = shown ? Check : X;
  return <p className="window-record"><Mark className="drawn" aria-hidden="true" data-tone={shown ? 'good' : undefined}/><span>{shown ? `You showed ${asked.name}` : `${asked.name} was not shown`}</span></p>;
}
