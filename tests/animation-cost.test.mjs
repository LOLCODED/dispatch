import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const files = readdirSync('web', { recursive: true }).filter(name => name.endsWith('.css')).map(name => join('web', name));
const css = files.map(path => readFileSync(path, 'utf8')).join('\n');
const endless = [...css.matchAll(/animation:([^;}]*\binfinite\b[^;}]*)/g)].flatMap(([, value]) => value.split(/,(?![^(]*\))/)).filter(item => /\binfinite\b/.test(item)).map(item => item.trim());
// These run only while someone drags a widget, or while something waits for an answer.
const brief = ['widget-jiggle', 'brand-call'];

test('an animation that never ends moves in steps, so it does not redraw the app at the full rate of the screen', () => {
  assert.ok(endless.length > 5);
  assert.deepEqual(endless.filter(item => !/steps\(/.test(item) && !brief.some(name => item.includes(name))), []);
});

test('an animation that never ends moves only what the graphics card can move by itself', () => {
  const light = new Set(['transform', 'rotate', 'opacity']);
  for (const name of endless.map(item => item.match(/^[a-z-]+/)[0])) {
    const start = css.indexOf(`@keyframes ${name} {`), body = css.slice(start, css.indexOf('\n', start));
    assert.ok(start >= 0, name);
    for (const [, property] of body.matchAll(/([a-z-]+):[^;}]+/g)) assert.ok(light.has(property), `${name} animates ${property}`);
  }
});
