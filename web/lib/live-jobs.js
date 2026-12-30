import { useEffect, useMemo, useState } from 'react';
import { appView } from '@/components/run/AppView';
import { jobPagesView } from '@/components/run/JobPage';
import { composerMode } from '@/components/run/RunComposer';
import { chatApps, hasPage, isGoing, orderJobs, servesApp } from '@/lib/jobs.mjs';
import { api, navigate } from '@/lib/workspace';

// What this chat's jobs give Live: apps they serve, and a page for work that goes on or was opened.
export function useLiveJobs(state, runIds) {
  const [opened, onOpened] = useState(null), jobs = state.desktop ? state.jobs ?? [] : [], apps = chatApps(jobs, runIds);
  const pages = orderJobs(jobs.filter(job => runIds.includes(job.runId) && hasPage(job) && (isGoing(job) || job.id === opened)));
  return { apps, pages, opened, onOpened, views: [...(apps.length ? ['app'] : []), ...(pages.length ? ['job'] : [])] };
}

function sayTo({ run, reference, onUpdate, waiting }) {
  // True once the agent has it. Otherwise the words wait in the message box.
  return async (text, images) => {
    const mode = composerMode(run);
    if (waiting || !['followup', 'interrupt'].includes(mode)) return void reference(text);
    const next = await api(`/api/runs/${run.id}/${mode}`, { input: text, ...(images && { images }) });
    onUpdate(next);
    navigate(`/runs/${next.id}`);
    return true;
  };
}

// A new app opens by itself where there is room beside the chat. A job's page waits until someone opens it.
export function useLiveViews({ running, layout, compact, ...chat }) {
  const [app, onApp] = useState(null), { apps, pages, opened, onOpened } = running, newest = apps[0]?.id, say = sayTo(chat);
  const reveal = view => { if (compact) layout.focus(view); else if (layout.full) layout.show(view); else { layout.close('changes'); layout.open(view); } };
  useEffect(() => { if (newest && !compact) reveal('app'); }, [newest]);
  const open = job => { if (servesApp(job)) { onApp(job.id); reveal('app'); } else { onOpened(job.id); reveal('job'); } };
  const close = () => compact ? layout.focus('chat') : layout.close('live');
  const shownJob = layout.isViewing('job') ? (pages.find(job => job.id === opened) ?? pages[0])?.id : null;
  const show = useMemo(() => ({ open, close, opened: shownJob }), [layout, compact, shownJob]);
  return { show, say, views: { app: appView({ runId: chat.run.id, apps, shown: app, onShow: onApp, onSay: say }), job: jobPagesView({ jobs: pages, shown: opened, onShow: onOpened, onSay: say, onChat: text => { chat.reference(text); } }) } };
}
