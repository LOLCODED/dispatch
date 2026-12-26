const shell = /^(?:\S*\/)?(?:ba|z|da)?sh -l?c (['"])([\s\S]*)\1$/;
const plainCommand = command => {
  const [, quote, inner] = shell.exec(command) ?? [];
  return inner && !inner.includes(quote) && !inner.includes('\\') ? inner : command;
};

export const stepsOutBrief = ' Your sandbox has no network and guards files outside this folder. When a command needs either (installs, registries, web requests, Git remotes), run it with escalated permissions from the start and say why in one line; someone checks it and it runs. If it is refused, do not work around that.';

// How Codex runs a turn that may ask. Only a step that leaves its sandbox is put to the operator or the review, so
// Ask first starts read-only and neither has network: an open network would let an upload pass unseen.
export function codexPolicy({ approvals = null, fullAccess = false, inspecting = false, asksForTools = false, toolApprovalPolicy }) {
  if (fullAccess) return { sandbox: 'danger-full-access', approvalPolicy: 'never', approvalsReviewer: 'user' };
  if (approvals) return { sandbox: approvals === 'ask' || inspecting ? 'read-only' : 'workspace-write', approvalPolicy: 'on-request', approvalsReviewer: approvals === 'auto' ? 'auto_review' : 'user' };
  return { sandbox: inspecting ? 'read-only' : 'workspace-write', approvalPolicy: asksForTools ? toolApprovalPolicy : 'never', approvalsReviewer: 'user' };
}

export function codexSandboxPolicy({ sandbox }, roots, openTemp) {
  if (sandbox === 'danger-full-access') return { type: 'dangerFullAccess' };
  if (sandbox === 'read-only') return { type: 'readOnly', networkAccess: false };
  return { type: 'workspaceWrite', writableRoots: roots, networkAccess: false, excludeTmpdirEnvVar: !openTemp, excludeSlashTmp: !openTemp };
}

// Codex's own approval requests, in the shape of the permission tool that Claude Code calls.
export function codexRequest(method, params, item) {
  if (method === 'item/commandExecution/requestApproval') return { tool_name: 'Bash', input: { command: plainCommand(params.command ?? item?.command ?? ''), ...(params.reason && { description: params.reason }) } };
  const changes = item?.changes ?? [];
  return { tool_name: 'Edit', input: { paths: params.grantRoot ? [params.grantRoot] : changes.map(change => change.path), diff: changes.map(change => change.diff).filter(Boolean).join('\n'), ...(params.reason && { description: params.reason }) } };
}

export function reviewRefusal({ review, action } = {}) {
  if (review?.status !== 'denied') return null;
  return `Auto review refused ${action?.command ? plainCommand(action.command) : 'a step'}. ${review.rationale ?? ''}`.trim().slice(0, 1000);
}
