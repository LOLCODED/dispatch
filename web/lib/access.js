import { Folder, GitBranch, Hand, Shield, ShieldAlert, ShieldCheck } from 'lucide-react';
import { approvalModes } from '../../src/approval-modes.mjs';
import { api } from '@/lib/workspace';
import { providerName } from '@/lib/providers.mjs';

export const accessChoices = {
  full: ['Full access', 'Never asks', ShieldAlert],
  auto: ['Auto', 'Checks its own steps and stops at risky ones', ShieldCheck],
  ask: ['Ask first', 'Asks before commands and changes', Hand],
};
// Walls around folders. Only a chat, project or device that already has one shows it.
const walls = {
  home: ['Home folder', 'Changes only your home folder. No network', Folder],
  worktrees: ['Worktrees only', 'Changes only its own copy of the project. No network', GitBranch],
};
export const accessLooks = { ...accessChoices, ...walls };
export const accessLook = mode => accessLooks[mode] ?? ['Usual access', '', Shield];

export function accessProblem(mode, provider, contracts) {
  const contract = provider && contracts?.[provider];
  return contract && approvalModes.includes(mode) && !contract.approvals?.includes(mode) ? `${providerName(provider)} can’t do this` : null;
}

export const chatAccessDefault = (project, state) => ['worktrees', 'full'].includes(project?.access) ? project.access : state.accessMode;

// Without network a new project cannot install its packages, so only there it is worth asking.
export const accessIsWalled = state => Object.hasOwn(walls, state.accessMode);

export async function makeAccessDefault(mode, projectId) {
  await api('/api/access', { mode, ...(projectId && { projectId }) });
  window.dispatchEvent(new Event('dispatch-refresh'));
}
