import { askService } from './profile-removal.mjs';
import { addProfile, localProfiles, renameProfile, selectedProfile } from './profiles.mjs';

function chosen(host, id) {
  const profile = localProfiles(host.catalog).find(item => item.id === id);
  if (!profile) throw new Error('Reopen Profiles and try again.');
  return profile;
}

// A profile that is only on another device so far gets its copy here first.
async function select(host, window, { id }) {
  const [origin, remote] = String(id).split('#');
  const opened = remote ? await askService(await host.service(selectedProfile(host.catalog)), '/api/devices/open', { origin, id: remote }) : { id };
  await host.open(chosen(host, opened.id), window);
}

const actions = {
  resize: () => {},
  close: async (host, window) => {
    const failed = window.page?.failed && window.profile.origin;
    window.closePanel();
    if (failed) await host.open(selectedProfile(host.catalog), window);
  },
  select,
  retry: (host, window) => host.open(window.profile, window),
  settings: (_host, window) => { window.closePanel(); return window.page.view.webContents.loadURL(`${window.page.origin}/setup/profiles`); },
  signout: (_host, window) => { window.closePanel(); signOut(window); },
  local: async (host, window, { name }) => {
    const { catalog, profile } = addProfile(host.catalog, { name });
    host.save(catalog);
    await host.open(profile, window);
  },
  rename: (host, window, { id, name }) => {
    host.save(renameProfile(host.catalog, chosen(host, id ?? window.profile.id).id, name));
    host.renamed(host.catalog.profiles.find(profile => profile.id === (id ?? window.profile.id)));
    window.closePanel();
  },
  report: (host, _window, { id }) => host.removal(chosen(host, id)),
  delete: (host, window, { id, erase, permanent }) => host.removeProfile(chosen(host, id), window, { erase: erase === true, permanent: permanent === true }),
};

function signOut(window) {
  if (!window.profile.origin || window.page.failed) return;
  window.page.view.webContents.executeJavaScript("(() => { const form = document.createElement('form'); form.method = 'post'; form.action = '/disconnect'; document.body.append(form); form.submit(); })()").catch(() => {});
}

// Returns the problem to show, or what the panel asked for.
export async function panelAction(host, window, data) {
  const action = Object.hasOwn(actions, data?.action) ? actions[data.action] : null;
  if (!action) return { problem: 'Unknown profile action.' };
  try { return { value: await action(host, window, data) ?? null }; }
  catch (error) { return { problem: error.message }; }
}
