// Puts the pictures of a live stream back together, whatever pieces they arrive in.
export function frameReader(onFrame) {
  let held = new Uint8Array(0);
  return piece => {
    const bytes = new Uint8Array(held.length + piece.length);
    bytes.set(held); bytes.set(piece, held.length); held = bytes;
    while (held.length >= 4) {
      const size = new DataView(held.buffer, held.byteOffset).getUint32(0);
      if (held.length < size + 4) return;
      onFrame(held.slice(4, size + 4)); held = held.slice(size + 4);
    }
  };
}

export function pagePoint({ clientX, clientY }, box, { width, height }) {
  const at = (value, start, shown, real) => Math.round(Math.min(1, Math.max(0, (value - start) / shown)) * real);
  return { x: at(clientX, box.left, box.width, width), y: at(clientY, box.top, box.height, height) };
}

const modifiers = [['ctrlKey', 'Control'], ['altKey', 'Alt'], ['shiftKey', 'Shift'], ['metaKey', 'Meta']];
const lone = new Set(['Control', 'Alt', 'Shift', 'Meta', 'AltGraph', 'CapsLock', 'Dead', 'Process', 'Unidentified']);

// Letters arrive as text, so every keyboard layout works; only named keys and shortcuts are sent as keys.
export function keyEvent(event) {
  if (lone.has(event.key) || event.isComposing) return null;
  const shortcut = event.ctrlKey !== event.altKey && event.ctrlKey || event.metaKey;
  if (event.key.length === 1 && (!shortcut || event.key.toLowerCase() === 'v')) return null;
  return { type: 'key', key: [...modifiers.filter(([flag]) => event[flag]).map(([, name]) => name), event.key].join('+') };
}
