import { useState } from 'react';
import { FolderBrowser } from '@/components/FolderBrowser';
import { Modal } from '@/components/ui/modal';
import { Notice, NoticeAction, NoticeProgress, Problem } from '@/components/ui/notice';
import { refresh, useDevices, useHere } from '@/lib/devices';
import { useAction } from '@/lib/use-action';
import { api, navigate, useWorkspace } from '@/lib/workspace';

const act = (chat, remote, action, more) => api('/api/devices/repository', { chat, remote, action, ...more });

function ChooseFolder({ name, chat, remote, onClose }) {
  const { state } = useWorkspace(), { busy, error, perform } = useAction();
  const choose = path => perform(async () => { await act(chat, remote, 'use', { path }); refresh(); onClose(); });
  return <Modal title={`Where is ${name}?`} description="Choose the folder that already has this repository." onClose={onClose}>
    <FolderBrowser hosted={state.hosted} disabled={busy} onChoose={choose}/><Problem>{error}</Problem>
  </Modal>;
}

function Offer({ name, copy, onClone, onChoose, busy }) {
  const { said } = useHere();
  const failed = copy?.state === 'failed', kind = failed ? 'problem' : 'caution';
  return <Notice kind={kind} title={failed ? `${name} was not cloned.` : `${name} is not on ${said} yet.`} actions={<>
    <NoticeAction kind={kind} disabled={busy} onClick={onClone}>{failed ? 'Try again' : 'Clone it here'}</NoticeAction>
    <NoticeAction kind={kind} secondary disabled={busy} onClick={onChoose}>I already have it</NoticeAction></>}>
    {failed ? copy.problem : `You can still talk here. Cloning uses the Git sign-in of ${said} and runs nothing from the repository.`}</Notice>;
}

function Added({ name, project, onDismiss }) {
  const { said } = useHere();
  return <Notice kind="result" title={`${name} is on ${said} now.`} onDismiss={onDismiss} actions={<NoticeAction kind="result" secondary onClick={() => navigate(`/admin/projects/${project}`)}>Choose its checks</NoticeAction>}>
    It has no checks or setup commands yet, so nothing in it runs by itself.</Notice>;
}

function Repository({ chat, repository: { name, remote }, copy }) {
  const { said } = useHere(), { busy, error, perform } = useAction(), [choosing, choose] = useState(false), run = action => perform(async () => { await act(chat, remote, action); refresh(); });
  if (copy?.state === 'done') return <Added name={name} project={copy.project} onDismiss={() => run('forget')}/>;
  if (copy?.state === 'cloning') return <Notice kind="note" title={`Cloning ${name} to ${said}.`}><NoticeProgress label={copy.step ?? 'Connecting'} percent={copy.percent}/></Notice>;
  if (!remote) return <Notice kind="caution" title={`${name} is not on ${said}.`}>You can still talk here. It has no address to clone from.</Notice>;
  return <><Offer name={name} copy={copy} busy={busy} onClone={() => run('clone')} onChoose={() => choose(true)}/><Problem>{error}</Problem>
    {choosing && <ChooseFolder name={name} chat={chat} remote={remote} onClose={() => choose(false)}/>}</>;
}

// The repositories of a chat that this computer does not have, each with one click to get it.
export function LocalCopies({ chat }) {
  const { copies } = useDevices(), known = new Map(chat.turns.flatMap(turn => turn.repositories ?? []).map(item => [item.remote ?? item.name, item]));
  const copyOf = item => copies.find(copy => copy.remote === item.remote), missing = new Set(chat.missing.map(item => item.remote ?? item.name));
  const shown = [...known].filter(([key, item]) => missing.has(key) || copyOf(item)).map(([, item]) => item);
  return shown.map(item => <Repository key={item.remote ?? item.name} chat={chat.id} repository={item} copy={copyOf(item)}/>);
}
