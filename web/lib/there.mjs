// A chat that lives on another device is this same app in a frame. Its requests go to that device, through this one.
const place = /^\/there\/[a-z0-9.-]+(?::\d+)?(?=\/)/, staysInFrame = /^\/(?:chat|runs|sessions)(?:[/?#]|$)/;
const base = globalThis.location?.pathname.match(place)?.[0] ?? '';
export const framed = Boolean(base);
export const there = path => base && !path.startsWith(`${base}/`) ? base + path : path;
export const pathNow = () => location.pathname.replace(place, '');
export const frameOf = (origin, path) => `/there/${new URL(origin).host}${path}`;

export const leaveEvent = 'dispatch-leave-frame';
const terminalLink = /^\/sessions\?open=([a-f0-9-]+)$/;
export const terminalIn = path => path.match(terminalLink)?.[1];
const embedded = () => framed && window.parent !== window;
// True when the app around the frame says that it took the link.
const askParent = path => !window.parent.dispatchEvent(new CustomEvent(leaveEvent, { detail: path, cancelable: true }));
// The rest of the app stays with this computer, so a link to it opens around the frame.
export function leavesFrame(path) {
  if (!framed) return false;
  if (staysInFrame.test(path)) return embedded() && terminalLink.test(path) && askParent(path);
  if (embedded()) askParent(path); else location.assign(path);
  return true;
}

// Shortcuts of the app around it keep working while the frame has the keyboard.
export function passShortcuts() {
  if (!embedded()) return;
  window.addEventListener('keydown', event => {
    if (event.defaultPrevented || !(event.metaKey || event.ctrlKey)) return;
    const { key, code, metaKey, ctrlKey, shiftKey, altKey } = event;
    if (!window.parent.dispatchEvent(new KeyboardEvent('keydown', { key, code, metaKey, ctrlKey, shiftKey, altKey, bubbles: true, cancelable: true }))) event.preventDefault();
  });
}
