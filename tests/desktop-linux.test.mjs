import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { logoPng } from '../desktop/linux/icon.mjs';
import { externalAddress, sameOrigin, shellShortcut } from '../desktop/linux/navigation.mjs';
import { panelAction } from '../desktop/linux/panel-actions.mjs';
import { addProfile, dataRoot, emptyCatalog, forgetProfile, primaryId, profileDirectory, readCatalog, renameProfile, saveCatalog, serverOrigin } from '../desktop/linux/profiles.mjs';
import { connectService, quitServices, quitWarning, runningEndpoint } from '../desktop/linux/service.mjs';

function folder(t) {
  const path = mkdtempSync(join(tmpdir(), 'desktop-linux-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

test('profiles are saved privately and a damaged list is refused', t => {
  const root = folder(t), { catalog, profile } = addProfile(emptyCatalog(), { name: ' Work ' });
  assert.equal(profile.name, 'Work');
  assert.equal(profileDirectory(root, catalog.profiles[0]), root);
  assert.equal(profileDirectory(root, profile), join(root, 'Profiles', profile.id));
  assert.deepEqual(readCatalog(root), emptyCatalog());
  saveCatalog(root, catalog);
  assert.deepEqual(readCatalog(root), catalog);
  assert.equal(statSync(join(root, 'profiles.json')).mode & 0o777, 0o600);
  for (const damaged of [{}, { ...catalog, profiles: [profile] }, { ...catalog, profiles: [...catalog.profiles, profile] }, { ...catalog, profiles: [catalog.profiles[0], { id: '../escape', name: 'x' }] }]) {
    writeFileSync(join(root, 'profiles.json'), JSON.stringify(damaged));
    assert.throws(() => readCatalog(root), /damaged/);
  }
  assert.equal(dataRoot({ XDG_DATA_HOME: '/data' }), '/data/dispatch-desktop');
});

test('profile names are unique and servers need a bare HTTPS address', () => {
  const { catalog, profile } = addProfile(emptyCatalog(), { name: 'Server', address: 'https://work.example.test/' });
  assert.equal(profile.origin, 'https://work.example.test');
  assert.throws(() => addProfile(catalog, { name: 'server' }), /unique/);
  assert.throws(() => addProfile(catalog, { name: 'Other', address: 'http://work.example.test' }), /HTTPS/);
  for (const address of ['https://a:b@c.test', 'https://c.test/path', 'https://c.test?q=1', 'https://c.test#x', 'nope']) assert.equal(serverOrigin(address), null);
  assert.equal(renameProfile(catalog, profile.id, 'SERVER').profiles[1].name, 'SERVER');
  assert.throws(() => forgetProfile(catalog, primaryId), /Choose a server/);
  assert.deepEqual(forgetProfile({ ...catalog, current: profile.id }, profile.id), emptyCatalog());
});

test('pages stay on their own origin and terminals keep plain Ctrl', () => {
  const origin = 'http://127.0.0.1:5000';
  assert.ok(sameOrigin(`${origin}/chat/1`, origin));
  for (const address of ['http://127.0.0.1:5001/', 'https://127.0.0.1:5000/', 'http://user@127.0.0.1:5000/', 'about:blank', '']) assert.equal(sameOrigin(address, origin), false);
  assert.deepEqual(['https://a.test', 'file:///etc/passwd', 'smb://a', 'javascript:1'].map(externalAddress), [true, false, false, false]);
  const press = { type: 'keyDown', control: true, shift: true, alt: false, meta: false };
  assert.equal(shellShortcut({ ...press, key: 'Q' }), 'quit');
  assert.equal(shellShortcut({ ...press, shift: false, key: 'w' }), null);
  assert.equal(shellShortcut({ ...press, key: 'C' }), null);
});

test('the profile panel reports problems and forgets a server', async () => {
  const added = addProfile(emptyCatalog(), { name: 'Server', address: 'https://work.example.test' }), log = [];
  const host = { catalog: added.catalog, save(catalog) { this.catalog = catalog; }, open: async profile => { log.push(`open ${profile.name}`); }, erase: async profile => { log.push(`erase ${profile.name}`); }, renamed: () => {} };
  const window = { profile: added.profile, page: { failed: true }, closePanel: () => log.push('close') };
  assert.equal(await panelAction(host, window, { action: 'constructor' }), 'Unknown profile action.');
  assert.match(await panelAction(host, window, { action: 'local', name: 'this pc' }), /unique/);
  assert.equal(await panelAction(host, window, { action: 'close' }), null);
  assert.equal(await panelAction(host, window, { action: 'forget' }), null);
  assert.deepEqual(log, ['close', 'open This PC', 'open This PC', 'erase Server']);
  assert.deepEqual(host.catalog, emptyCatalog());
});

test('the app starts one service, asks before ending work and then stops it', { timeout: 30000 }, async t => {
  const directory = folder(t), options = { directory, resources: directory, node: process.execPath, root: process.cwd() };
  const endpoint = await connectService(options);
  t.after(() => { try { process.kill(endpoint.pid); } catch { /* already stopped */ } });
  assert.deepEqual(await connectService(options), endpoint);
  assert.equal(await quitServices([endpoint], () => assert.fail('nothing is running')), 'stopped');
  assert.equal(runningEndpoint(directory), null);
  await assert.rejects(connectService({ ...options, node: join(directory, 'missing') }), /ENOENT/);
});

test('keeping work running leaves every service up', async t => {
  const asked = [], bodies = [], service = createServer(async (request, response) => {
    bodies.push(JSON.parse(await new Response(request).text()));
    response.end(JSON.stringify({ running: 2, working: true }));
  }).listen(0, '127.0.0.1');
  await once(service, 'listening');
  const stand = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
  t.after(() => { service.close(); stand.kill(); });
  const endpoint = { port: service.address().port, token: 'token', pid: stand.pid };
  assert.equal(await quitServices([endpoint], activity => { asked.push(quitWarning(activity)); return false; }), 'kept');
  assert.deepEqual(bodies, [{ check: true }]);
  assert.match(asked[0], /end 2 live terminals and interrupt work in progress/);
});

test('icons are valid PNG files', () => {
  const png = logoPng(16, { badge: true });
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  assert.equal(png.readUInt32BE(16), 16);
  assert.ok(readFileSync(new URL('../desktop/linux/package.json', import.meta.url), 'utf8').includes('dispatch-desktop.desktop'));
});
