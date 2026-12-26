import { needsOperator, writeTarget } from './sensitive-writes.mjs';
import { toolLabel } from './tool-label.mjs';

const once = 'Allow', edits = 'Allow all edits in this chat', always = 'Always in this profile', refuse = 'Deny';
const editTools = ['Write', 'Edit', 'MultiEdit', 'NotebookEdit'], shownCharacters = 4000;

const allow = input => ({ behavior: 'allow', updatedInput: input });
const deny = message => ({ behavior: 'deny', message });

const editedPaths = input => input?.paths ?? [input?.file_path ?? input?.notebook_path];
const shortPath = (run, path) => writeTarget(run, { tool_name: 'Write', input: { file_path: path } })?.inner ?? path;
const marked = (mark, text) => text ? String(text).split('\n').map(line => `${mark} ${line}`).join('\n') : null;
const replaced = edit => [marked('-', edit.old_string), marked('+', edit.new_string)].filter(Boolean).join('\n');
const editedText = input => input?.diff ?? input?.content ?? input?.new_source ?? (input?.edits ?? [input]).map(replaced).join('\n\n');
// A yes counts for all of it, so a cut has to be seen.
const shown = text => text.length <= shownCharacters ? text : `${text.slice(0, shownCharacters)}\n… ${text.length - shownCharacters} more characters not shown`;

function insideTask(run, args) {
  const paths = editedPaths(args.input);
  return paths.length > 0 && paths.every(path => {
    const target = writeTarget(run, { tool_name: 'Write', input: { file_path: path } });
    return target && !needsOperator(target);
  });
}

// What the operator sees before they decide: the whole command, or the file and its new text.
export function approvalSubject(run, { tool_name: tool, input = {} }) {
  const reason = typeof input.description === 'string' ? input.description.slice(0, 500) : '';
  if (tool === 'Bash') return { kind: 'command', title: 'Run this command?', text: String(input.command ?? ''), reason };
  if (editTools.includes(tool)) return { kind: 'edit', title: `Change ${editedPaths(input).map(path => shortPath(run, path)).join(', ') || 'files'}?`, text: shown(editedText(input)), reason };
  return { kind: 'tool', title: `Use ${toolLabel(tool)}?`, text: shown(JSON.stringify(input, null, 2)), reason };
}

function choices(run, args, kind) {
  const options = [{ label: once, description: 'This time only.' }];
  if (kind === 'edit' && insideTask(run, args)) options.push({ label: edits, description: 'Stop asking about files in this chat’s own copy of the project.' });
  if (kind === 'tool' && args.tool_name.startsWith('mcp__') && !run.remote) options.push({ label: always, description: 'Stop asking about this tool in every chat and task.' });
  return [...options, { label: refuse, description: 'Keep working without it.' }];
}

function alreadyAllowed(live, run, args) {
  return Boolean(live.toolApprovals?.includes(args.tool_name)) || run.editsAllowed === true && editTools.includes(args.tool_name) && insideTask(run, args);
}

function remember(live, run, args, answer) {
  if (answer === always) live.setToolApprovals([...(live.toolApprovals ?? []), args.tool_name]);
  if (answer === edits) { run.editsAllowed = true; live.engine.store.save(); }
}

// Answers what the agent asks in a turn with Ask first, and what its safety review could not settle in one with Auto.
export async function askOperator(live, run, args, signal) {
  if (alreadyAllowed(live, run, args)) return allow(args.input);
  if (live.isAway?.(run)) return deny('The operator is away and cannot allow this. Go on without it and list it as work left.');
  const approval = approvalSubject(run, args), options = choices(run, args, approval.kind);
  const { answers } = await live.interactions.request(run, { kind: 'question', source: 'access', approval, questions: [{ id: 'access', header: 'Permission',
    question: approval.kind === 'edit' ? approval.title : `${approval.title}\n${approval.text}`, options }] }, signal);
  const answer = answers?.access?.answers?.[0];
  if (answer === refuse || !answer) return deny('The operator said no. Do not try another way to do it; go on without it, or explain why it is needed.');
  if (!options.some(option => option.label === answer)) return deny(`The operator said no and wrote: ${answer}`);
  remember(live, run, args, answer);
  return allow(args.input);
}
