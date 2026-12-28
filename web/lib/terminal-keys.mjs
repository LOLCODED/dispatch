const esc = '\x1b', arrows = { ArrowUp: 'A', ArrowDown: 'B', ArrowRight: 'C', ArrowLeft: 'D', Home: 'H', End: 'F' };
const tilde = { Insert: 2, Delete: 3, PageUp: 5, PageDown: 6, F5: 15, F6: 17, F7: 18, F8: 19, F9: 20, F10: 21, F11: 23, F12: 24 }, early = { F1: 'P', F2: 'Q', F3: 'R', F4: 'S' };
// What Control makes of the keys that are not letters.
const controls = { ' ': '\0', '@': '\0', 2: '\0', '[': esc, 3: esc, '\\': '\x1c', 4: '\x1c', ']': '\x1d', 5: '\x1d', '^': '\x1e', 6: '\x1e', _: '\x1f', '/': '\x1f', 7: '\x1f', 8: '\x7f', '?': '\x7f' };
const leftToApp = new Set(['[', ']', 'k', 'K']), macLines = { Backspace: '\x15', ArrowLeft: '\x01', ArrowRight: '\x05' };

const control = key => /^[a-z]$/i.test(key) ? String.fromCharCode(key.toUpperCase().charCodeAt(0) & 31) : controls[key] ?? null;
const modifier = ({ shiftKey, altKey, ctrlKey }) => 1 + (shiftKey ? 1 : 0) + (altKey ? 2 : 0) + (ctrlKey ? 4 : 0);

function editing({ key, shiftKey, altKey, ctrlKey }, { newline }) {
  if (key === 'Backspace') return ctrlKey ? '\x17' : altKey ? `${esc}\x7f` : '\x7f';
  if (key === 'Delete' && ctrlKey) return `${esc}d`;
  if (key === 'Tab') return shiftKey ? `${esc}[Z` : '\t';
  if (key === 'Enter') return altKey || shiftKey && newline ? `${esc}\r` : '\r';
  return key === 'Escape' ? esc : null;
}

function moving(event, { application, mac }) {
  const { key, altKey, ctrlKey, shiftKey } = event, held = modifier(event);
  if (mac && altKey && !ctrlKey && !shiftKey && ['ArrowLeft', 'ArrowRight'].includes(key)) return esc + (key === 'ArrowLeft' ? 'b' : 'f');
  if (Object.hasOwn(arrows, key)) return held > 1 ? `${esc}[1;${held}${arrows[key]}` : `${esc}${application ? 'O' : '['}${arrows[key]}`;
  if (Object.hasOwn(tilde, key)) return `${esc}[${tilde[key]}${held > 1 ? `;${held}` : ''}~`;
  if (Object.hasOwn(early, key)) return held > 1 ? `${esc}[1;${held}${early[key]}` : `${esc}O${early[key]}`;
  return null;
}

// What a key press sends to the program, as in other terminals. Null leaves the key to the app around the terminal.
// Ctrl+Backspace and Ctrl+Delete remove a word in every shell and agent this way, as in the terminal of VS Code.
export function terminalInput(event, { application = false, mac = false, newline = false } = {}) {
  const { key, ctrlKey, altKey, metaKey, shiftKey } = event;
  if (metaKey) return mac && !ctrlKey && !altKey && !shiftKey ? macLines[key] ?? null : null;
  if (ctrlKey && !altKey && leftToApp.has(key)) return null;
  const known = editing(event, { newline }) ?? moving(event, { application, mac });
  if (known !== null) return known;
  if ([...key].length !== 1) return null;
  // AltGr reports Ctrl and Alt together, and Option on a Mac writes a letter of its own.
  if (event.getModifierState?.('AltGraph') || mac && altKey && !ctrlKey) return key;
  const input = ctrlKey ? control(key) : key;
  return input !== null && altKey ? esc + input : input;
}

// Shift with these reads back through what scrolled away. A full-screen program has no such lines, so it gets the key.
export function scrollTo({ key, shiftKey, ctrlKey, altKey, metaKey }, { scroll = 0, rows = 24, alternate = false }) {
  if (!shiftKey || ctrlKey || altKey || metaKey || alternate) return null;
  const places = { PageUp: scroll + rows - 1, PageDown: Math.max(0, scroll - rows + 1), Home: 1_000_000, End: 0 };
  return Object.hasOwn(places, key) ? places[key] : null;
}
