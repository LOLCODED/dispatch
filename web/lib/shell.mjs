// The desktop app around the page: Electron on Linux, WebKit on macOS, or none in a browser.
const electron = () => globalThis.window?.dispatchShell;
const webkit = () => globalThis.window?.webkit?.messageHandlers;

export const profileName = () => electron()?.profileName() ?? globalThis.window?.dispatchProfile;

export function onProfileName(listener) {
  if (electron()) return electron().onProfileName(listener);
  window.addEventListener('dispatch-profile', listener);
  return () => window.removeEventListener('dispatch-profile', listener);
}

// The Linux app knows whether this page is the first of the launch. Elsewhere every new page session counts.
export const isLaunch = () => electron()?.isLaunch?.() ?? true;

export const canSwitchProfiles = () => Boolean(electron() || webkit()?.profiles);
export const showProfiles = () => electron() ? electron().showProfiles() : webkit()?.profiles.postMessage('show');
// A server's own screen stays in this window where the app can come back from it, and opens in a browser otherwise.
export function openDevice(origin, url, name) {
  if (electron()?.openDevice) return electron().openDevice(origin, url, name);
  if (webkit()?.device) return webkit().device.postMessage({ origin, url });
  window.open(url, '_blank', 'noopener');
}
// Shows a profile of this computer in this window. A browser has no windows for them, so its page starts again instead.
export function showProfile(id) {
  if (electron()?.openProfile) return electron().openProfile(id);
  if (webkit()?.profiles) return webkit().profiles.postMessage({ open: id });
  location.assign('/');
}
export const forgetDevice = origin => electron()?.forgetDevice?.(origin) ?? webkit()?.device?.postMessage({ forget: origin });
export const lacksDictation = () => Boolean(electron());
export const reportAttention = status => electron()?.attention(status);
export const sendToPanelHost = data => window.dispatchPanel ? window.dispatchPanel.send(data) : webkit().panel.postMessage(data);

export const isMac = (platform = globalThis.navigator?.platform ?? '') => /Mac|iPhone|iPad/.test(platform);

// Terminals need plain Ctrl+letter, so app shortcuts off the Mac add Shift.
export function appShortcut(event, letter, mac = isMac()) {
  if (event.key.toLowerCase() !== letter || event.altKey) return false;
  return event.metaKey || (!mac && event.ctrlKey && event.shiftKey);
}

export const appShortcutLabel = (letter, mac = isMac()) => mac ? `⌘${letter}` : `Ctrl+Shift+${letter}`;
export const searchShortcutLabel = (mac = isMac()) => mac ? '⌘ K' : 'Ctrl K';
