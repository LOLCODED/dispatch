import { app, dialog, ipcMain, Menu, Notification, shell } from 'electron';
import { mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { panelAction } from './panel-actions.mjs';
import { discard, otherProfile, outcome, removalReport, restoreStaged, retire } from './profile-removal.mjs';
import { appProfiles } from '../../src/devices/app-profiles.mjs';
import { LocalServices } from '../../src/devices/local-services.mjs';
import { ThisDevice } from '../../src/devices/this-device.mjs';
import { writePrivate } from '../../src/shared-file.mjs';
import { processStarted } from '../../src/process-identity.mjs';
import { Installation } from '../../src/updates/installation.mjs';
import { addProfile, dataRoot, deviceScreen, dropProfile, forgetScreen, freeName, localProfiles, primaryId, profileDirectory, readCatalog, saveCatalog, selectedProfile } from './profiles.mjs';
import { sameOrigin } from './navigation.mjs';
import { connectService, quitServices, quitWarning, runningEndpoint } from './service.mjs';
import { DesktopTray } from './tray.mjs';
import { profileSession, WorkspaceWindow } from './workspace-window.mjs';

const root = realpathSync(resolve(import.meta.dirname, '../..')), resources = join(root, 'dist/linux'), data = dataRoot();

class Desktop {
  resources = resources;
  data = data;
  windows = new Set();
  endpoints = new Map();
  waiting = new Map();
  starting = new Map();
  quitting = false;
  launched = false;

  start() {
    restoreStaged(data);
    this.node = readFileSync(join(resources, 'node-path'), 'utf8').trim();
    this.tray = new DesktopTray(this);
    this.openDoor();
    return this.open(selectedProfile(this.catalog));
  }

  // Other devices reach this computer through its first service, also while that service's own profile is not open.
  openDoor() { if (new ThisDevice(data).reachable) this.service({ id: primaryId }).catch(error => this.fail(error)); }

  // Read each time, because opening or moving a profile changes the list from its service.
  get catalog() { return readCatalog(data); }
  save(catalog) {
    saveCatalog(data, catalog);
    this.refreshTray();
  }

  refreshTray() { this.tray.update([...this.waiting.values()].reduce((total, count) => total + count, 0)); }

  service(profile) {
    if (!this.starting.has(profile.id)) {
      const connection = connectService({ directory: profileDirectory(data, profile), resources, node: this.node, root })
        .finally(() => this.starting.delete(profile.id));
      this.starting.set(profile.id, connection);
    }
    return this.starting.get(profile.id);
  }

  async origin(profile) {
    if (profile.origin) return profile.origin;
    const endpoint = await this.service(profile);
    this.endpoints.set(profile.id, endpoint);
    return `http://127.0.0.1:${endpoint.port}`;
  }

  async open(wanted, window, address, place) {
    const profile = this.catalog.profiles.find(({ id }) => id === wanted.id) ?? selectedProfile(this.catalog);
    const origin = await this.origin(profile);
    if (this.quitting) return;
    const target = window && this.windows.has(window) ? window : this.addWindow(place);
    target.show(profile, origin, address);
    this.sayOpen();
    this.remember(profile);
  }

  // After an update, the launcher looks here to see that the new version opened its window.
  sayOpen() {
    if (this.saidOpen) return;
    this.saidOpen = true;
    writePrivate(join(data, 'app.json'), { pid: process.pid, started: processStarted(process.pid), build: Installation.of(root) ? Number(basename(root)) : null });
  }

  openFromMenu(profile) { this.open(profile, this.recent()).catch(error => this.fail(error)); }

  addWindow(place) {
    const window = new WorkspaceWindow(this, place);
    this.windows.add(window);
    return window;
  }

  recent() { return this.last && this.windows.has(this.last) ? this.last : [...this.windows].at(-1); }

  reveal() {
    const window = this.recent();
    this.open(window?.profile ?? selectedProfile(this.catalog), window).catch(error => this.fail(error));
  }

  remember(profile) { if (!profile.origin && this.catalog.current !== profile.id) this.save({ ...this.catalog, current: profile.id }); }

  focused(window) {
    this.last = window;
    if (window.profile) this.remember(window.profile);
  }

  keepOpen(window) { return !this.quitting && this.windows.size === 1 && this.windows.has(window); }

  closed(window) { this.windows.delete(window); }

  detach(page, url, place) {
    this.open(this.catalog.profiles.find(({ id }) => id === page.profileId), null, url, place).catch(error => this.fail(error));
  }

  unreachable(window, description) {
    if (window.profile.origin) window.openPanel('offline', `Check the address and your network, then retry. (${description})`);
    else if (!runningEndpoint(profileDirectory(data, window.profile))) this.open(window.profile, window).catch(error => this.fail(error));
  }

  renamed(profile) { for (const window of this.windows) window.rename(profile); }

  async erase(profile, { data: clear = true } = {}) {
    for (const window of this.windows) window.profile?.id === profile.id ? window.window.destroy() : window.forget(profile.id);
    this.waiting.delete(profile.id);
    this.refreshTray();
    if (clear) await profileSession(profile).clearStorageData();
  }

  async removal(profile) {
    const endpoint = await this.service(profile);
    this.endpoints.set(profile.id, endpoint);
    return removalReport(endpoint);
  }

  // The window moves to another profile first, so there is always one open, and it stays on this one if that fails.
  async removeProfile(profile, window, choices) {
    dropProfile(this.catalog, profile.id);
    const next = otherProfile(this.catalog, profile.id);
    if (window.profile.id === profile.id) await this.open(next, window);
    await window.openPanel('deleting', '', profile);
    try {
      const result = await retire(await this.service(profile), choices);
      this.endpoints.delete(profile.id);
      await this.erase(profile, { data: false });
      await discard(data, profile, { trash: path => shell.trashItem(path), permanent: choices.permanent });
      this.save(dropProfile(this.catalog, profile.id));
      this.openDoor();
      await profileSession(profile).clearStorageData();
      await window.openPanel('deleted', outcome(profile.name, result, choices), profile);
    } catch (error) { await window.openPanel('not-deleted', error.message, profile); }
  }

  async openDevice(window, { origin, url, name }) {
    if (window.profile.origin || !sameOrigin(url, origin)) return;
    const { catalog, profile } = deviceScreen(this.catalog, { origin, name });
    if (catalog !== this.catalog) this.save(catalog);
    const signedIn = await profileSession(profile).cookies.get({ url: profile.origin, name: '__Host-dispatch' });
    const named = new URL(url).searchParams.has('show');
    await this.open(profile, window, signedIn.length && !named ? undefined : url);
  }

  // Its own screen closes, and so do the copies of the profiles it keeps. They move to the trash; the device has the originals.
  async forgetDevice(window, origin) {
    if (window.profile.origin) return;
    const screen = this.catalog.profiles.find(profile => profile.origin && sameOrigin(profile.origin, origin));
    if (screen) { this.save(forgetScreen(this.catalog, screen.id)); await this.erase(screen); }
    const copies = appProfiles(data).filter(profile => profile.keptOn === origin);
    if (copies.length && copies.length === localProfiles(this.catalog).length) this.save(addProfile(this.catalog, { name: freeName(this.catalog, 'Personal') }).catalog);
    for (const { id } of copies) await this.removeProfile(this.catalog.profiles.find(profile => profile.id === id), window, { erase: false, permanent: false });
  }

  async openProfile(window, id) {
    const profile = localProfiles(this.catalog).find(item => item.id === id);
    if (!profile) return;
    await this.open(profile, window);
    this.renamed(profile);
  }

  shortcut(action) {
    if (action === 'window') this.open(selectedProfile(this.catalog)).catch(error => this.fail(error));
    if (action === 'quit') this.quit().catch(error => this.fail(error));
  }

  fail(error) { dialog.showErrorBox('dispatch could not continue', error.message); }

  attention(contents, { decisions, alert }) {
    const window = [...this.windows].find(item => item.owns(contents)), page = window?.owns(contents);
    if (!page || !Number.isSafeInteger(decisions) || decisions < 0) return;
    this.waiting.set(page.profileId, decisions);
    this.refreshTray();
    if (typeof alert !== 'string' || !alert || (window.window.isVisible() && window.window.isFocused() && window.page === page)) return;
    const profile = this.catalog.profiles.find(({ id }) => id === page.profileId);
    const notice = new Notification({ title: 'dispatch needs you', body: alert.slice(0, 200), icon: join(resources, 'icon.png') });
    notice.on('click', () => this.open(profile, this.windows.has(window) ? window : undefined).catch(error => this.fail(error)));
    notice.show();
  }

  confirmQuit(activity) {
    const options = { type: 'warning', message: 'Quit dispatch?', detail: quitWarning(activity), buttons: ['Keep running', 'Quit dispatch'], defaultId: 0, cancelId: 0 };
    return dialog.showMessageBox(options).then(({ response }) => response === 1);
  }

  async quit() {
    if (this.quitting) return;
    this.quitting = true;
    await Promise.allSettled(this.starting.values());
    const outcome = await quitServices(new LocalServices({ dataDir: data, resources }).running(), activity => this.confirmQuit(activity)).catch(() => 'unconfirmed');
    if (outcome === 'unconfirmed') {
      const { response } = await dialog.showMessageBox({ type: 'warning', message: 'dispatch couldn’t confirm shutdown', buttons: ['Cancel', 'Quit app only'], defaultId: 0, cancelId: 0,
        detail: 'A local service may still be running. You can try quitting again or close just the app.' });
      if (response === 1) return app.exit(0);
    }
    if (outcome === 'stopped') return app.exit(0);
    this.quitting = false;
  }

  // Only the window's own local service gets the token, and only once per challenge.
  credentials(contents, details, { isProxy, host, port }) {
    const page = [...this.windows].map(window => window.owns(contents)).find(Boolean), endpoint = this.endpoints.get(page?.profileId);
    return !isProxy && details.firstAuthAttempt !== false && host === '127.0.0.1' && port === endpoint?.port ? endpoint.token : null;
  }
}

function listen(desktop) {
  const windowOf = contents => [...desktop.windows].find(window => window.owns(contents)), panelOf = contents => [...desktop.windows].find(window => window.panel?.webContents === contents);
  const fromPage = event => event.senderFrame === event.sender.mainFrame && windowOf(event.sender);
  ipcMain.on('show-profiles', event => { if (fromPage(event)) windowOf(event.sender).openPanel(); });
  ipcMain.on('open-device', (event, request) => { if (fromPage(event)) desktop.openDevice(windowOf(event.sender), request ?? {}).catch(error => desktop.fail(error)); });
  ipcMain.on('open-profile', (event, id) => { if (fromPage(event)) desktop.openProfile(windowOf(event.sender), id).catch(error => desktop.fail(error)); });
  ipcMain.on('forget-device', (event, origin) => { if (fromPage(event)) desktop.forgetDevice(windowOf(event.sender), origin).catch(error => desktop.fail(error)); });
  ipcMain.on('attention', (event, status) => { if (fromPage(event)) desktop.attention(event.sender, status ?? {}); });
  ipcMain.on('panel-state', event => { event.returnValue = panelOf(event.sender)?.panelState ?? null; });
  ipcMain.handle('panel', (event, request) => {
    const window = panelOf(event.sender);
    return window ? panelAction(desktop, window, request) : { problem: 'Open Profiles to continue.' };
  });
  app.on('login', (event, contents, details, auth, reply) => {
    const token = desktop.credentials(contents, details, auth);
    if (token) { event.preventDefault(); reply('desktop', token); }
  });
  app.on('second-instance', () => desktop.reveal());
  app.on('activate', () => desktop.reveal());
  app.on('window-all-closed', () => {});
  app.on('before-quit', () => { desktop.quitting = true; });
}

// Hidden pages keep refreshing every few seconds, so alerts arrive while the window is closed to the tray.
app.commandLine.appendSwitch('disable-features', 'IntensiveWakeUpThrottling');
mkdirSync(data, { recursive: true, mode: 0o700 });
app.setPath('userData', join(data, 'Browser'));
app.enableSandbox();
if (!app.requestSingleInstanceLock()) app.exit(0);
else {
  Menu.setApplicationMenu(null);
  const desktop = new Desktop();
  listen(desktop);
  app.whenReady().then(() => desktop.start()).catch(error => { desktop.fail(error); app.exit(1); });
}
