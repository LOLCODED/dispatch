import { spawn, spawnSync } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { processAlive } from '../../src/process-identity.mjs';

// Runs what .github/workflows/ci.yml runs, in the same kind of Ubuntu, and remembers the files that passed for .githooks/pre-push.
const root = join(import.meta.dirname, '../..'), cache = join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'dispatch-ci');
const work = join(cache, 'work'), home = join(cache, 'home'), logs = join(cache, 'logs'), lock = join(cache, 'running');
const parts = 4;
// GitHub installs Chromium in the home folder, and dispatch looks for it there.
const setup = ['mkdir -p ~/.cache', 'ln -sfn /ms-playwright ~/.cache/ms-playwright', 'npm ci --no-audit --no-fund', 'npm run desktop:build'];
const jobs = {
  validate: 'npm run check && npm run test:unit',
  'linux-app': 'xvfb-run --auto-servernum npm run desktop:smoke',
  updates: 'npm run release:terminal && xvfb-run --auto-servernum npm run release:smoke',
  ...Object.fromEntries(Array.from({ length: parts }, (_, index) => [`browser-${index + 1}`, `npm run e2e -- --shard=${index + 1}/${parts} --output=test-results/${index + 1} --max-failures=5`])),
};

function output(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28, ...options });
  if (result.error || result.status !== 0) throw new Error(`${command} ${args[0]} failed. ${result.error?.message ?? result.stderr ?? ''}`);
  return result.stdout?.trim();
}

// The files as they would be committed, without touching the real index.
function currentTree() {
  const folder = mkdtempSync(join(tmpdir(), 'dispatch-ci-')), env = { ...process.env, GIT_INDEX_FILE: join(folder, 'index') };
  try {
    output('git', ['read-tree', 'HEAD'], { env });
    output('git', ['add', '-A'], { env });
    return output('git', ['write-tree'], { env });
  } finally { rmSync(folder, { recursive: true, force: true }); }
}

function takeLock() {
  mkdirSync(cache, { recursive: true });
  if (existsSync(lock) && processAlive(Number(readFileSync(lock, 'utf8')))) throw new Error('Another npm run ci is still going. Wait for it to finish.');
  writeFileSync(lock, String(process.pid));
}

function checkOut(tree) {
  for (const folder of [work, home, logs]) mkdirSync(folder, { recursive: true });
  for (const name of readdirSync(work)) if (!['node_modules', '.dispatch-build'].includes(name)) rmSync(join(work, name), { recursive: true, force: true });
  const archive = spawnSync('git', ['archive', tree], { cwd: root, maxBuffer: 1 << 30 });
  output('tar', ['-x', '-C', work], { input: archive.stdout });
}

function buildImage() {
  const { devDependencies } = JSON.parse(readFileSync(join(work, 'package.json'), 'utf8')), version = devDependencies['@playwright/test'], image = `dispatch-ci:${version}`;
  output('docker', ['build', '-q', '-t', image, '--build-arg', `PLAYWRIGHT=${version}`, join(work, 'scripts/ci')]);
  return image;
}

function runJob(image, name, command) {
  const began = Date.now(), log = join(logs, `${name}.log`), file = createWriteStream(log), { uid, gid } = process.getuid ? { uid: process.getuid(), gid: process.getgid() } : { uid: 1000, gid: 1000 };
  // Git takes the commit email from the host name when none is set, as on GitHub. Chromium and Electron need user namespaces, which Docker's own profile blocks.
  const args = ['run', '--rm', '--init', '--hostname', 'ci.example.test', '--cpus', '3', '--shm-size', '1g', '--security-opt', 'seccomp=unconfined', '--user', `${uid}:${gid}`, '-e', 'HOME=/home/ci', '-e', 'CI=true', '-v', `${home}:/home/ci`, '-v', `${work}:/work`, '-w', '/work', image, 'timeout', '900', 'bash', '-ec', `unset PLAYWRIGHT_BROWSERS_PATH; ${command}`];
  return new Promise(resolve => {
    const child = spawn('docker', args);
    child.stdout.pipe(file, { end: false }); child.stderr.pipe(file, { end: false });
    child.on('error', error => resolve({ name, passed: false, log, error }));
    child.on('close', code => {
      file.end();
      console.log(`${code === 0 ? 'passed' : 'FAILED'}  ${name}  ${Math.round((Date.now() - began) / 1000)} s${code === 0 ? '' : `  ${log}`}`);
      resolve({ name, passed: code === 0 });
    });
  });
}

function remember(tree) {
  const stamps = join(output('git', ['rev-parse', '--path-format=absolute', '--git-common-dir']), 'dispatch-ci');
  mkdirSync(stamps, { recursive: true });
  writeFileSync(join(stamps, tree), new Date().toISOString());
}

async function main() {
  const tree = currentTree();
  checkOut(tree);
  const image = buildImage(), prepared = await runJob(image, 'setup', setup.join(' && '));
  const results = prepared.passed ? await Promise.all(Object.entries(jobs).map(([name, command]) => runJob(image, name, command))) : [prepared];
  if (results.some(({ passed }) => !passed)) { process.exitCode = 1; return console.error('These files are not ready to push.'); }
  remember(tree);
  console.log(currentTree() === tree ? 'These files are ready to push.' : 'Passed, but files changed meanwhile. Run it again before pushing.');
}

takeLock();
try { await main(); } finally { rmSync(lock, { force: true }); }
