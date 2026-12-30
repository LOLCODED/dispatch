import { PassThrough } from 'node:stream';
import { InputError } from './engine.mjs';

const maxEvents = 60, maxText = 4000;
const point = value => Number.isFinite(value) && value >= 0 && value <= 10_000;
const shapes = {
  move: ({ x, y }) => point(x) && point(y) && { x, y },
  down: ({ x, y, button = 'left' }) => point(x) && point(y) && ['left', 'middle', 'right'].includes(button) && { x, y, button },
  up: ({ x, y, button = 'left' }) => point(x) && point(y) && ['left', 'middle', 'right'].includes(button) && { x, y, button },
  wheel: ({ x, y, dx = 0, dy = 0 }) => point(x) && point(y) && [dx, dy].every(delta => Number.isFinite(delta) && Math.abs(delta) <= 5000) && { x, y, dx, dy },
  key: ({ key }) => typeof key === 'string' && /^(?:(?:Control|Alt|Shift|Meta)\+){0,4}(?:[A-Za-z][A-Za-z0-9]{0,30}|[\x21-\x7e])$/.test(key) && { key },
  text: ({ text }) => typeof text === 'string' && text.length > 0 && text.length <= maxText && { text },
  back: () => ({}), reload: () => ({}),
};

export function browserEvents(events) {
  if (!Array.isArray(events) || !events.length || events.length > maxEvents) throw new InputError(`Send 1 to ${maxEvents} events.`);
  return events.map(event => {
    const shaped = Object.hasOwn(shapes, event?.type) && shapes[event.type](event);
    if (!shaped) throw new InputError('That is not something this browser understands.');
    return { type: event.type, ...shaped };
  });
}

// Each picture travels as its length and its bytes. A viewer that falls behind skips pictures instead of watching the past.
function framed(jpeg) {
  const head = Buffer.alloc(4);
  head.writeUInt32BE(jpeg.length);
  return Buffer.concat([head, jpeg]);
}

export function frameStream(session) {
  const stream = new PassThrough({ highWaterMark: 1_000_000 });
  const stop = session.watch(jpeg => { if (!stream.writableNeedDrain) stream.write(framed(jpeg)); }, () => stream.end());
  stream.once('close', stop);
  return stream;
}

// Live pictures of a run's browser, and the operator's own hands on it. Nothing they type is recorded.
export class BrowserLive {
  constructor(live) { this.live = live; }

  async session(run) {
    const opening = this.live.browsers.get(run.id);
    if (!opening) throw new InputError('The browser of this chat is not open.', 404);
    return opening;
  }

  async watch(id) {
    const run = this.live.engine.get(id), session = await this.session(run), stream = frameStream(session);
    return { offered: { stream, type: 'application/x-dispatch-frames' }, allowed: () => { if (session.closed) throw new InputError('The browser closed.', 404); } };
  }

  async control(id, { events, hold }) {
    const session = await this.session(this.live.engine.get(id));
    if (typeof hold === 'boolean') session.hold(hold);
    if (events !== undefined) await session.input(browserEvents(events));
    return { held: Boolean(session.held) };
  }
}
