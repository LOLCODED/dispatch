const work = new Set(['tool.call', 'browser.step', 'files']);
export const startsSubChat = step => step.kind === 'tool.call' && ['Agent', 'Task'].includes(step.name);

// One helper's side of a run: what it was asked, and what it said and did in order.
export function subChat(steps, id) {
  const failed = new Set(steps.filter(step => step.kind === 'tool.result' && step.isError).map(step => step.callId)), parts = [];
  for (const step of steps.filter(step => step.parentId === id)) {
    if (step.kind === 'agent.message') parts.push({ key: step.id, text: step.text });
    else if (work.has(step.kind)) {
      if (!parts.at(-1)?.steps) parts.push({ key: step.id, steps: [] });
      parts.at(-1).steps.push(failed.has(step.callId) ? { ...step, failed: true } : step);
    }
  }
  return { task: steps.find(step => startsSubChat(step) && step.callId === id)?.input?.prompt ?? null, parts };
}

const underWay = new Set(['running', 'waiting']), wentWrong = new Set(['failed', 'unknown']);

export function subChatSummary(agents) {
  const done = agents.filter(agent => agent.status === 'completed').length, total = agents.length;
  return { live: agents.some(agent => underWay.has(agent.status)), troubles: agents.filter(agent => wentWrong.has(agent.status)), text: done === total ? `${total} sub-chats, all done` : `${done} of ${total} sub-chats done` };
}
