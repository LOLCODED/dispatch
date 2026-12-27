const bookkeeping = new Set(['tool.result', 'check.start', 'agent.message', 'status', 'turn.start', 'turn.end', 'patch', 'message', 'question', 'answer']);
const ownerCommand = /(?:^|__)dispatch_command$/, interrupts = /(?:^|__)dispatch_(?:command|show|guide)$/;
const mostMarks = 200;

export const startsSubChat = step => step.kind === 'tool.call' && ['Agent', 'Task'].includes(step.name);
// One thing the agent did, as opposed to what it said, what a sub-chat did, or a command that has its own card.
export const isWork = step => !bookkeeping.has(step.kind) && !step.parentId && !startsSubChat(step) && !ownerCommand.test(step.name ?? '');
const parts = step => !step.parentId && (['message', 'question'].includes(step.kind) || step.kind === 'tool.call' && interrupts.test(step.name ?? ''));

// Where a turn's work sits between its messages, so a long chat can place it without loading every step.
export function markWork({ marks = [], parted = true } = {}, step) {
  if (isWork(step)) {
    const last = marks.at(-1);
    marks = parted && marks.length < mostMarks || !last ? [...marks, { at: step.at, count: 1 }] : [...marks.slice(0, -1), { ...last, count: last.count + 1 }];
    parted = false;
  }
  return { marks, parted: parted || parts(step) };
}
