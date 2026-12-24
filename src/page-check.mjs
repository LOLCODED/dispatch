import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { root } from './app-assets.mjs';
import { InputError } from './engine.mjs';
import { localEnvironment } from './local-tools.mjs';

const timeoutMs = 40_000, listed = 14;

// Runs one of dispatch's own browser scripts: text in, bytes out.
export function runScript(name, input, { timeout = timeoutMs } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(root, 'scripts', name)], { cwd: root, env: localEnvironment(), stdio: ['pipe', 'pipe', 'ignore'], timeout }), parts = [];
    child.stdout.on('data', part => parts.push(part));
    child.on('error', reject); child.stdin.on('error', () => {});
    child.on('close', code => code === 0 ? resolve(Buffer.concat(parts)) : reject(new Error('The check did not finish.')));
    child.stdin.end(input);
  });
}
const run = async html => JSON.parse((await runScript('check-page.mjs', html)).toString());

// One line for each thing that is wrong, with the views it is wrong in.
export function pageProblems(looks) {
  const found = new Map();
  for (const { name, problems } of looks) for (const { what, on } of problems) { const line = [what, on].filter(Boolean).join(': '); found.set(line, new Set([...found.get(line) ?? [], name])); }
  const lines = [...found].map(([line, views]) => views.size === looks.length ? line : `${line} (${[...views].join(', ')})`);
  return lines.length > listed ? [...lines.slice(0, listed), `and ${lines.length - listed} more`] : lines;
}

// Looks at a page before the operator does. Without a browser on this device the page is shown unchecked.
export async function checkPage(html, { look = run } = {}) {
  const looks = await look(html).catch(() => null);
  if (!looks) return { checked: false, problems: [], pictures: [] };
  return { checked: true, problems: pageProblems(looks), pictures: looks.filter(view => view.shot).map(view => ({ type: 'image', data: view.shot, mimeType: 'image/jpeg' })) };
}

const unseen = 'Not shown yet, because you have not looked at it. This is the page in a chat and on a phone. Is the main thing first, does every piece read well, is anything crowded? Improve it, or call again to show it as it is.';
const faulty = problems => `Not shown yet. dispatch opened the page unseen and found:\n- ${problems.join('\n- ')}\nFix these and call again. The pictures are the page in a chat and on a phone.`;

export class PageRefused extends InputError {
  constructor(looks) {
    const parts = looks.map(({ problems, pictures }) => ({ text: problems.length ? faulty(problems) : unseen, pictures }));
    super(parts.map(part => part.text).join('\n\n'));
    this.content = parts.flatMap(({ text, pictures }) => [{ type: 'text', text }, ...pictures]);
  }
}
