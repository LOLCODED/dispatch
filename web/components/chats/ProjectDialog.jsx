import { useEffect, useState } from 'react';
import { LayoutGroup } from 'motion/react';
import { SearchInput } from '@/components/ListControls';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Piece, PieceTray } from '@/components/ui/piece';
import { createProject, onOpenProject, updateProject } from '@/lib/chat-list';
import { preferenceNow } from '@/lib/server-preferences';
import { useWorkspace } from '@/lib/workspace';
import { ticketReference } from '../../../src/chat-tickets.mjs';

const searchFrom = 13;
const filing = (ticket, projectIds) => ticket ? `Chats that mention ${ticket} are filed here, whichever repositories they change.`
  : projectIds.length ? 'Chats that change these repositories are filed here.' : 'Only chats you start or move here are filed here.';

function LoosePieces({ repositories, onPick }) {
  const [query, setQuery] = useState(''), found = repositories.filter(({ name }) => name.toLowerCase().includes(query.trim().toLowerCase()));
  if (!repositories.length) return null;
  return <div className="project-loose">
    {(repositories.length >= searchFrom || query) && <SearchInput value={query} onChange={setQuery} label="Find repository" placeholder="Find repository…"/>}
    <PieceTray label="Other repositories">{found.map(({ id, name }) => <Piece key={id} id={id} placed={false} onClick={() => onPick(id)}>{name}</Piece>)}</PieceTray>
    {!found.length && <p className="muted">No repository matches.</p>}
  </div>;
}

function ProjectForm({ draft, onClose }) {
  const { state } = useWorkspace(), [name, setName] = useState(draft.name ?? ''), [projectIds, setProjectIds] = useState(draft.projectIds ?? []);
  const repositories = state.projects.filter(project => project.id !== state.homeProjectId), ticket = ticketReference(name) ?? draft.ticket;
  const chosen = projectIds.flatMap(id => repositories.find(project => project.id === id) ?? []), suggested = chosen.map(project => project.name).join(' + ').slice(0, 56);
  const save = event => {
    event.preventDefault();
    const finalName = name.trim() || suggested;
    if (!finalName) return;
    const values = { name: finalName, projectIds, ...(ticket && { ticket }) };
    if (draft.id) updateProject(draft.id, values);
    else {
      const group = createProject(values);
      draft.onCreated?.(group);
    }
    onClose();
  };
  return <form id="project-form" className="project-builder" onSubmit={save}>
    <LayoutGroup>
      <div className="project-board">
        <input autoFocus aria-label="Name" value={name} maxLength={56} placeholder={suggested || 'Music, or AB#1234'} onChange={event => setName(event.target.value)}/>
        {chosen.length ? <PieceTray label="In this project" joined>{chosen.map(({ id, name: label }) => <Piece key={id} id={id} placed onClick={() => setProjectIds(projectIds.filter(item => item !== id))}>{label}</Piece>)}</PieceTray>
          : <p className="project-slot">{repositories.length ? 'Click a repository to fit it in' : 'No repositories saved yet'}</p>}
      </div>
      <LoosePieces repositories={repositories.filter(project => !projectIds.includes(project.id))} onPick={id => setProjectIds([...projectIds, id])}/>
    </LayoutGroup>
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
