// Asks each device again and again, every one at its own pace, so one that hangs or sleeps never holds up the others.
export class Rounds {
  loops = new Map();
  constructor({ keys, visit, pace }) { Object.assign(this, { keys, visit, pace }); }

  get(key) { return this.loops.get(key); }
  schedule(after) {
    if (this.stopped) return;
    const keys = this.keys();
    for (const [key, { timer }] of this.loops) if (!keys.includes(key)) { clearTimeout(timer); this.loops.delete(key); }
    for (const key of keys) this.plan(key, after);
  }
  // What was asked for during a visit may have come too late for it, so another one follows at once.
  plan(key, after) {
    if (!this.loops.has(key)) this.loops.set(key, { delay: 0 });
    const loop = this.loops.get(key);
    if (loop.running) { loop.again ||= after === 0; return; }
    clearTimeout(loop.timer);
    loop.timer = setTimeout(() => this.run(key, loop), after ?? loop.delay);
    loop.timer.unref();
  }
  async run(key, loop) {
    loop.running = Promise.resolve(this.visit(key)).catch(error => console.error('Another device:', error));
    await loop.running;
    const { again } = loop;
    Object.assign(loop, { running: null, again: false, delay: this.pace(key, loop.delay) });
    if (!this.stopped && this.loops.get(key) === loop) this.plan(key, again ? 0 : undefined);
  }
  stop() { this.stopped = true; for (const { timer } of this.loops.values()) clearTimeout(timer); }
}
