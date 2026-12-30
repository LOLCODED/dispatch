import { ArrowUpRight, BookOpen, ChevronRight, FileCode2, FilePenLine, FileText, Trash2 } from 'lucide-react';
import { IconButton } from '@/components/IconButton';
import { Button } from '@/components/ui/button';
import { Problem } from '@/components/ui/notice';
import { artifactUrl } from '@/components/run/Artifacts';
import { useAction } from '@/lib/use-action';
import { toggleRemoved, useGuideChanges } from '@/lib/guide-actions';
import { isRemoved } from '@/lib/guides.mjs';
import { changeStatus } from '@/lib/changing.mjs';
import { useChangingFile } from '@/lib/use-changing-file';
import { useOpenFile } from '@/lib/open-file';
import { shownKind } from '@/lib/shown.mjs';
import './file-card.css';

const looks = {
  guide: { icon: BookOpen, detail: ({ guide }) => `${guide.label ?? 'Guide'}${guide.version > 1 ? ` · updated ${guide.version - 1}×` : ''}`, view: '?page' },
  document: { icon: FileText, detail: ({ caption, name }) => caption && `${caption}.md` !== name ? caption : 'Document', view: '?inline' },
  code: { icon: FileCode2, detail: ({ caption }) => caption || 'Code', view: '?inline' },
  changing: { icon: FilePenLine, detail: ({ caption }) => caption || 'A file the agent changes', view: '?inline' },
};
export const cardKind = artifact => artifact.guide ? 'guide' : artifact.live ? 'changing' : shownKind(artifact);
export const fileTitle = artifact => artifact.guide?.title ?? artifact.name;
export const fileIcon = artifact => looks[cardKind(artifact)].icon;

// Anything too big to read inside the conversation: one line in the chat that opens over it.
export function FileCard({ runId, artifact, children }) {
  const open = useOpenFile(), { icon: Icon, detail, view } = looks[cardKind(artifact)], title = fileTitle(artifact);
  const Go = open ? ChevronRight : ArrowUpRight, label = <><Icon aria-hidden="true"/><span><strong>{title}</strong><small>{detail(artifact)}</small></span><Go className="file-go" aria-hidden="true"/></>;
  return <article className="file-card" aria-label={title}>
    {open ? <Button type="button" variant="ghost" className="file-open" onClick={() => open({ runId, artifact })}>{label}</Button>
      : <Button variant="ghost" className="file-open" asChild><a href={artifactUrl(runId, artifact) + view} target="_blank" rel="noopener">{label}</a></Button>}
    {children}
  </article>;
}

// Another device has only a copy from before the changes, so there it says where to look instead of opening that.
export function ChangingCard({ runId, artifact }) {
  const here = typeof artifact.live === 'object', { view } = useChangingFile(runId, artifact.id, here);
  if (!here) return <p className="file-removed">{artifact.name} can be followed on the device this chat runs on.</p>;
  return <FileCard runId={runId} artifact={{ ...artifact, caption: changeStatus(view) }}/>;
}

export function GuideCard({ runId, artifact }) {
  const { guide } = artifact, { error, perform } = useAction(), changes = useGuideChanges(), toggle = () => perform(() => toggleRemoved(runId, guide.key));
  if (isRemoved(guide, changes)) return <p className="file-removed">Removed “{guide.title}”. <Button type="button" size="sm" variant="ghost" onClick={toggle}>Undo</Button><Problem>{error}</Problem></p>;
  return <><FileCard runId={runId} artifact={artifact}><IconButton type="button" label="Remove this document" icon={Trash2} onClick={toggle}/></FileCard><Problem>{error}</Problem></>;
}
