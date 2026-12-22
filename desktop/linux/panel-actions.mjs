import { addProfile, forgetProfile, renameProfile } from './profiles.mjs';

const actions = {
  resize: () => {},
  close: async (host, window) => {
    const failed = window.page?.failed && window.profile.origin;
    window.closePanel();
    if (failed) await host.open(host.catalog.profiles[0], window);
  },
  select: async (host, window, { id }) => {
    const profile = host.catalog.profiles.find(item => item.id === id);
    if (!profile) throw new Error('Reopen Profiles and try again.');
    await host.open(profile, window);
  },
  retry: (host, window) => host.open(window.profile, window),
  sharing: (_host, window) => { window.closePanel(); return window.page.view.webContents.loadURL(`${window.page.origin}/setup#sharing`); },
  signout: (_host, window) => { window.closePanel(); signOut(window); },
  forget: async (host, window) => {
    const { profile } = window;
    host.save(forgetProfile(host.catalog, profile.id));
    await host.open(host.catalog.profiles[0], window);
    await host.erase(profile);
  },
  local: (host, window, { name }) => add(host, window, { name }),
  server: (host, window, { name, address }) => add(host, window, { name, address: String(address ?? '') }),
  rename: (host, window, { name }) => {
    host.save(renameProfile(host.catalog, window.profile.id, name));
    host.renamed(host.catalog.profiles.find(profile => profile.id === window.profile.id));
    window.closePanel();
  },
};

async function add(host, window, fields) {
  const { catalog, profile } = addProfile(host.catalog, fields);
  host.save(catalog);
  await host.open(profile, window);
}

function signOut(window) {
  if (!window.profile.origin || window.page.failed) return;
  window.page.view.webContents.executeJavaScript("(() => { const form = document.createElement('form'); form.method = 'post'; form.action = '/disconnect'; document.body.append(form); form.submit(); })()").catch(() => {});
}

// Returns the problem to show, or null when the action worked.
export async function panelAction(host, window, data) {
  const action = Object.hasOwn(actions, data?.action) ? actions[data.action] : null;
  if (!action) return 'Unknown profile action.';
  try { await action(host, window, data); return null; }
  catch (error) { return error.message; }
}
