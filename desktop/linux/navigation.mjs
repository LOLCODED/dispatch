// Where a page may go. Everything else opens in the browser, or nowhere.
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
