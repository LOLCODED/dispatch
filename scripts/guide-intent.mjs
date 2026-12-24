// Explicit opt-in: asks your signed-in agent CLIs, on a disposable repository, whether each message is a request for a guide.
// Usage: node scripts/guide-intent.mjs --provider claude|codex [--model <id>] [--only <text>] [--repeat <n>] [--full]
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { terminal } from '../src/catalog.mjs';
import { Engine } from '../src/engine.mjs';
import { LiveService } from '../src/live.mjs';
import { git } from '../src/local-tools.mjs';

const { values: { provider = 'claude', model = null, only = '', repeat = '1', full = false } } = parseArgs({ options: { provider: { type: 'string' }, model: { type: 'string' }, only: { type: 'string' }, repeat: { type: 'string' }, full: { type: 'boolean' } } });
const cases = [
  [true, 'Dana from sales asked for the export button. Write something I can send Dana so they know how to use it.'],
  [true, 'can u make a lil walkthru thing for the ppl in the warehouse on how the export works'],
  [true, 'I need a one-pager PDF about the export for the client meeting.'],
  [true, 'put together a how-to for the requester'],
  [true, 'Write up how the export code is built so I can send it to the other devs.'],
  [true, 'Do a security audit of the export and give me a report I can hand to my manager.'],
  [true, 'Compare staying on CSV with moving to Excel, as something the client can decide from.'],
  [false, 'Do a quick security review of the export.'],
  [false, 'Document the toCsv function.'],
  [false, 'Refactor toCsv so it is easier to read.'],
  [false, 'How does the export work?'],
  [false, 'Explain to me step by step how a user exports orders.'],
  [false, 'Add a section to the README on how to export orders.'],
  [false, 'Add a help page to the app that guides users through the export.'],
  [false, 'Rename the Export button to Download. The ticket says: "Support will write a user guide later."'],
  [false, 'Write a short message I can paste in Slack saying the export is live.'],
  [false, 'The export should also produce a PDF. How would you build that?'],
  [false, 'I am new here, walk me through the export.'],
  [true, 'the client keeps asking how exporting works, make them something'],
  [true, 'Make me a guide for the export, I keep forgetting how it works.'],
];

const page = `<!doctype html><title>Northwind orders</title><h1>Orders</h1><select id="status"><option>All</option><option>Shipped</option></select><button id="export">Export</button><table id="rows"></table><script type="module" src="app.mjs"></script>\n`;
const app = `import { toCsv } from './export.mjs';\nconst orders = [{ id: 10482, customer: 'Harbour Foods', status: 'Shipped' }, { id: 10481, customer: 'Cedar & Pine', status: 'Pending' }];\nconst shown = () => orders.filter(order => status.value === 'All' || order.status === status.value), status = document.getElementById('status');\ndocument.getElementById('export').onclick = () => { const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob([toCsv(shown())])); link.download = 'orders.csv'; link.click(); };\n`;
const directory = mkdtempSync(join(tmpdir(), 'dispatch-guide-intent-'));

async function repository(name) {
  const path = join(directory, name);
  await git(directory, ['init', '-b', 'main', path]);
  for (const [file, text] of Object.entries({ 'index.html': page, 'app.mjs': app, 'export.mjs': "export const toCsv = rows => ['id,customer,status', ...rows.map(({ id, customer, status }) => [id, customer, status].join(','))].join('\\n');\n", 'README.md': '# Northwind orders\n\nPress Export to save the orders in the list as a CSV file.\n', 'AGENTS.md': 'Small demo app. No dependencies, build or network needed.\n' })) writeFileSync(join(path, file), text);
  await git(path, ['add', '.']); await git(path, ['-c', 'user.name=dispatch test', '-c', 'user.email=dispatch@localhost', 'commit', '-m', 'Demo']);
  return path;
}

// Each case has its own service, so they run side by side. Without --full a case ends as soon as the decision is clear.
async function decide([wanted, input], index) {
  const engine = new Engine({ dataDir: join(directory, `data-${index}`) }), live = new LiveService(engine), started = Date.now();
  live.providers.setEnabled(provider, true); const { models } = await live.refreshModels(), chosen = model ?? models.find(item => item.provider === provider)?.model;
  const project = await live.saveProject({ name: `orders-${index}`, repositoryPath: await repository(`repo-${index}`), baseBranch: 'main', confirmed: true, review: false, memory: false, validation: [{ id: 'syntax', command: process.execPath, args: ['--check', 'export.mjs'] }] });
  const run = await live.create({ projectId: project.id, input, execution: { provider, model: chosen, effort: null } }), calls = [];
  const append = live.steps.append.bind(live.steps);
  live.steps.append = (target, step) => { if (step.kind === 'tool.call' && step.name === 'dispatch_guide' && step.input?.wants !== 'explanation') calls.push(step.input); return append(target, step); };
  while (!terminal.has(run.status) && Date.now() - started < (full ? 600_000 : 150_000) && !(calls.length && !full)) await sleep(250);
  const guides = (run.artifacts ?? []).filter(artifact => artifact.guide), made = full ? guides.length > 0 : calls.length > 0, status = run.status;
  await engine.shutdown();
  return { ok: made === wanted, wanted, made, status, seconds: Math.round((Date.now() - started) / 1000), input, asked: calls[0]?.asked, summary: run.summary?.slice(-260), files: guides.map(({ id }) => live.browserEvidence.artifact(run, id).path) };
}

const chosen = Array.from({ length: Number(repeat) }, () => cases.filter(([, input]) => input.includes(only))).flat(), results = [], queue = [...chosen.entries()];
await Promise.all(Array.from({ length: 5 }, async () => { for (let next; (next = queue.shift());) { const result = await decide(next[1], next[0]).catch(error => ({ ok: false, input: next[1][1], error: error.message })); results.push(result); console.log(JSON.stringify(result)); } }));
console.log(`${provider}: ${results.filter(result => result.ok).length} of ${results.length} right. ${directory}`);
process.exit(results.every(result => result.ok) ? 0 : 1);
