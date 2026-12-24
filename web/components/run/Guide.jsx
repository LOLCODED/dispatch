import { useState, useSyncExternalStore } from 'react';
import { ArrowLeft, ArrowUpRight, BookOpen, FileDown, FileCode2, LoaderCircle, Trash2, Undo2 } from 'lucide-react';
import { IconButton } from '@/components/IconButton';
import { Select } from '@/components/Select';
import { Button } from '@/components/ui/button';
import { Notice, NoticeAction, Problem } from '@/components/ui/notice';
import { artifactUrl } from '@/components/run/Artifacts';
import { useAction } from '@/lib/use-action';
import { api } from '@/lib/workspace';
import { isRemoved, latestGuides } from '@/lib/guides.mjs';
import './guide.css';

// A guide may sit in an earlier turn, which is not loaded again when it is removed, so the change is kept here too.
let changes = {};
const listeners = new Set(), listen = heard => { listeners.add(heard); return () => listeners.delete(heard); };
const useChanges = () => useSyncExternalStore(listen, () => changes);
export const useChatGuides = turns => latestGuides(turns, useChanges());
async function toggleRemoved(runId, key) {
  const { removed } = await api(`/api/runs/${runId}/guides/${key}/remove`, {});
  changes = { ...changes, [key]: removed }; listeners.forEach(heard => heard());
}

async function savePdf(url, title) {
  const response = await fetch(`${url}?pdf`);
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? 'The PDF could not be made.');
  const link = document.createElement('a'), file = URL.createObjectURL(await response.blob());
  Object.assign(link, { href: file, download: `${title}.pdf` }); link.click();
  setTimeout(() => URL.revokeObjectURL(file), 10_000);
}

function Downloads({ url, title, onError }) {
  const [busy, setBusy] = useState(false);
  const pdf = async () => { setBusy(true); onError(''); try { await savePdf(url, title); } catch (failure) { onError(failure.message); } setBusy(false); };
  return <>
    <IconButton type="button" label="Open in a new tab" icon={ArrowUpRight} href={`${url}?page`} target="_blank" rel="noopener"/>
    <Button size="sm" variant="outline" asChild><a href={`${url}?download`} download title="One file that stays clickable, also offline"><FileCode2 aria-hidden="true"/>HTML</a></Button>
    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={pdf} title="Pages to print or attach, with a picture of each step">{busy ? <LoaderCircle className="guide-busy" aria-hidden="true"/> : <FileDown aria-hidden="true"/>}PDF</Button>
  </>;
}

export function GuideTile({ guides, chosen, onChoose, onBack, full }) {
  const [error, setError] = useState(''), current = guides.find(({ artifact }) => artifact.guide.key === chosen) ?? guides[0];
  if (!current) return null;
  const { runId, artifact } = current, { guide } = artifact, url = artifactUrl(runId, artifact);
  return <section className="guide-view" aria-label={guide.title}>
    <div className="guide-bar">
      {full && <Button type="button" size="sm" variant="ghost" onClick={onBack}><ArrowLeft aria-hidden="true"/>Chat</Button>}
      {guides.length > 1 ? <Select aria-label="Guide" value={guide.key} onChange={event => onChoose(event.target.value)}>{guides.map(item => <option key={item.artifact.guide.key} value={item.artifact.guide.key}>{item.artifact.guide.title}</option>)}</Select> : <strong>{guide.title}</strong>}
      <Downloads key={artifact.id} url={url} title={guide.title} onError={setError}/>
    </div>
    <Problem>{error}</Problem>
    <iframe key={artifact.id} title={guide.title} sandbox="allow-scripts" src={`${url}?page`}/>
  </section>;
}

// The guide's place in the conversation. Removing one is a click, and so is taking that back.
export function GuideCard({ runId, artifact, onOpen }) {
  const { guide } = artifact, { error, perform } = useAction(), changed = useChanges(), toggle = () => perform(() => toggleRemoved(runId, guide.key));
  if (isRemoved(guide, changed)) return <Notice kind="note" title={`Removed “${guide.title}”.`} actions={<NoticeAction kind="note" onClick={toggle}><Undo2 aria-hidden="true"/>Undo</NoticeAction>}/>;
  const open = <><BookOpen aria-hidden="true"/><span><strong>{guide.title}</strong><small>{guide.version > 1 ? `Guide · updated ${guide.version - 1}×` : 'Guide'}</small></span></>;
  return <div className="guide-card">
    <Button variant="ghost" className="guide-open" {...(onOpen ? { type: 'button', onClick: () => onOpen(guide.key) } : { asChild: true })}>{onOpen ? open : <a href={`${artifactUrl(runId, artifact)}?page`} target="_blank" rel="noopener">{open}</a>}</Button>
    {onOpen && <IconButton type="button" size="icon-sm" label="Remove this guide" icon={Trash2} onClick={toggle}/>}
    <Problem>{error}</Problem>
  </div>;
}
