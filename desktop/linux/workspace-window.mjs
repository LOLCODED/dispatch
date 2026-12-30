import { BaseWindow, clipboard, desktopCapturer, Menu, nativeTheme, session, shell, WebContentsView } from 'electron';
import { join } from 'node:path';
import { appProfiles, switcherProfiles } from '../../src/devices/app-profiles.mjs';
import { contextMenuItems } from './context-menu.mjs';
import { externalAddress, sameOrigin, shellShortcut, windowPlace } from './navigation.mjs';
import { askService } from './profile-removal.mjs';
import { primaryId, profileDirectory, selectedProfile } from './profiles.mjs';
import { runningEndpoint } from './service.mjs';

const here = import.meta.dirname, aborted = -3, allowedPermissions = ['clipboard-sanitized-write', 'fullscreen', 'display-capture'];
const prepared = new Set();

// On Wayland the system shows its own picker and hands over one choice. Elsewhere a menu lists the windows.
async function chooseWindow(_request, reply) {
  const sources = await desktopCapturer.getSources({ types: ['window', 'screen'], thumbnailSize: { width: 0, height: 0 } }).catch(() => []);
  const give = source => { try { reply(source ? { video: source } : {}); } catch { /* A refused request throws in the main process, the page is told. */ } };
  if (sources.length < 2) { give(sources[0]); return; }
  let chosen = null;
  Menu.buildFromTemplate(sources.map(source => ({ label: source.name.slice(0, 80) || 'A window', click: () => { chosen = source; } }))).popup({ callback: () => setTimeout(() => give(chosen), 0) });
}

export function profileSession(profile) {
  const partition = session.fromPartition(profile.id === primaryId ? 'persist:primary' : `persist:${profile.id}`);
  if (prepared.has(partition)) return partition;
  prepared.add(partition);
  partition.setPermissionRequestHandler((_contents, permission, reply) => reply(allowedPermissions.includes(permission)));
  partition.setPermissionCheckHandler((_contents, permission) => allowedPermissions.includes(permission));
  partition.setDisplayMediaRequestHandler(chooseWindow);
  return partition;
}

// One window holding a page per visited profile, so switching back keeps drafts and scroll position.
export class WorkspaceWindow {
  pages = new Map();
  panel = null;
  profile = null;

  constructor(host, place) {
    this.host = host;
    this.window = new BaseWindow({ width: 1200, height: 800, minWidth: 360, minHeight: 480, title: 'dispatch', icon: join(host.resources, 'icon.png'), backgroundColor: '#141715', ...place });
    this.window.on('resize', () => this.layout());
    this.window.on('focus', () => { (this.panel ?? this.page?.view)?.webContents.focus(); host.focused(this); });
    this.window.on('close', event => { if (host.keepOpen(this)) { event.preventDefault(); this.window.hide(); } });
    this.window.on('closed', () => this.dispose());
  }

  get page() { return this.pages.get(this.profile?.id); }

  layout() {
    const { width, height } = this.window.getContentBounds();
    for (const view of this.window.contentView.children) view.setBounds({ x: 0, y: 0, width, height });
  }

  show(profile, origin, address = origin) {
    this.closePanel();
    let page = this.pages.get(profile.id);
    if (page?.view.webContents.isDestroyed()) { this.pages.delete(profile.id); page = null; }
    const load = !page || page.origin !== origin || page.failed || address !== origin;
    page ??= this.addPage(profile);
    if (this.page && this.page !== page) this.page.view.setVisible(false);
    Object.assign(page, { origin, failed: false });
    this.profile = profile;
    page.view.setVisible(true);
    this.rename(profile);
    this.layout();
    if (load) page.view.webContents.loadURL(address).catch(() => {});
    this.reveal();
    page.view.webContents.focus();
  }

  reveal() {
    if (this.window.isMinimized()) this.window.restore();
    this.window.show();
    this.window.focus();
  }

  rename(profile) {
    if (profile.id === this.profile?.id) { this.profile = profile; this.window.setTitle(`dispatch · ${profile.name}`); }
    this.pages.get(profile.id)?.view.webContents.send('profile-name', profile.name);
  }

  addPage(profile) {
    const view = new WebContentsView({ webPreferences: { session: profileSession(profile), preload: join(here, 'preload.cjs'), additionalArguments: [`--dispatch-profile=${encodeURIComponent(profile.name)}`, ...(this.host.launched ? [] : ['--dispatch-launch'])] } });
    const page = { view, profileId: profile.id, origin: null, failed: false };
    this.host.launched = true;
    this.pages.set(profile.id, page);
    this.window.contentView.addChildView(view);
    this.guard(page);
    return page;
  }

  guard(page) {
    const { webContents } = page.view;
    const stay = event => {
      if (sameOrigin(event.url, page.origin)) return;
      event.preventDefault();
      if (event.type !== 'will-redirect' && externalAddress(event.url)) shell.openExternal(event.url);
    };
    webContents.on('will-navigate', stay);
    webContents.on('will-redirect', event => { if (event.isMainFrame) stay(event); });
    webContents.on('did-fail-load', (_event, code, description, _url, mainFrame) => {
      if (!mainFrame || code === aborted) return;
      page.failed = true;
      if (page === this.page) this.host.unreachable(this, description);
    });
    webContents.on('destroyed', () => { if (page === this.page && !this.window.isDestroyed()) this.window.close(); });
    webContents.setWindowOpenHandler(({ url, features }) => {
      if (sameOrigin(url, page.origin)) this.host.detach(page, url, windowPlace(features));
      else if (externalAddress(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
    this.shortcuts(webContents);
    this.contextMenu(webContents);
  }

  shortcuts(webContents) {
    webContents.on('before-input-event', (event, input) => {
      const action = shellShortcut(input);
      if (!action) return;
      event.preventDefault();
      if (action === 'close') this.window.close();
      else if (action === 'inspect') webContents.toggleDevTools();
      else this.host.shortcut(action);
    });
  }

  contextMenu(webContents) {
    webContents.on('context-menu', async (_event, params) => {
      const inTerminal = await webContents.executeJavaScript("Boolean(document.activeElement?.matches('.desk-screen'))").catch(() => false);
      if (this.window.isDestroyed() || webContents.isDestroyed()) return;
      const items = contextMenuItems(params, webContents, { inTerminal, copyText: text => clipboard.writeText(text) });
      if (items.length) Menu.buildFromTemplate(items).popup({ window: this.window });
    });
  }

  async openPanel(screen = 'list', problem = '', target = null) {
    this.closePanel();
    if (!this.page) return;
    const [dark, profiles] = await Promise.all([this.dark(), this.listed()]);
    if (this.window.isDestroyed() || this.panel) return;
    const panel = new WebContentsView({ webPreferences: { partition: 'profile-panel', preload: join(here, 'panel-preload.cjs') } });
    this.panel = panel;
    const device = this.profile.origin ? { name: this.profile.name, host: new URL(this.profile.origin).host } : null;
    this.panelState = { profiles, current: this.profile.id, screen, problem, target, dark, onDevice: device };
    panel.setBackgroundColor('#00000000');
    panel.webContents.on('will-navigate', event => event.preventDefault());
    panel.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    this.shortcuts(panel.webContents);
    this.contextMenu(panel.webContents);
    this.window.contentView.addChildView(panel);
    this.layout();
    await panel.webContents.loadFile(join(this.host.resources, 'panel.html')).catch(() => {});
    if (this.panel === panel) panel.webContents.focus();
  }

  // A profile's service knows which devices are online. Without one, the profiles on this computer are still listed.
  async listed() {
    const endpoint = runningEndpoint(profileDirectory(this.host.data, selectedProfile(this.host.catalog)));
    const here = () => switcherProfiles({ profiles: appProfiles(this.host.data), servers: [] });
    return endpoint ? askService(endpoint, '/api/devices/panel').catch(here) : here();
  }

  // A page that failed to load has no theme, so the last one seen stands in for it.
  async dark() {
    const theme = this.page.failed ? null : await this.page.view.webContents.executeJavaScript('document.documentElement.dataset.theme').catch(() => null);
    if (theme) this.host.dark = theme === 'dark';
    return this.host.dark ?? nativeTheme.shouldUseDarkColors;
  }

  closePanel() {
    const panel = this.panel;
    this.panel = null;
    if (!panel) return;
    this.window.contentView.removeChildView(panel);
    // The panel is still waiting for the reply to the action that closed it.
    setImmediate(() => panel.webContents?.close());
    this.page?.view.webContents.focus();
  }

  forget(profileId) {
    const page = this.pages.get(profileId);
    if (!page) return;
    this.pages.delete(profileId);
    this.window.contentView.removeChildView(page.view);
    page.view.webContents.close();
  }

  owns(contents) { return [...this.pages.values()].find(page => page.view.webContents === contents); }

  dispose() {
    for (const { view } of this.pages.values()) view.webContents?.close();
    this.panel?.webContents?.close();
    this.pages.clear();
    this.host.closed(this);
  }
}
