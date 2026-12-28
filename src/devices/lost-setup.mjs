const checksBefore = 2;

// What worked on this device and stopped working: a sign-in that ran out, a tool that is gone. One bad answer can be a hiccup, so it takes two.
export class LostSetup {
  misses = new Map();
  constructor(store) { this.store = store; }
  get #known() { return this.store.state.setUpHere ??= {}; }

  // Something turned off or removed since then is not missing.
  note(kind, items) {
    const known = this.#known, before = JSON.stringify(known), prefix = `${kind}:`, now = new Set(items.map(({ id }) => prefix + id));
    for (const key of Object.keys(known)) if (key.startsWith(prefix) && !now.has(key)) delete known[key];
    for (const { id, name, ready } of items) {
      const key = prefix + id, misses = ready ? 0 : (this.misses.get(key) ?? 0) + 1;
      this.misses.set(key, misses);
      if (ready) known[key] = { name };
      else if (known[key] && !known[key].since && misses >= checksBefore) known[key].since = new Date().toISOString();
    }
    if (JSON.stringify(known) !== before) this.store.save();
  }
  // Worth another look soon: it just stopped, or someone may be signing in right now.
  waits(kind) { return Object.keys(this.#known).some(key => key.startsWith(`${kind}:`) && this.misses.get(key) > 0); }
  list() { return Object.entries(this.#known).filter(([, { since }]) => since).map(([key, { name, since }]) => { const [kind, id] = key.split(':'); return { key: `missing:${key}:${since}`, kind, what: id, name, at: since }; }); }
}
