import { browserCaption, stepTitle, workRows } from './timeline.mjs';

const shells = new Set(['Bash', 'command', 'bash', 'shell']);
const fileName = path => String(path ?? '').split(/[\\/]/).filter(Boolean).at(-1) ?? 'a file';
const short = (text, most = 80) => { const line = String(text ?? '').trim().split('\n')[0]; return line.length > most ? `${line.slice(0, most - 1)}…` : line; };
const hostOf = url => { try { return new URL(url).host; } catch { return short(url, 50); } };

const verbs = {
  Read: input => `Read ${fileName(input.file_path ?? input.path)}`, Edit: input => `Edit ${fileName(input.file_path ?? input.path)}`, MultiEdit: input => `Edit ${fileName(input.file_path)}`,
  Write: input => `Write ${fileName(input.file_path ?? input.path)}`, NotebookEdit: input => `Edit ${fileName(input.notebook_path)}`,
  Grep: input => `Search for “${short(input.pattern, 50)}”`, Glob: input => `Find files named ${short(input.pattern, 50)}`,
  WebSearch: input => `Search the web for “${short(input.query, 60)}”`, WebFetch: input => `Read ${hostOf(input.url)}`, TodoWrite: () => 'Update the plan', TaskOutput: () => 'Check on a running command', BashOutput: () => 'Check on a running command',
};
const spelled = name => { const words = String(name).replace(/^mcp__/, '').replace(/^dispatch_/, '').replace(/__|_/g, ' ').trim(); return words.charAt(0).toUpperCase() + words.slice(1); };

// Codex wraps what it runs in a login shell. The wrapper says nothing about the work.
const unwrapped = command => String(command).match(/^(?:\/\S+\/)?(?:ba|z|da)?sh -l?c (['"])([\s\S]*)\1$/)?.[2] ?? String(command);

function described(step) {
  if (step.kind === 'browser.step') { const { verb, object } = browserCaption(step); return { title: `${verb} ${object}`.trim() }; }
  if (step.kind !== 'tool.call') return { title: stepTitle(step) };
  const input = step.input?.truncated ? {} : step.input ?? {};
  if (shells.has(step.name)) { const command = unwrapped(Array.isArray(input.command) ? input.command.join(' ') : input.command ?? ''); return { title: short(input.description || command) || 'Run a command', command }; }
  return { title: verbs[step.name]?.(input) ?? spelled(step.name) };
}

const spent = (from, to) => { const ms = Date.parse(to) - Date.parse(from); return ms >= 0 ? ms : null; };
const linesOf = text => String(text ?? '').replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '').split('\n').map(line => line.trimEnd());

// The agent's steps in plain words, each with how it went and how long it took.
export function workSteps(steps, live = false) {
  const results = new Map(steps.filter(step => step.kind === 'tool.result').map(step => [step.callId, step]));
  return workRows(steps).map(step => {
    const result = results.get(step.callId), called = step.kind === 'tool.call', failed = step.failed === true || Boolean(step.error) || step.kind === 'check.end' && step.status === 'failed';
    const output = result ? linesOf(result.output) : [];
    return { id: step.id ?? step.seq, kind: step.kind, ...described(step), at: step.at, running: called && !result && live, unfinished: called && !result && !live, failed, output: output.join('\n').trim(),
      last: output.findLast(line => line.trim())?.trim().slice(0, 200) ?? '', tookMs: result ? result.durationMs ?? spent(step.at, result.at) : step.durationMs ?? null };
  });
}

// A command that failed and later worked is no longer news.
const unsolved = rows => rows.filter((row, index) => row.failed && row.command && !rows.slice(index + 1).some(later => !later.failed && !later.running && (later.command === row.command || later.title === row.title)));

// Only what nothing worked after is still trouble. The rest the agent got past.
export function failures(rows) {
  const lastWorked = rows.findLastIndex(row => row.command && !row.failed && !row.running && !row.unfinished), missed = unsolved(rows);
  return { open: new Set(missed.filter(row => rows.indexOf(row) > lastWorked).map(row => row.id)), passed: new Set(missed.filter(row => rows.indexOf(row) < lastWorked).map(row => row.id)) };
}

export function workSummary(rows, { open, passed } = failures(rows)) {
  const word = rows.every(row => row.command) ? 'command' : 'step', count = `${rows.length} ${word}${rows.length === 1 ? '' : 's'}`;
  const failed = rows.filter(row => open.has(row.id)).length, tried = rows.filter(row => passed.has(row.id)).length;
  if (failed) return { failed, text: `${rows.length - failed} of ${rows.length} worked` };
  return { failed, text: tried ? `${count}, ${tried} failed along the way` : rows.length === 1 ? `${count}, done` : `${count}, all fine` };
}

export function duration(ms) {
  const seconds = ms / 1000;
  if (seconds < 59.95) return `${seconds.toFixed(seconds < 10 ? 1 : 0)} s`;
  const minutes = Math.floor(Math.round(seconds) / 60);
  return minutes < 60 ? `${minutes} min ${Math.round(seconds) % 60} s` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}
