import { toolLabel } from './tool-label.mjs';
import { askOperator } from './approvals.mjs';
import { approvalModes } from './approval-modes.mjs';
import { isAbsolute, relative, resolve, sep } from 'node:path';

const approve = 'Allow', decline = 'Not now';
const once = 'Allow once', always = 'Always in this profile', refuse = 'Deny';
// Worktree access promises that these stay inside the task, so they are never offered for approval.
const nativeReads = ['Read', 'Grep', 'Glob', 'NotebookRead', 'LS'];
const pathFields = { Write: 'file_path', Edit: 'file_path', MultiEdit: 'file_path', NotebookEdit: 'notebook_path' };
// Git metadata and agent settings can change isolation or the agent's own permissions, so they always need the operator.
const alwaysAsk = ['.git', '.claude'];

const allow = input => ({ behavior: 'allow', updatedInput: input });
const deny = message => ({ behavior: 'deny', message });

export function writeTarget(run, args) {
  const field = pathFields[args?.tool_name], path = field && args.input?.[field];
  if (typeof path !== 'string' || !path.trim()) return null;
  const target = resolve(run.workspace, path);
  const roots = [run.workspace, ...(run.linked ?? []).map(member => member.workspace)];
  const root = roots.find(item => { const inner = relative(item, target); return inner && !inner.startsWith('..') && !isAbsolute(inner); });
  return root ? { path: target, inner: relative(root, target) } : null;
}

export function sandboxedShell(run, args) {
  if (!['home', 'worktrees'].includes(run.access)) return deny('dispatch only approves commands that run inside the sandbox.');
  if (args.input?.dangerouslyDisableSandbox === true) return deny('dispatch keeps every command in the sandbox. Run it without dangerouslyDisableSandbox; if it cannot work there, tell the operator what it needs (for example network access, which dispatch_settings can request as repository.network) instead of retrying.');
  return allow(args.input);
}

export const needsOperator = ({ inner }) => inner.split(sep).some(part => alwaysAsk.includes(part));

// Answers Claude Code's permission prompts for a run. Shell commands pass while the OS sandbox contains them: Claude Code
// also asks about commands it cannot parse (inline variables, compound commands), and refusing those only made agents rephrase in a loop.
// Plugin and other tools run outside that sandbox, so the operator allows each one once or for the whole profile.
// File writes pass inside the task's worktrees, when the repository allows sensitive files or the operator approves the path.
export class SensitiveWrites {
  constructor(live) { this.live = live; this.waiting = new WeakMap(); }

  // Claude can request several tools at once, while a run holds one open question.
  call(run, args, options) {
    const next = (this.waiting.get(run) ?? Promise.resolve()).then(() => this.decide(run, args, options));
    this.waiting.set(run, next.catch(() => {}));
    return next;
  }

  async decide(run, args, { signal } = {}) {
    const access = this.live.runAccess?.(run) ?? run.access;
    if (approvalModes.includes(access)) return askOperator(this.live, run, args, signal);
    if (args?.tool_name === 'Bash') return sandboxedShell({ ...run, access }, args);
    if (this.approvable(args?.tool_name)) return this.tool(run, args, signal);
    const target = writeTarget(run, args);
    if (!target) return deny('dispatch only approves file edits inside this task\'s worktrees; nobody can approve anything else during a run.');
    if ((run.sensitiveApprovals ?? []).includes(target.path)) return allow(args.input);
    if (run.project?.allowSensitiveFiles === true && !needsOperator(target)) return allow(args.input);
    const answer = await this.approval(run, target, signal);
    if (answer !== approve) return deny(`The operator did not allow writing ${target.inner}. Do not try another way to write it; continue without it or explain why it is needed.`);
    run.sensitiveApprovals = [...(run.sensitiveApprovals ?? []), target.path]; this.live.engine.store.save();
    return allow(args.input);
  }

  approvable(tool) { return typeof tool === 'string' && tool.length > 0 && !pathFields[tool] && !nativeReads.includes(tool); }

  async tool(run, args, signal) {
    const name = args.tool_name;
    if (this.live.toolApprovals?.includes(name)) return allow(args.input);
    const { answers } = await this.live.interactions.request(run, { kind: 'question', source: 'tool', questions: [{ id: 'tool', header: 'Tool access',
      question: `Allow ${toolLabel(name)}? It runs outside the sandbox with your account.\n${JSON.stringify(args.input ?? {}).slice(0, 600)}`,
      options: [{ label: once, description: 'Run this request only.' }, ...(run.remote ? [] : [{ label: always, description: 'Stop asking about this tool in every chat and task.' }]), { label: refuse, description: 'Keep working without it.' }] }] }, signal);
    const answer = answers?.tool?.answers?.[0];
    if (answer === always && !run.remote) this.live.setToolApprovals([...(this.live.toolApprovals ?? []), name]);
    return answer === once || answer === always && !run.remote ? allow(args.input) : deny(`The operator did not allow ${toolLabel(name)}. Continue without it, or explain why it is needed.`);
  }

  async approval(run, target, signal) {
    const { answers } = await this.live.interactions.request(run, { kind: 'question', source: 'tool', questions: [{ id: 'sensitive-file', header: 'Sensitive file',
      question: `The agent wants to write ${target.inner}, which Claude Code treats as a sensitive file. Allow it for this run?`,
      options: [{ label: approve, description: `Let the agent write ${target.inner} in this run's worktree.` }, { label: decline, description: 'Keep working without it.' }] }] }, signal);
    return answers?.['sensitive-file']?.answers?.[0] ?? null;
  }
}
