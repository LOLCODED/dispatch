export const delegationBrief = ' Use subagents when the work splits into parts that do not depend on each other, or when finding an answer means reading far more than the answer needs. Do small or step-by-step work yourself: each subagent costs the operator extra tokens. Never let two of them edit the same files. Give each a short plain description; the operator sees it as a sub-chat.';

// Its own model when named, corrected by what the provider reports once it speaks.
function agentModel(run, input) {
  const provider = input?.provider ?? run.execution?.provider, model = input?.model, effort = input?.effort;
  return { ...(provider && { provider }), ...(typeof model === 'string' && model && { model: model.slice(0, 100) }), ...(typeof effort === 'string' && effort && { effort }) };
}

// A compact projection for the open conversation. Tool arguments, prompts and
// results stay in the existing evidence stream.
export function observeSubagent(run, event, redact) {
  if (!event?.id || event.server) return;
  const id = String(event.id);
  const parent = event.parentId && run.subagents?.find(agent => agent.id === event.parentId);
  if (parent && event.phase === 'started') {
    parent.tool = redact(event.name ?? 'Tool').slice(0, 72);
    parent.toolCount++;
  }
  if (!['Task', 'Agent'].includes(event.name) || id.length > 256) return;
  const agents = run.subagents ??= [];
  const agent = agents.find(item => item.id === id);
  if (event.phase === 'started') {
    if (agent && event.agentStatus === 'running') agent.status = 'running';
    if (agent || agents.length >= 64) return;
    const title = redact(event.input?.description || event.input?.subagent_type || 'Subagent').replace(/\s+/g, ' ').slice(0, 140);
    agents.push({ id, title, at: new Date().toISOString(), status: 'running', toolCount: 0,
      ...agentModel(run, event.input),
      ...(event.input?.run_in_background === true && { background: true }), ...(parent && { parentId: parent.id }) });
  } else if (agent && event.phase === 'status') {
    if (event.model) agent.model = event.model;
    if (event.agentStatus) agent.status = event.agentStatus;
    if (event.agentStatus === 'running') agent.background = true;
  } else if (agent && event.phase === 'completed') {
    if (['completed', 'failed', 'stopped'].includes(event.agentStatus)) agent.status = event.agentStatus;
    else if (event.isError) agent.status = 'failed';
    else if (!agent.background) agent.status = 'completed';
  }
}

export function finishSubagents(run) {
  for (const agent of run.subagents ?? []) {
    if (agent.status === 'running' || agent.status === 'waiting') agent.status = 'unknown';
  }
}
