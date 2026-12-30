import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { AppWindow, ArrowUpRight, FileText, Globe, MousePointer2, RotateCw, Smartphone, Square, Undo2 } from 'lucide-react';
import { IconButton } from '@/components/IconButton';
import { JobLog, useJobAction } from '@/components/run/Jobs';
import { LiveScreen } from '@/components/run/LiveScreen';
import { composerMode } from '@/components/run/RunComposer';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Problem } from '@/components/ui/notice';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { SkeletonLines } from '@/components/ui/skeleton';
import { describeElement, partName, percentBox, pointedMessage } from '@/lib/page-edit.mjs';
import { useAction } from '@/lib/use-action';
import { api, navigate } from '@/lib/workspace';
import './app-view.css';

const phone = { width: 390, height: 844 }, sizeAfterMs = 150, partsEveryMs = 1000, againAfterMs = 1500;
const ideas = ['Make it bigger', 'Another colour', 'Remove it'];

function useStageSize(stage, base, slim, live) {
  useEffect(() => {
    if (!live) return;
    let timer;
    const fit = () => { const { clientWidth: width, clientHeight: height } = stage.current; if (width && height) api(`${base}/control`, { size: slim ? phone : { width, height } }).catch(() => {}); };
    const watch = new ResizeObserver(() => { clearTimeout(timer); timer = setTimeout(fit, sizeAfterMs); });
    watch.observe(stage.current);
    return () => { watch.disconnect(); clearTimeout(timer); };
  }, [stage, base, slim, live]);
}

// The page may move while someone points, so its parts are read again until one is picked.
function useParts(base, reading) {
  const [parts, setParts] = useState(null);
  useEffect(() => {
    if (!reading) return;
    const stop = new AbortController();
    let timer;
    const read = () => api(`${base}/parts`, {}, stop.signal).then(setParts, () => {}).finally(() => { if (!stop.signal.aborted) timer = setTimeout(read, partsEveryMs); });
    read();
    return () => { stop.abort(); clearTimeout(timer); };
  }, [base, reading]);
  return parts;
}

// Escape ends pointing wherever the focus is. Without this it would pause the agent.
function useEscape(active, onEscape) {
  const escape = useEffectEvent(onEscape);
  useEffect(() => {
    if (!active) return;
    const key = event => { if (event.key !== 'Escape') return; event.preventDefault(); event.stopImmediatePropagation(); escape(); };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [active]);
}

function AskAbout({ element, url, onSay, onDone }) {
  const [words, setWords] = useState(''), { busy, error, perform } = useAction();
  const say = text => text.trim() && perform(async () => { await onSay(pointedMessage(text, element, url)); onDone(); });
  return <PopoverContent className="app-ask" aria-label={`Change ${partName(element)}`}>
    <strong>{partName(element)}</strong>
    <form onSubmit={event => { event.preventDefault(); say(words); }}>
      <Input autoFocus aria-label="What should change?" placeholder="What should change?" value={words} maxLength={2000} onChange={event => setWords(event.target.value)}/>
      <IconButton type="submit" variant="default" label="Send" icon={ArrowUpRight} disabled={busy || !words.trim()}/>
    </form>
    <div className="app-ideas">{ideas.map(idea => <Button key={idea} type="button" size="sm" variant="outline" disabled={busy} onClick={() => say(idea)}>{idea}</Button>)}</div>
    <Problem>{error}</Problem>
  </PopoverContent>;
}

function Parts({ parts, picked, onPick, onSay, onDone }) {
  return <Popover open={Boolean(picked)} onOpenChange={open => { if (!open) onPick(null); }}>
    <div className="app-parts">{parts.elements.map((element, index) => {
      const chosen = picked?.selector === element.selector, part = <Button key={index} variant="ghost" className={`page-element ${chosen ? 'is-picked' : ''}`} style={percentBox(element.box, parts.size)} data-label={partName(element)} aria-label={describeElement(element)} onClick={() => onPick(element)}/>;
      return chosen ? <PopoverAnchor key={index} asChild>{part}</PopoverAnchor> : part;
    })}</div>
    {picked && <AskAbout element={picked} url={parts.url} onSay={onSay} onDone={onDone}/>}
  </Popover>;
}

function AppBar({ job, base, slim, onSlim, pointing, onPoint }) {
  const press = type => () => api(`${base}/control`, { events: [{ type }] }).catch(() => {});
  return <div className="live-chrome">
    <IconButton label="Back" icon={Undo2} onClick={press('back')}/>
    <IconButton label="Reload" icon={RotateCw} onClick={press('reload')}/>
    <span className="live-url"><Globe size={11} aria-hidden="true"/><span>{new URL(job.url).host}</span></span>
    <IconButton label="Phone size" icon={Smartphone} aria-pressed={slim} onClick={() => onSlim(!slim)}/>
    <IconButton label="Point at something to change" icon={MousePointer2} aria-pressed={pointing} onClick={() => onPoint(!pointing)}/>
  </div>;
}

function AppFoot({ job }) {
  const [open, setOpen] = useState(false), { busy, error, act } = useJobAction(job);
  return <footer className="app-foot">
    <div><i className="work-live" aria-hidden="true"/><span>{job.name}</span>
      <IconButton size="icon-sm" label={open ? 'Hide the log' : 'Show the log'} icon={FileText} aria-expanded={open} onClick={() => setOpen(!open)}/>
      <IconButton size="icon-sm" label={`Stop ${job.name}`} icon={Square} disabled={busy} onClick={() => act('stop')}/></div>
    {open && <JobLog job={job}/>}
    <Problem>{error}</Problem>
  </footer>;
}

function App({ job, onSay }) {
  const base = `/api/jobs/${job.id}/app`, stage = useRef(null);
  const [live, setLive] = useState(false), [problem, setProblem] = useState(''), [attempt, tryAgain] = useState(0);
  const [slim, setSlim] = useState(false), [pointing, point] = useState(false), [picked, pick] = useState(null);
  const parts = useParts(base, live && pointing && !picked);
  useStageSize(stage, base, slim, live);
  const onLive = useCallback((on, error) => { setLive(on); setProblem(on ? '' : error?.message ?? ''); if (!on) setTimeout(() => tryAgain(count => count + 1), againAfterMs); }, []);
  const stopPointing = () => { point(false); pick(null); };
  useEscape(pointing, () => picked ? pick(null) : stopPointing());
  return <section className="app-view" aria-label={job.name}>
    <AppBar job={job} base={base} slim={slim} onSlim={setSlim} pointing={pointing} onPoint={on => on ? point(true) : stopPointing()}/>
    <div ref={stage} className="app-stage" data-streaming={live || undefined} data-slim={slim || undefined}>
      {!live && (problem ? <Problem>{problem}</Problem> : <SkeletonLines className="app-waiting" label="Opening the app"/>)}
      <LiveScreen key={attempt} base={base} held={live} onLive={onLive} label={`${job.name}, live`}>
        {pointing && parts && <Parts parts={parts} picked={picked} onPick={pick} onSay={onSay} onDone={stopPointing}/>}
      </LiveScreen>
    </div>
    <AppFoot job={job}/>
  </section>;
}

export function AppView({ apps, shown, onShow, onSay }) {
  const job = apps.find(item => item.id === shown) ?? apps[0];
  if (!job) return null;
  return <div className="app-views">
    {apps.length > 1 && <div className="app-names" role="group" aria-label="Running apps">{apps.map(item => <Button key={item.id} size="sm" variant={item === job ? 'secondary' : 'ghost'} aria-pressed={item === job} onClick={() => onShow(item.id)}>{item.name}</Button>)}</div>}
    <App key={job.id} job={job} onSay={onSay}/>
  </div>;
}

// Apps that jobs of this chat serve. A new one opens by itself where there is room beside the chat.
export function useApps({ run, apps, layout, compact, reference, onUpdate, waiting }) {
  const [shown, onShow] = useState(null), newest = apps[0]?.id;
  const beside = () => { layout.close('changes'); layout.open('app'); };
  useEffect(() => { if (newest && !compact) beside(); }, [newest]);
  const open = id => { onShow(id); if (compact) layout.focus('app'); else if (layout.full) layout.show('app'); else beside(); };
  const say = async text => {
    const mode = composerMode(run);
    if (waiting || !['followup', 'interrupt'].includes(mode)) return reference(text);
    const next = await api(`/api/runs/${run.id}/${mode}`, { input: text });
    onUpdate(next);
    navigate(`/runs/${next.id}`);
  };
  return { open, view: { title: 'App', icon: AppWindow, live: true, render: () => <AppView apps={apps} shown={shown} onShow={onShow} onSay={say}/> } };
}
