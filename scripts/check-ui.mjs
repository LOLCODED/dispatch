import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = join(import.meta.dirname, '..'), baselinePath = join(root, 'web/ui-baseline.json');
const library = /^web\/(?:components\/(?:ui\/|IconButton|TooltipLayer|Select|SearchSelect|Switch|Checkbox)|lib\/)/;
const rules = {
  'raw-button': { files: /\.jsx$/, pattern: /<button\b/g, fix: 'Use Button or IconButton.' },
  'own-dialog': { files: /\.jsx$/, pattern: /<(?:Alert)?Dialog\.Content\b/g, fix: 'Use Modal from components/ui/modal.' },
  'own-alert': { files: /\.jsx$/, pattern: /role="(?:alert|note)"/g, fix: 'Use Notice or Problem from components/ui/notice.' },
  'agent-words': { files: /(?<!AgentText)\.jsx$/, pattern: /components\/Markdown'|DISPATCH_(?:PROOF|REMAINING|COMMIT|BLOCKED|ANSWERED|PLAN)/g, fix: 'Show an agent message with AgentText, or read it with plainMessage.' },
  'loading-words': { files: /\.jsx$/, pattern: /[>'"`](?:Loading|Reading|Looking|Checking|Measuring|Finding|Fetching|Asking)\b[^<>'"`]*…/g, fix: 'Show what is coming with components/ui/skeleton.' },
  'fixed-colour': { files: /\.css$/, pattern: /#[0-9a-f]{3,8}\b/gi, fix: 'Use a colour token.' },
  'fixed-text-size': { files: /\.css$/, pattern: /font-size:(?!var\(|inherit)/g, fix: 'Use a --text-* token.' },
  'fixed-radius': { files: /\.css$/, pattern: /border-radius:(?!var\(|inherit|0[;} ]|50%)/g, fix: 'Use a --radius-* token.' },
};

export function countViolations(files) {
  const counts = {};
  for (const [name, rule] of Object.entries(rules)) for (const { path, text } of files) {
    const count = rule.files.test(path) && !library.test(path) ? text.match(rule.pattern)?.length ?? 0 : 0;
    if (count) (counts[name] ??= {})[path] = count;
  }
  return counts;
}

export function newViolations(counts, baseline) {
  return Object.entries(counts).flatMap(([name, files]) => Object.entries(files)
    .filter(([path, count]) => count > (baseline[name]?.[path] ?? 0))
    .map(([path, count]) => `${path}: ${name} ${baseline[name]?.[path] ?? 0} -> ${count}. ${rules[name].fix}`));
}

const lowered = (counts, baseline) => Object.fromEntries(Object.entries(baseline).map(([name, files]) => [name,
  Object.fromEntries(Object.entries(files).map(([path, count]) => [path, Math.min(count, counts[name]?.[path] ?? 0)]).filter(([, count]) => count))]));

function sources(directory) {
  return readdirSync(directory, { withFileTypes: true, recursive: true })
    .filter(entry => entry.isFile() && /\.(?:jsx|css)$/.test(entry.name))
    .map(entry => join(entry.parentPath, entry.name)).sort()
    .map(path => ({ path: relative(root, path).replaceAll('\\', '/'), text: readFileSync(path, 'utf8') }));
}

function run() {
  const counts = countViolations(sources(join(root, 'web'))), saved = JSON.parse(readFileSync(baselinePath, 'utf8'));
  const problems = newViolations(counts, saved), next = lowered(counts, saved);
  if (problems.length) { console.error(`${problems.join('\n')}\nSee docs/UI.md.`); process.exit(1); }
  if (process.argv.includes('--lower')) writeFileSync(baselinePath, `${JSON.stringify(next, null, 2)}\n`);
  else if (JSON.stringify(next) !== JSON.stringify(saved)) { console.error('Old UI exceptions were removed. Run: node scripts/check-ui.mjs --lower'); process.exit(1); }
  const left = Object.values(next).flatMap(files => Object.values(files)).reduce((sum, count) => sum + count, 0);
  console.log(`UI library checked. ${left} old exceptions left.`);
}

if (import.meta.main) run();
