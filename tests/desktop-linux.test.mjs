import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { logoPng } from '../desktop/linux/icon.mjs';
import { contextMenuItems } from '../desktop/linux/context-menu.mjs';
import { externalAddress, sameOrigin, shellShortcut, windowPlace } from '../desktop/linux/navigation.mjs';
import { panelAction } from '../desktop/linux/panel-actions.mjs';
import { addProfile, dataRoot, deviceScreen, dropProfile, emptyCatalog, forgetScreen, localProfiles, primaryId, profileDirectory, readCatalog, renameProfile, saveCatalog, selectedProfile, serverOrigin } from '../desktop/linux/profiles.mjs';
import { discard, outcome, refusal, removalReport, restoreStaged, retire } from '../desktop/linux/profile-removal.mjs';
import { connectService, quitServices, quitWarning, runningEndpoint } from '../desktop/linux/service.mjs';

function folder(t) {
  const path = mkdtempSync(join(tmpdir(), 'desktop-linux-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

test('the right-click menu offers what works where it was opened', () => {
  const used = [], contents = new Proxy({}, { get: (_target, name) => (...args) => used.push([name, ...args]) });
  const menu = (params, inTerminal) => contextMenuItems(params, contents, { inTerminal, copyText: text => used.push(['link', text]) });
  const labels = (...args) => menu(...args).map(item => item.type ?? item.label);
  const field = { isEditable: true, selectionText: 'teh', editFlags: { canCut: true, canCopy: true, canPaste: true } };
  assert.deepEqual(labels({ selectionText: '' }), []);
  assert.deepEqual(labels({ selectionText: 'words' }), ['Copy']);
  assert.deepEqual(labels(field), ['Cut', 'Copy', 'Paste', 'Select all']);
  assert.deepEqual(labels({ ...field, misspelledWord: 'teh', dictionarySuggestions: ['the'] }).slice(0, 3), ['the', 'separator', 'Cut']);
  assert.deepEqual(labels({ selectionText: '' }, true), ['Copy', 'Paste']);
  assert.deepEqual(labels({ linkURL: 'javascript:alert(1)' }), []);
  menu({ linkURL: 'https://example.test/' })[0].click();
  menu({ mediaType: 'image', x: 3, y: 4 })[0].click();
  menu(field).at(2).click();
  assert.deepEqual(used, [['link', 'https://example.test/'], ['copyImageAt', 3, 4], ['paste']]);
});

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

test('profile names are unique, and a server is a device screen that is never listed as a profile', () => {
  const { catalog, profile } = addProfile(emptyCatalog(), { name: 'Work' }), opened = deviceScreen(catalog, { origin: 'https://shed.example.test/', name: 'Shed' });
  assert.throws(() => addProfile(catalog, { name: 'work' }), /unique/);
  assert.throws(() => deviceScreen(catalog, { origin: 'http://shed.example.test' }), /HTTPS/);
  for (const address of ['https://a:b@c.test', 'https://c.test/path', 'https://c.test?q=1', 'https://c.test#x', 'nope']) assert.equal(serverOrigin(address), null);
  assert.equal(renameProfile(catalog, profile.id, 'WORK').profiles[1].name, 'WORK');
  assert.deepEqual(localProfiles(opened.catalog).map(item => item.name), ['Personal', 'Work']);
  assert.equal(deviceScreen(opened.catalog, { origin: 'https://shed.example.test' }).catalog, opened.catalog);
  assert.equal(selectedProfile({ ...opened.catalog, current: opened.profile.id }).id, primaryId);
  assert.throws(() => renameProfile(opened.catalog, opened.profile.id, 'Other'), /Reopen/);
  assert.deepEqual(forgetScreen(opened.catalog, opened.profile.id), catalog);
  assert.deepEqual(forgetScreen(catalog, primaryId), catalog);
});

test('deleting keeps one profile and a list that older versions can read', t => {
  const root = folder(t), { catalog, profile } = addProfile(emptyCatalog(), { name: 'Work' });
  assert.throws(() => dropProfile(emptyCatalog(), primaryId), /only profile/);
  assert.deepEqual(dropProfile({ ...catalog, current: profile.id }, profile.id), emptyCatalog());
  const withoutFirst = dropProfile(catalog, primaryId);
  assert.equal(withoutFirst.current, profile.id);
  assert.deepEqual(localProfiles(withoutFirst).map(item => item.name), ['Work']);
  assert.throws(() => dropProfile(withoutFirst, profile.id), /only profile/);
  saveCatalog(root, withoutFirst);
  assert.deepEqual(readCatalog(root), withoutFirst);
  assert.equal(addProfile(withoutFirst, { name: 'Personal' }).profile.name, 'Personal');
});

function populated(root, profile) {
  const directory = profileDirectory(root, profile);
  mkdirSync(join(directory, 'live-workspaces'), { recursive: true });
  writeFileSync(join(directory, 'dispatch.sqlite'), profile.name);
  return directory;
}

test('the first profile leaves without the profiles beside it, and a failed or cut-off delete puts it back', async t => {
  const root = folder(t), bin = join(folder(t), 'trashed'), { catalog, profile } = addProfile(emptyCatalog(), { name: 'Work' }), first = catalog.profiles[0];
  saveCatalog(root, catalog);
  writeFileSync(join(root, 'servers.json'), '[]');
  populated(root, first); populated(root, profile);
  const before = readdirSync(root).sort(), refuse = async () => { throw new Error('no trash'); };
  await assert.rejects(discard(root, first, { trash: refuse }), /could not be moved to the trash/);
  assert.deepEqual(readdirSync(root).sort(), before);
  mkdirSync(join(root, 'dispatch profile, deleted'));
  renameSync(join(root, 'dispatch.sqlite'), join(root, 'dispatch profile, deleted', 'dispatch.sqlite'));
  restoreStaged(root);
  assert.deepEqual(readdirSync(root).sort(), before);
  await discard(root, first, { trash: async path => renameSync(path, bin) });
  assert.deepEqual(readdirSync(root).sort(), ['Profiles', 'profiles.json', 'servers.json']);
  assert.equal(readFileSync(join(bin, 'dispatch.sqlite'), 'utf8'), 'Personal');
  assert.equal(readFileSync(join(root, 'Profiles', profile.id, 'dispatch.sqlite'), 'utf8'), 'Work');
  await assert.rejects(discard(root, profile, { trash: refuse }), /trash/);
  assert.ok(existsSync(join(root, 'Profiles', profile.id, 'dispatch.sqlite')));
  await discard(root, profile, { trash: refuse, permanent: true });
  assert.equal(existsSync(join(root, 'Profiles', profile.id)), false);
});

test('a profile is retired by its own service, and the result says what is left elsewhere', { timeout: 30000 }, async t => {
  const directory = folder(t), endpoint = await connectService({ directory, resources: directory, node: process.execPath, root: process.cwd() });
  t.after(() => { try { process.kill(endpoint.pid); } catch { /* already stopped */ } });
  const report = await removalReport(endpoint);
  assert.deepEqual({ chats: report.chats, running: report.running, terminals: report.terminals, unsaved: report.unsaved, stored: report.stored }, { chats: 0, running: [], terminals: [], unsaved: [], stored: null });
  assert.match(refusal({ running: ['Fix login'], terminals: ['Shell'] }), /Stop “Fix login”\. Close the terminal Shell first/);
  assert.deepEqual(await retire(endpoint, { erase: false }), { stored: null, left: true, erased: false });
  assert.equal(runningEndpoint(directory), null);
  const stored = { origin: 'https://shed.example.test' };
  assert.match(outcome('Work', { stored, left: false, erased: false }, { permanent: false, erase: true }), /moved to the trash.*could not be reached.*is still there/);
  assert.match(outcome('Work', { stored, left: true, erased: false }, { permanent: true, erase: false }), /deleted for good.*Its copy on shed/);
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

test('the profile panel reports problems and never acts on a device screen as a profile', async () => {
  const added = addProfile(emptyCatalog(), { name: 'Work' }), { catalog, profile: device } = deviceScreen(added.catalog, { origin: 'https://shed.example.test', name: 'Shed' }), log = [];
  const host = { catalog, save(next) { this.catalog = next; }, open: async profile => { log.push(`open ${profile.name}`); }, renamed: () => {}, removal: async profile => ({ chats: 1, name: profile.name }), removeProfile: async (profile, _window, choices) => { log.push(['delete', profile.name, choices]); } };
  const window = { profile: device, page: { failed: true }, closePanel: () => log.push('close') };
  assert.deepEqual(await panelAction(host, window, { action: 'constructor' }), { problem: 'Unknown profile action.' });
  assert.match((await panelAction(host, window, { action: 'local', name: 'personal' })).problem, /unique/);
  for (const action of ['select', 'rename', 'delete', 'report']) assert.match((await panelAction(host, window, { action, id: device.id, name: 'x' })).problem, /Reopen/);
  assert.deepEqual(await panelAction(host, window, { action: 'report', id: added.profile.id }), { value: { chats: 1, name: 'Work' } });
  assert.deepEqual(await panelAction(host, window, { action: 'close' }), { value: null });
  await panelAction(host, window, { action: 'delete', id: added.profile.id });
  assert.deepEqual(log, ['close', 'open Personal', ['delete', 'Work', { erase: false, permanent: false }]]);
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
    response.end(JSON.stringify({ running: 2, working: true, jobs: ['Copy A', 'Copy B', 'Copy C', 'Copy D'] }));
  }).listen(0, '127.0.0.1');
  await once(service, 'listening');
  const stand = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
  t.after(() => { service.close(); stand.kill(); });
  const endpoint = { port: service.address().port, token: 'token', pid: stand.pid };
  assert.equal(await quitServices([endpoint], activity => { asked.push(quitWarning(activity)); return false; }), 'kept');
  assert.deepEqual(bodies, [{ check: true }]);
  assert.match(asked[0], /end 2 live terminals and interrupt work in progress/);
  assert.match(asked[0], /keeps going in the background: Copy A, Copy B, Copy C and 1 more\.$/);
});

test('icons are valid PNG files', () => {
  const png = logoPng(16, { badge: true });
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  assert.equal(png.readUInt32BE(16), 16);
  assert.ok(readFileSync(new URL('../desktop/linux/package.json', import.meta.url), 'utf8').includes('dispatch-desktop.desktop'));
});

test('a window opens where a page asks for it, and anywhere without a full place', () => {
  assert.deepEqual(windowPlace('popup,width=1000,height=700,left=-40,top=20'), { x: -40, y: 20, width: 1000, height: 700 });
  assert.deepEqual([windowPlace(''), windowPlace(undefined), windowPlace('noopener,width=10')], [{}, {}, {}]);
});
