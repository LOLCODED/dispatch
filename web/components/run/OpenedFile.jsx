import { SkeletonLines } from '@/components/ui/skeleton';
import { useState } from 'react';
import { ArrowUpRight, Download, FileCode2, FileDown, LoaderCircle } from 'lucide-react';
import { IconButton } from '@/components/IconButton';
import { AgentText } from '@/components/AgentText';
import { Button } from '@/components/ui/button';
import { Problem } from '@/components/ui/notice';
import { artifactUrl } from '@/components/run/Artifacts';
import { ChangingFile } from '@/components/run/ChangingFile';
import { CodeLines, useFileText } from '@/components/run/CodeLines';
import { cardKind, fileTitle } from '@/components/run/FileCard';
import { OpenedCover } from '@/components/run/OpenedCover';
import { savePdf } from '@/lib/guide-actions';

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

function KeptFile({ runId, artifact, ...cover }) {
  const [error, setError] = useState(''), src = artifactUrl(runId, artifact), title = fileTitle(artifact), { Body, Actions } = kinds[cardKind(artifact)];
  return <OpenedCover {...cover} title={title} actions={<Actions src={src} title={title} onError={setError}/>}>
    <Problem>{error}</Problem>
    <Body key={artifact.id} src={src} artifact={artifact}/>
  </OpenedCover>;
}

export function OpenedFile({ onSay, ...file }) {
  return file.artifact.live ? <ChangingFile key={file.artifact.id} {...file} onSay={onSay}/> : <KeptFile {...file}/>;
}
