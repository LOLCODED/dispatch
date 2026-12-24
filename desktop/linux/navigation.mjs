// Where a page may go. Everything else opens in the browser, or nowhere.
// Where a page asked for its new window, such as a tab dropped outside. Wayland places windows itself and ignores this.
export function windowPlace(features = '') {
  const { left, top, width, height } = Object.fromEntries([...features.matchAll(/(left|top|width|height)=(-?\d+)/g)].map(([, name, value]) => [name, Number(value)]));
  return [left, top, width, height].every(Number.isFinite) ? { x: left, y: top, width, height } : {};
}

export function sameOrigin(address, origin) {
  try {
    const url = new URL(address);
    return url.origin === new URL(origin).origin && !url.username && !url.password;
  } catch { return false; }
}

export function externalAddress(address) {
  try { return ['http:', 'https:'].includes(new URL(address).protocol); } catch { return false; }
}

const shellShortcuts = { n: 'window', w: 'close', q: 'quit', i: 'inspect' };

// Terminals own plain Ctrl shortcuts, so the app uses Ctrl+Shift.
export const shellShortcut = ({ type, control, shift, alt, meta, key }) => type === 'keyDown' && control && shift && !alt && !meta ? shellShortcuts[key.toLowerCase()] ?? null : null;
