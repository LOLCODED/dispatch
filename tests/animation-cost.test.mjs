import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const files = readdirSync('web', { recursive: true }).filter(name => name.endsWith('.css')).map(name => join('web', name));
const css = files.map(path => readFileSync(path, 'utf8')).join('\n');
const used = [...css.matchAll(/(?:animation|--wobble):([^;}]*)/g)].flatMap(([, value]) => value.split(/,(?![^(]*\))/)).map(item => item.trim());
const endless = used.filter(item => /\binfinite\b/.test(item)), stepped = used.filter(item => /steps\(/.test(item));
// These run only while someone drags something, or while something waits for an answer.
const brief = ['drag-wobble', 'brand-call'], blinks = ['caret-blink'], perSecond = 60;
const nameOf = item => item.match(/^[a-z-]+/)[0];

function framesOf(name) {
  const start = css.indexOf(`@keyframes ${name} {`), body = css.slice(start, css.indexOf('\n', start));
  assert.ok(start >= 0, name);
  return [...body.slice(body.indexOf('{') + 1).matchAll(/([^{}]+)\{([^}]*)\}/g)].flatMap(([, stops, moves]) => stops.split(',').map(stop => ({ at: { from: 0, to: 100 }[stop.trim()] ?? parseFloat(stop), moves: moves.trim() }))).sort((a, b) => a.at - b.at);
}

// The seconds between two keyframes that differ. A missing first or last one is the element as it is.
function movesOf(name, seconds) {
  const frames = framesOf(name);
  if (frames[0].at !== 0) frames.unshift({ at: 0, moves: null });
  if (frames.at(-1).at !== 100) frames.push({ at: 100, moves: null });
  return frames.slice(1).flatMap((frame, index) => frame.moves === frames[index].moves ? [] : [(frame.at - frames[index].at) / 100 * seconds]);
}

test('an animation that never ends moves in steps, so it does not redraw the app at the full rate of the screen', () => {
  assert.ok(endless.length > 5);
  assert.deepEqual(endless.filter(item => !/steps\(/.test(item) && !brief.includes(nameOf(item))), []);
});

test('motion in steps is smooth: 60 of them for every second it moves', () => {
  assert.ok(stepped.length > 10);
  for (const item of stepped.filter(item => !blinks.includes(nameOf(item)))) {
    const [, seconds, steps] = item.match(/ ([\d.]+)s steps\((\d+)/);
    for (const move of movesOf(nameOf(item), Number(seconds))) assert.ok(Math.abs(move * perSecond - steps) < 0.01, `"${item}" needs steps(${Math.round(move * perSecond)})`);
  }
});

test('an animation that never ends moves only what the graphics card can move by itself', () => {
  const light = new Set(['transform', 'rotate', 'opacity']);
  for (const name of endless.map(nameOf)) for (const { moves } of framesOf(name)) for (const [, property] of moves.matchAll(/([a-z-]+):[^;}]+/g)) assert.ok(light.has(property), `${name} animates ${property}`);
});
