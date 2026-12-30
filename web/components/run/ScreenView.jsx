import { useCallback, useRef, useState } from 'react';
import { MonitorUp, MousePointer2, ScreenShare, Smartphone } from 'lucide-react';
import { IconButton } from '@/components/IconButton';
import { AskAbout } from '@/components/run/AskAbout';
import { JobFoot } from '@/components/run/Jobs';
import { LiveScreen } from '@/components/run/LiveScreen';
import { Button } from '@/components/ui/button';
import { Problem } from '@/components/ui/notice';
import { Popover, PopoverAnchor } from '@/components/ui/popover';
import { SkeletonLines } from '@/components/ui/skeleton';
import { pagePoint } from '@/lib/live-frames.mjs';
import { useAction } from '@/lib/use-action';
import { useEscape } from '@/lib/use-escape';
import { canShareWindow, shareWindow } from '@/lib/window-share';

const againAfterMs = 1500, ring = 0.03;
const ideas = ['Make it bigger', 'Another colour', 'What is this?'];
const uses = { use: ['Yours to use', Smartphone], look: ['Only to look at', ScreenShare], window: ['The agent can only look', ScreenShare] };

// What they saw when they pressed, with a ring around the spot, because the live picture has moved on by the time it is read.
function markedPicture(canvas, { x, y }) {
  const copy = Object.assign(document.createElement('canvas'), { width: canvas.width, height: canvas.height }), pen = copy.getContext('2d'), size = Math.max(14, canvas.width * ring);
  pen.drawImage(canvas, 0, 0);
  for (const [colour, width] of [['#fff', 7], ['#e0245e', 4]]) { pen.beginPath(); pen.arc(x, y, size, 0, Math.PI * 2); pen.strokeStyle = colour; pen.lineWidth = width; pen.stroke(); }
  return { mimeType: 'image/jpeg', data: copy.toDataURL('image/jpeg', 0.85).split(',')[1] };
}

function Spots({ name, onSay, onDone }) {
  const [spot, setSpot] = useState(null), layer = useRef(null);
  const pick = event => {
    const canvas = layer.current.parentElement.querySelector('canvas'), box = canvas.getBoundingClientRect(), at = pagePoint(event, box, canvas);
    setSpot({ ...at, width: canvas.width, height: canvas.height, left: `${at.x / canvas.width * 100}%`, top: `${at.y / canvas.height * 100}%`, picture: markedPicture(canvas, at) });
  };
  const say = text => onSay(`${text}\n\nThis is about the spot at ${spot.x}, ${spot.y} of ${spot.width} × ${spot.height} on “${name}”. The ring in the picture marks it.`, [spot.picture]);
  return <Popover open={Boolean(spot)} onOpenChange={open => { if (!open) setSpot(null); }}>
    <div ref={layer} className="screen-spots" onPointerDown={event => event.stopPropagation()} onClick={pick}>{spot && <PopoverAnchor asChild><i style={{ left: spot.left, top: spot.top }}/></PopoverAnchor>}</div>
    {spot && <AskAbout name="This spot" ideas={ideas} onSay={say} onDone={onDone}/>}
  </Popover>;
}

export function ScreenView({ job, onSay }) {
  const base = `/api/jobs/${job.id}/app`, [live, setLive] = useState(false), [problem, setProblem] = useState(''), [attempt, tryAgain] = useState(0), [pointing, point] = useState(false), [words, Icon] = uses[job.screen];
  const onLive = useCallback((on, error) => { setLive(on); setProblem(on ? '' : error?.message ?? ''); if (!on) setTimeout(() => tryAgain(count => count + 1), againAfterMs); }, []);
  useEscape(pointing, () => point(false));
  return <section className="app-view" aria-label={job.name}>
    <div className="live-chrome"><span className="live-url"><Icon size={13} aria-hidden="true"/><span>{words}</span></span>
      <IconButton label="Point at something" icon={MousePointer2} aria-pressed={pointing} disabled={!live} onClick={() => point(!pointing)}/></div>
    <div className="app-stage screen-stage" data-streaming={live || undefined}>
      {!live && (problem ? <Problem>{problem}</Problem> : <SkeletonLines className="app-waiting" label="Waiting for the first picture"/>)}
      <LiveScreen key={attempt} base={base} held={live && job.screen === 'use' && !pointing} onLive={onLive} label={`${job.name}, live`}>{pointing && live && <Spots name={job.name} onSay={onSay} onDone={() => point(false)}/>}</LiveScreen>
    </div>
    <JobFoot job={job}/>
  </section>;
}

export function AddWindow({ runId }) {
  const { busy, error, perform } = useAction();
  if (!runId || !canShareWindow()) return null;
  return <><Button size="sm" variant="ghost" disabled={busy} title="Let this chat see a window of this computer" onClick={() => perform(() => shareWindow(runId, { name: 'A window' }))}><MonitorUp aria-hidden="true"/>Show a window</Button><Problem>{error}</Problem></>;
}
