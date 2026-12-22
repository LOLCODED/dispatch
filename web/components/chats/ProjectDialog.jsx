import { useEffect, useState } from 'react';
import { GitBranch } from 'lucide-react';
import { SearchSelect } from '@/components/SearchSelect';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { createProject, onOpenProject, updateProject } from '@/lib/chat-list';
import { preferenceNow } from '@/lib/server-preferences';
import { useWorkspace } from '@/lib/workspace';
import { ticketReference } from '../../../src/chat-tickets.mjs';

const filing = (ticket, projectIds) => ticket ? `Chats that mention ${ticket} are filed here, whichever repositories they change.`
  : projectIds.length ? 'Chats that change these repositories are filed here.' : 'Only chats you start or move here are filed here.';

function ProjectForm({ draft, onClose }) {
  const { state } = useWorkspace(), [name, setName] = useState(draft.name ?? ''), [projectIds, setProjectIds] = useState(draft.projectIds ?? []);
  const repositories = state.projects.filter(project => project.id !== state.homeProjectId), ticket = ticketReference(name) ?? draft.ticket;
  const save = event => {
    event.preventDefault();
    if (!name.trim()) return;
    const values = { name: name.trim(), projectIds, ...(ticket && { ticket }) };
    if (draft.id) updateProject(draft.id, values);
    else {
      const group = createProject(values);
      draft.onCreated?.(group);
    }
    onClose();
  };
  return <form id="project-form" className="grid gap-4" onSubmit={save}>
    <label className="grid gap-1.5 font-medium">Name<Input autoFocus value={name} maxLength={56} placeholder="Music or AB#1234" onChange={event => setName(event.target.value)}/></label>
    <div className="grid gap-1.5"><span className="font-medium">Repositories</span>
      <SearchSelect multiple aria-label="Repositories" icon={GitBranch} searchLabel="Find repository" placeholder="None" value={projectIds} onChange={event => setProjectIds(event.target.value)}
        options={repositories.map(({ id, name: label }) => ({ value: id, label }))}/></div>
    <p className="muted">{filing(ticket, projectIds)}</p>
  </form>;
}

export function ProjectDialog() {
  const [draft, open] = useState(null), close = () => open(null);
  useEffect(() => onOpenProject(detail => open(detail.id ? preferenceNow('desktop.workspaces').find(group => group.id === detail.id) ?? null : detail)), []);
  if (!draft) return null;
  return <Modal title={draft.id ? 'Project' : 'New project'} onClose={close} footer={<><Button variant="ghost" onClick={close}>Cancel</Button><Button type="submit" form="project-form">{draft.id ? 'Save' : 'Create'}</Button></>}>
    <ProjectForm draft={draft} onClose={close}/>
  </Modal>;
}
