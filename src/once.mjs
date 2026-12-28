// Work asked for again under the same key, because its answer got lost, is done once and gives the same answer. What failed may be tried again.
export class Once {
  known = new Map();
  constructor(kept = 500) { this.kept = kept; }
  do(key, work) {
    if (this.known.has(key)) return this.known.get(key);
    const done = Promise.resolve().then(work);
    this.known.set(key, done);
    done.catch(() => this.known.delete(key));
    if (this.known.size > this.kept) this.known.delete(this.known.keys().next().value);
    return done;
  }
}
