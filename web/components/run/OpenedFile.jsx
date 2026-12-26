import { SkeletonLines } from '@/components/ui/skeleton';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { ArrowLeft, ArrowUpRight, Download, FileCode2, FileDown, LoaderCircle } from 'lucide-react';
import { IconButton } from '@/components/IconButton';
import { AgentText } from '@/components/AgentText';
import { Button } from '@/components/ui/button';
import { Problem } from '@/components/ui/notice';
import { artifactUrl } from '@/components/run/Artifacts';
import { CodeLines, useFileText } from '@/components/run/CodeLines';
import { cardKind, fileTitle } from '@/components/run/FileCard';
import { SharePage } from '@/components/run/SharePage';
import { savePdf } from '@/lib/guide-actions';
import { openFrom } from '@/lib/open-from';

function DocumentText({ src }) {
  const text = useFileText(src, 'This document is no longer kept.');
  return <div className="opened-document" tabIndex={0}>{text === null ? <SkeletonLines label="Opening the document" lines={10}/> : <AgentText results={false}>{text}</AgentText>}</div>;
}
const GuidePage = ({ src, artifact }) => <iframe title={artifact.guide.title} sandbox="allow-scripts" src={`${src}?page`}/>;

function GuideActions({ src, title, onError }) {
  const [busy, setBusy] = useState(false);
  const pdf = async () => { setBusy(true); onError(''); try { await savePdf(src, title); } catch (failure) { onError(failure.message); } setBusy(false); };
  return <>
    <IconButton type="button" label="Open in a new tab" icon={ArrowUpRight} href={`${src}?page`} target="_blank" rel="noopener"/>
    <Button size="sm" variant="outline" asChild><a href={`${src}?download`} download title="One file that stays clickable, also offline"><FileCode2 aria-hidden="true"/>HTML</a></Button>
    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={pdf} title="Pages to print or attach, with a picture of each step">{busy ? <LoaderCircle className="file-busy" aria-hidden="true"/> : <FileDown aria-hidden="true"/>}PDF</Button>
  </>;
}
const DownloadAction = ({ src }) => <IconButton type="button" label="Download" icon={Download} href={src} download/>;

const kinds = {
  guide: { Body: GuidePage, Actions: GuideActions },
  document: { Body: DocumentText, Actions: DownloadAction },
  code: { Body: CodeLines, Actions: DownloadAction },
};

// Covers the conversation, which stays as it was underneath: same place, same draft.
export function OpenedFile({ runId, artifact, waiting, onBack }) {
  const [error, setError] = useState(''), back = useRef(null), cover = useRef(null), src = artifactUrl(runId, artifact), title = fileTitle(artifact), { Body, Actions } = kinds[cardKind(artifact)];
  const leave = useEffectEvent(event => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); onBack(); } });
  useEffect(() => {
    const from = document.activeElement; openFrom(cover.current, from); back.current?.focus();
    window.addEventListener('keydown', leave);
    return () => { window.removeEventListener('keydown', leave); requestAnimationFrame(() => from?.isConnected && from.focus()); };
  }, []);
  return <section ref={cover} className="opened-file" aria-label={title}>
    <div className="opened-bar">
      <Button ref={back} type="button" size="sm" variant="ghost" onClick={onBack}><ArrowLeft aria-hidden="true"/>Back to chat{waiting && <i className="opened-waiting" role="img" aria-label="The chat is waiting for your answer" title="The chat is waiting for your answer"/>}</Button>
      <strong>{title}</strong>
      {artifact.guide && <SharePage title={title} onShare={onBack}/>}
      <Actions src={src} title={title} onError={setError}/>
    </div>
    <Problem>{error}</Problem>
    <Body key={artifact.id} src={src} artifact={artifact}/>
  </section>;
}
