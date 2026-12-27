const kept = 64;

// Commands an agent put in the background with its own tool. They end with the turn, so a turn is where they are kept.
export function observeBackground(run, { id, title, status }, redact) {
  const tasks = run.background ??= [], known = tasks.find(task => task.id === id);
  if (known) { known.state = status; if (status !== 'running') known.finishedAt = new Date().toISOString(); return; }
  if (status !== 'running' || tasks.length >= kept) return;
  tasks.push({ id, name: redact(title || 'A command').replace(/\s+/g, ' ').trim().slice(0, 140), at: new Date().toISOString(), state: 'running' });
}
export function finishBackground(run) {
  for (const task of run.background ?? []) if (task.state === 'running') Object.assign(task, { state: 'stopped', finishedAt: new Date().toISOString() });
}
