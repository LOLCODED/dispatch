import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { Installation } from '../src/updates/installation.mjs';
import { installerFor } from '../scripts/release/package.mjs';
import { addLauncher, libraryNames, missingLibraries, openLinuxApp, removeLauncher, sandboxBlocked, sandboxRule } from '../src/updates/linux-app.mjs';
import { moveToTrash, uninstall } from '../src/updates/uninstall.mjs';

const linux = { skip: process.platform !== 'linux' && 'Linux only' };

function place(t) {
  const dir = mkdtempSync(join(tmpdir(), 'dispatch-setup-')), before = process.env.XDG_DATA_HOME, base = join(dir, 'app'), version = join(base, 'versions/7'), data = join(dir, 'data');
  for (const folder of ['dist/linux', 'desktop/linux']) mkdirSync(join(version, folder), { recursive: true });
  for (const file of ['dist/linux/icon.png', 'release.json']) writeFileSync(join(version, file), '{}');
  mkdirSync(data); writeFileSync(join(data, 'workspace.sqlite'), 'chats'); writeFileSync(join(base, 'install.json'), '{"kind":"app"}');
  symlinkSync('versions/7', join(base, 'current'));
  process.env.XDG_DATA_HOME = join(dir, 'share');
  t.after(() => { if (before === undefined) delete process.env.XDG_DATA_HOME; else process.env.XDG_DATA_HOME = before; rmSync(dir, { recursive: true, force: true }); });
  const program = script => { writeFileSync(join(version, 'electron'), `#!/bin/sh\n${script}\n`); chmodSync(join(version, 'electron'), 0o755); };
  return { dir, data, installation: new Installation(base), entry: join(dir, 'share/applications/dispatch-desktop.desktop'), program };
}
const answers = (...given) => { const asked = []; return { asked, ask: async question => { asked.push(question); return given.shift() ?? false; } }; };

test('the sandbox rule is offered only where it is needed and missing', t => {
  const { dir } = place(t), base = join(homedir(), '.local/share/dispatch-app'), setting = join(dir, 'setting'), profile = join(dir, 'profile');
  assert.equal(sandboxBlocked(base, { setting, profile }), false, 'a system without the restriction');
  writeFileSync(setting, '0\n'); assert.equal(sandboxBlocked(base, { setting, profile }), false);
  writeFileSync(setting, '1\n'); assert.equal(sandboxBlocked(base, { setting, profile }), true);
  writeFileSync(profile, sandboxRule('/somewhere/else')); assert.equal(sandboxBlocked(base, { setting, profile }), true, 'a rule for another folder');
  writeFileSync(profile, sandboxRule(base)); assert.equal(sandboxBlocked(base, { setting, profile }), false);
});

test('an app that cannot start is not called open', linux, async t => {
  const { installation, program } = place(t);
  program('echo broken >&2; exit 127');
  assert.equal((await openLinuxApp(installation, () => false)).opened, false);
  assert.equal(readFileSync(installation.path('open.log'), 'utf8'), 'broken\n');
  program('exit 0'); assert.equal((await openLinuxApp(installation, () => false)).opened, true, 'dispatch was open already and showed itself');
  program('sleep 5'); assert.equal((await openLinuxApp(installation, () => true)).opened, true);
});

test('every missing library is named at once, also the one that is only opened later', () => {
  const stdout = '\tlibnss3.so => not found\n\tlibc.so.6 => /lib64/libc.so.6 (0x1)\n\tlibgbm.so.1 => not found\n\tlibgbm.so.1 => not found\n', stderr = "ERROR: ld.so: object 'libX11-xcb.so.1' from LD_PRELOAD cannot be preloaded (cannot open shared object file): ignored.\n";
  assert.deepEqual(missingLibraries('electron', () => ({ stdout, stderr })), ['libnss3.so', 'libgbm.so.1', 'libX11-xcb.so.1']);
  assert.equal(libraryNames(['a', 'b', 'c', 'd']), 'a, b, c, d'); assert.equal(libraryNames(['a', 'b', 'c', 'd', 'e']), 'a, b, c and 2 more libraries');
  assert.deepEqual(missingLibraries('electron', () => ({ stdout: '', stderr: '' })), []);
  assert.deepEqual(missingLibraries('electron', () => ({ stdout: null, stderr: null })), [], 'a system without ldd');
});

test('removing asks first, and keeps chats and data unless told otherwise', linux, async t => {
  const { installation, data, entry } = place(t), said = [], say = line => said.push(line);
  addLauncher(installation.path('current'));
  assert.equal(await uninstall(installation, { data, say, ...answers(false) }), false);
  assert.ok(existsSync(installation.base) && existsSync(entry));
  const { ask, asked } = answers(true, false);
  await uninstall(installation, { data, say, ask });
  assert.deepEqual([existsSync(installation.base), existsSync(entry), existsSync(join(data, 'workspace.sqlite'))], [false, false, true]);
  assert.match(asked[1], /not pushed/); assert.match(said.at(-1), /kept in/);
});

test('data goes to the trash with the place it came from', linux, async t => {
  const { installation, data, dir } = place(t);
  await uninstall(installation, { data, say: () => {}, ...answers(true, true) });
  assert.equal(existsSync(data), false);
  const [name] = readdirSync(join(dir, 'share/Trash/files'));
  assert.equal(readFileSync(join(dir, 'share/Trash/files', name, 'workspace.sqlite'), 'utf8'), 'chats');
  assert.match(readFileSync(join(dir, 'share/Trash/info', `${name}.trashinfo`), 'utf8'), new RegExp(`^\\[Trash Info\\]\\nPath=${data}\\nDeletionDate=`));
  assert.throws(() => moveToTrash(join(dir, 'gone')), /ENOENT/);
  assert.equal(readdirSync(join(dir, 'share/Trash/info')).length, 1);
});

test('the launcher entry of a checkout is left alone', linux, t => {
  const { installation, entry } = place(t);
  addLauncher(installation.path('current')); writeFileSync(entry, 'Exec="/home/me/code/dispatch/electron"');
  removeLauncher(installation.path('current'));
  assert.equal(existsSync(entry), true);
});

test('the install script removes only what is there and can remove itself', t => {
  const { dir } = place(t), remove = () => spawnSync('sh', [join(import.meta.dirname, '../deploy/install.sh'), '--uninstall'], { encoding: 'utf8', env: { ...process.env, DISPATCH_APP_INSTALL: join(dir, 'app') } });
  assert.match(remove().stderr, /not installed/);
  symlinkSync(process.execPath, join(dir, 'app/versions/7/node'));
  assert.match(remove().stderr, /cannot remove itself yet/);
});

test('the installer of a stable release installs stable versions', () => {
  for (const [channel, path] of [['stable', 'latest/download'], ['preview', 'download/preview']]) {
    const lines = installerFor(channel).split('\n'), start = lines.indexOf(`channel=${channel}`), { stdout } = spawnSync('sh', ['-c', `${lines.slice(start, start + 3).join('\n')}\necho "$feed"`], { encoding: 'utf8' });
    assert.equal(stdout, `https://github.com/LOLCODED/dispatch/releases/${path}\n`);
  }
});
