// Runs inside a shown page: turns the children of an element into pieces the operator can move, resize, copy, order and remove.
(() => {
  const edges = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'], smallest = 8, reach = 6, kept = 200;
  const css = `.board-host{position:relative;overflow:hidden;border:1px solid var(--border);border-radius:8px;touch-action:none;user-select:none;outline:none}.board-host>.board{position:absolute;left:0;top:0;transform-origin:0 0;margin:0;max-width:none}
.board>.board-piece{position:absolute;margin:0;max-width:none;max-height:none;cursor:move}.board>.board-piece *{pointer-events:none}.board-mark{position:absolute;outline:1.5px solid var(--primary);pointer-events:none}
.board-mark i{position:absolute;width:12px;height:12px;margin:-6px;border:2px solid var(--primary);border-radius:3px;background:var(--background);pointer-events:auto}.board-line{position:absolute;background:var(--attention);pointer-events:none}
.board-bar{display:flex;flex-wrap:wrap;align-items:center;gap:4px;margin:8px 0}.board-bar button{display:grid;place-items:center;width:32px;height:32px;padding:0}.board-bar button:disabled{opacity:.4;cursor:default}.board-bar output{margin-left:8px;color:var(--muted-foreground);font-size:12px}.board-palette>*{cursor:grab;touch-action:none}`;
  const icons = {
    undo: ['Undo', 'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3'], redo: ['Redo', 'm15 14 5-5-5-5M20 9H10a6 6 0 0 0 0 12h3'], front: ['Bring to front', 'M12 19V5m-6 6 6-6 6 6'], back: ['Send to back', 'M12 5v14m-6-6 6 6 6-6'],
    copy: ['Duplicate', 'M9 9h11v11H9zM5 15H4V4h11v1'], remove: ['Remove', 'M4 7h16M9 7V4h6v3m-8 0 1 13h8l1-13'],
  };
  const make = (tag, className, parent) => { const node = document.createElement(tag); node.className = className; parent?.append(node); return node; };
  const nameOf = (node, index) => node.dataset.name || node.id || node.getAttribute('aria-label') || node.textContent.trim().slice(0, 40) || `Piece ${index + 1}`;

  class Board {
    constructor(element, { width, height, grid = 1, palette, onChange } = {}) {
      if (!document.getElementById('board-style')) { const style = make('style', '', document.head); style.id = 'board-style'; style.textContent = css; }
      Object.assign(this, { element, grid, onChange, pieces: [], chosen: new Set(), done: [], undone: [] });
      const box = element.getBoundingClientRect();
      this.width = width ?? Math.round(box.width); this.height = height ?? Math.max(200, Math.round(box.height));
      this.bar = make('div', 'board-bar'); this.host = make('div', 'board-host');
      element.replaceWith(this.bar, this.host); this.host.append(element); this.host.tabIndex = 0;
      element.classList.add('board'); Object.assign(element.style, { width: `${this.width}px`, height: `${this.height}px` });
      this.over = make('div', '', this.host);
      this.adopt([...element.children].filter(node => !('fixed' in node.dataset)));
      this.start = this.state();
      this.buttons(); this.listen();
      if (palette) this.stock(palette);
      new ResizeObserver(() => this.fit()).observe(this.host); this.fit();
    }
    fit() {
      this.scale = Math.min(1, this.host.clientWidth / this.width) || 1;
      this.element.style.transform = `scale(${this.scale})`; this.host.style.height = `${Math.ceil(this.height * this.scale)}px`; this.mark();
    }
    // Everything is measured before anything is moved, since taking one piece out of the flow shifts the rest.
    adopt(nodes) {
      const spots = nodes.map(node => ({ x: node.offsetLeft, y: node.offsetTop, w: node.offsetWidth, h: node.offsetHeight }));
      return nodes.map((node, index) => {
        const piece = { node, name: nameOf(node, this.pieces.length), ...spots[index], z: this.pieces.length + 1, gone: false };
        node.classList.add('board-piece'); node.style.boxSizing = 'border-box'; node.style.inset = 'auto';
        this.pieces.push(piece); this.place(piece); return piece;
      });
    }
    place({ node, x, y, w, h, z, gone }) { Object.assign(node.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px`, zIndex: z, display: gone ? 'none' : '' }); }
    state() { return new Map(this.pieces.map(({ x, y, w, h, z, gone, ...piece }) => [piece.node, { x, y, w, h, z, gone }])); }
    restore(state) { for (const piece of this.pieces) { Object.assign(piece, state.get(piece.node) ?? { gone: true }); this.place(piece); } this.chosen.clear(); this.changed(); }
    remember() { this.done.push(this.state()); if (this.done.length > kept) this.done.shift(); this.undone = []; }
    step(from, to) { if (!from.length) return; to.push(this.state()); this.restore(from.pop()); }
    undo() { this.step(this.done, this.undone); }
    redo() { this.step(this.undone, this.done); }
    changed() { this.mark(); this.onChange?.(this.layout()); }
    selected() { return [...this.chosen].filter(piece => !piece.gone); }
    edit(change) { const pieces = this.selected(); if (!pieces.length) return; this.remember(); change(pieces); pieces.forEach(piece => this.place(piece)); this.changed(); }
    order(top) { this.edit(pieces => { const levels = this.pieces.map(piece => piece.z), edge = top ? Math.max(...levels) : Math.min(...levels); pieces.forEach((piece, index) => { piece.z = top ? edge + index + 1 : edge - index - 1; }); }); }
    remove() { this.edit(pieces => pieces.forEach(piece => { piece.gone = true; })); this.chosen.clear(); this.mark(); }
    copy() {
      const pieces = this.selected(); if (!pieces.length) return;
      this.remember();
      this.chosen = new Set(pieces.map(({ node, name, x, y, w, h }) => this.add(node.cloneNode(true), { name, x: x + 16, y: y + 16, w, h })));
      this.changed();
    }
    add(node, { name = nameOf(node, this.pieces.length), x = 0, y = 0, w, h } = {}) {
      this.element.append(node); node.style.display = '';
      const [piece] = this.adopt([node]), same = this.pieces.filter(item => item !== piece && item.name.replace(/ \d+$/, '') === name).length;
      Object.assign(piece, { name: same ? `${name} ${same + 1}` : name, x, y, w: w ?? piece.w, h: h ?? piece.h, z: Math.max(0, ...this.pieces.map(item => item.z)) + 1, added: true });
      this.place(piece); return piece;
    }
    stock(palette) {
      palette.classList.add('board-palette');
      palette.addEventListener('pointerdown', event => {
        const item = [...palette.children].find(child => child.contains(event.target)); if (!item) return;
        event.preventDefault(); this.remember();
        const box = item.getBoundingClientRect(), at = this.point(event), piece = this.add(item.cloneNode(true), { name: nameOf(item, 0), w: box.width, h: box.height });
        Object.assign(piece, this.within({ ...piece, x: at.x - piece.w / 2, y: at.y - piece.h / 2 })); this.place(piece);
        this.chosen = new Set([piece]); this.changed(); this.drag(event, null, false);
      });
    }
    point({ clientX, clientY }) { const box = this.host.getBoundingClientRect(); return { x: (clientX - box.left) / this.scale, y: (clientY - box.top) / this.scale }; }
    within({ x, y, w, h }) { return { x: Math.round(Math.min(Math.max(x, 0), Math.max(0, this.width - w))), y: Math.round(Math.min(Math.max(y, 0), Math.max(0, this.height - h))) }; }
    // The nearest edge or middle of another piece or of the board wins; without one the grid does.
    snap(axis, points) {
      const size = axis === 'x' ? 'w' : 'h', full = axis === 'x' ? this.width : this.height, near = reach / this.scale;
      const lines = [0, full / 2, full, ...this.pieces.filter(piece => !piece.gone && !this.chosen.has(piece)).flatMap(piece => [piece[axis], piece[axis] + piece[size] / 2, piece[axis] + piece[size]])];
      let best = null;
      for (const point of points) for (const line of lines) if (Math.abs(line - point) < Math.abs(best?.by ?? near)) best = { by: line - point, line };
      return best ?? { by: Math.round(points[0] / this.grid) * this.grid - points[0], line: null };
    }
    move(from, dx, dy, free) {
      const [lead] = from, at = { x: lead.x + dx, y: lead.y + dy }, snaps = free ? null : { x: this.snap('x', [at.x, at.x + lead.w / 2, at.x + lead.w]), y: this.snap('y', [at.y, at.y + lead.h / 2, at.y + lead.h]) };
      for (const item of from) { Object.assign(item.piece, this.within({ ...item, x: item.x + dx + (snaps?.x.by ?? 0), y: item.y + dy + (snaps?.y.by ?? 0) })); this.place(item.piece); }
      this.mark(snaps);
    }
    resize([from], edge, dx, dy, { free, even }) {
      const next = { ...from }, snaps = {};
      for (const [axis, size, low, high, by] of [['x', 'w', 'w', 'e', dx], ['y', 'h', 'n', 's', dy]]) {
        const first = edge.includes(low), last = edge.includes(high); if (!first && !last) continue;
        const line = (first ? from[axis] : from[axis] + from[size]) + by, snap = snaps[axis] = free || even ? { by: 0 } : this.snap(axis, [line]), end = line + snap.by;
        if (first) { const start = Math.max(0, Math.min(end, from[axis] + from[size] - smallest)); next[size] = from[axis] + from[size] - start; next[axis] = start; }
        else next[size] = Math.max(smallest, Math.min(end, axis === 'x' ? this.width : this.height) - from[axis]);
      }
      if (even && edge.length === 2) next.h = next.w * from.h / from.w;
      for (const key of ['x', 'y', 'w', 'h']) from.piece[key] = Math.round(next[key]);
      this.place(from.piece); this.mark(snaps);
    }
    drag(event, edge, record = true) {
      const from = this.selected().map(piece => ({ piece, x: piece.x, y: piece.y, w: piece.w, h: piece.h })), start = this.point(event), stop = new AbortController(), { signal } = stop;
      let moved = !record;
      const follow = next => {
        const at = this.point(next), dx = at.x - start.x, dy = at.y - start.y;
        if (!moved && Math.hypot(dx, dy) * this.scale < 3) return;
        if (!moved) { this.remember(); moved = true; }
        if (edge) this.resize(from, edge, dx, dy, { free: next.altKey, even: next.shiftKey }); else this.move(from, dx, dy, next.altKey);
      };
      const end = () => { stop.abort(); if (moved) this.changed(); };
      addEventListener('pointermove', follow, { signal }); addEventListener('pointerup', end, { signal }); addEventListener('pointercancel', end, { signal });
    }
    listen() {
      this.host.addEventListener('pointerdown', event => {
        if (event.button) return;
        this.host.focus({ preventScroll: true }); event.preventDefault();
        const edge = event.target.dataset?.edge; if (edge) return this.drag(event, edge);
        const piece = this.pieces.find(item => item.node.contains(event.target));
        if (!piece) { this.chosen.clear(); return this.mark(); }
        if (event.shiftKey) { if (!this.chosen.delete(piece)) this.chosen.add(piece); } else if (!this.chosen.has(piece)) this.chosen = new Set([piece]);
        this.mark(); if (this.chosen.size) this.drag(event, null);
      });
      this.host.addEventListener('keydown', event => this.key(event));
    }
    key(event) {
      const command = event.ctrlKey || event.metaKey, letter = event.key.toLowerCase(), by = event.shiftKey ? 10 : 1;
      const arrows = { ArrowLeft: [-by, 0], ArrowRight: [by, 0], ArrowUp: [0, -by], ArrowDown: [0, by] }[event.key];
      if (arrows && this.chosen.size) this.edit(pieces => pieces.forEach(piece => Object.assign(piece, this.within({ ...piece, x: piece.x + arrows[0], y: piece.y + arrows[1] }))));
      else if (['Delete', 'Backspace'].includes(event.key)) this.remove();
      else if (command && letter === 'z') event.shiftKey ? this.redo() : this.undo();
      else if (command && letter === 'd') this.copy();
      else if (command && letter === 'a') { this.chosen = new Set(this.pieces.filter(piece => !piece.gone)); this.mark(); }
      else return;
      event.preventDefault();
    }
    buttons() {
      const act = { undo: () => this.undo(), redo: () => this.redo(), front: () => this.order(true), back: () => this.order(false), copy: () => this.copy(), remove: () => this.remove() };
      this.tools = Object.entries(icons).map(([id, [label, path]]) => {
        const button = make('button', '', this.bar);
        Object.assign(button, { type: 'button', title: label, onclick: act[id], innerHTML: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>` });
        button.setAttribute('aria-label', label); return [id, button];
      });
      this.said = make('output', '', this.bar);
    }
    mark(snaps) {
      this.over.replaceChildren();
      const chosen = this.selected(), { scale } = this;
      for (const { x, y, w, h } of chosen) {
        const box = make('div', 'board-mark', this.over);
        Object.assign(box.style, { left: `${x * scale}px`, top: `${y * scale}px`, width: `${w * scale}px`, height: `${h * scale}px`, zIndex: 1 });
        if (chosen.length === 1) for (const edge of edges) { const grip = make('i', '', box); grip.dataset.edge = edge; Object.assign(grip.style, { left: edge.includes('w') ? 0 : edge.includes('e') ? '100%' : '50%', top: edge.includes('n') ? 0 : edge.includes('s') ? '100%' : '50%', cursor: `${edge}-resize` }); }
      }
      for (const [axis, snap] of Object.entries(snaps ?? {})) if (Number.isFinite(snap?.line)) Object.assign(make('div', 'board-line', this.over).style, axis === 'x' ? { left: `${snap.line * scale}px`, top: 0, width: '1px', height: '100%' } : { top: `${snap.line * scale}px`, left: 0, height: '1px', width: '100%' });
      for (const [id, button] of this.tools ?? []) button.disabled = id === 'undo' ? !this.done.length : id === 'redo' ? !this.undone.length : !chosen.length;
      if (this.said) this.said.textContent = chosen.length === 1 ? `${chosen[0].name} · ${chosen[0].x}, ${chosen[0].y} · ${chosen[0].w} × ${chosen[0].h}` : chosen.length ? `${chosen.length} selected` : '';
    }
    layout() {
      const round = value => Math.round(value * 1e4) / 1e4, shown = this.pieces.filter(piece => !piece.gone).sort((a, b) => a.z - b.z);
      return { width: this.width, height: this.height, pieces: shown.map(({ node, name, x, y, w, h, added }, index) => ({ name, x, y, width: w, height: h, order: index, relative: { x: round(x / this.width), y: round(y / this.height), width: round(w / this.width), height: round(h / this.height) }, ...(this.changesOf({ node, x, y, w, h, added }) && { changed: this.changesOf({ node, x, y, w, h, added }) }) })), removed: this.pieces.filter(piece => piece.gone && !piece.added).map(piece => piece.name) };
    }
    changesOf({ node, x, y, w, h, added }) {
      if (added) return 'added';
      const before = this.start.get(node), moved = before.x !== x || before.y !== y, resized = before.w !== w || before.h !== h;
      return [moved && 'moved', resized && 'resized'].filter(Boolean).join(' and ') || null;
    }
    summary() {
      const { pieces, removed } = this.layout(), groups = new Map();
      for (const { name, changed } of pieces) if (changed) groups.set(changed, [...groups.get(changed) ?? [], name]);
      if (removed.length) groups.set('removed', removed);
      const said = [...groups].map(([what, names]) => `${what} ${names.slice(0, 8).join(', ')}${names.length > 8 ? ` and ${names.length - 8} more` : ''}`).join('; ');
      return said ? said[0].toUpperCase() + said.slice(1) : 'Keep it as it is';
    }
    answer(note = '') { window.dispatch.answer([this.summary(), note].filter(Boolean).join('. '), this.layout()); }
  }
  window.dispatch.board = (element, options) => new Board(typeof element === 'string' ? document.querySelector(element) : element, { ...options, palette: typeof options?.palette === 'string' ? document.querySelector(options.palette) : options?.palette });
})();
