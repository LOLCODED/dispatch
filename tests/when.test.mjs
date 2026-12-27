import assert from 'node:assert/strict';
import test from 'node:test';
import { ageText, atMinutes, clockText, dayText, monthDays, timesFor, whenText } from '../web/lib/when.mjs';

test('any typed time is understood, down to the minute', () => {
  const read = typed => timesFor(typed, 600).map(clockText).join('|');
  for (const [typed, times] of [['7', '7 AM|7 PM|7:30 AM|7:30 PM'], ['12', '12 PM|12 AM|12:30 PM|12:30 AM'], ['1:13', '1:13 PM|1:13 AM'], ['113', '1:13 PM|1:13 AM'], ['1:13 am', '1:13 AM'],
    ['1130pm', '11:30 PM'], ['12p', '12 PM|12:30 PM'], ['19:30', '7:30 PM'], ['0:05', '12:05 AM'], ['', '9 AM|10 AM|12 PM|3 PM|8 PM'], ['99', ''], ['0', ''], ['7:75', ''], ['25:00', ''], ['soon', '']]) assert.equal(read(typed), times, typed);
});

test('days read as people say them', () => {
  const now = new Date(2026, 11, 25, 21, 0), text = (month, day, year = 2026) => dayText(new Date(year, month, day, 1), now);
  assert.deepEqual([text(11, 25), text(11, 26), text(11, 27), text(11, 24), text(0, 1, 2027), text(0, 4, 2027), text(11, 4, 2027)], ['Today', 'Tomorrow', 'Sunday', 'Yesterday', 'Jan 1', 'Jan 4', 'Dec 4, 2027']);
  assert.equal(whenText(atMinutes(new Date(2026, 11, 27), 610), now), 'Sunday, 10:10 AM');
  assert.equal(monthDays(new Date(2028, 1, 1)).length, 29);
});

test('an age is as short as it can be', () => {
  const now = Date.parse('2027-01-04T12:00:00Z'), ago = hours => ageText(now - hours * 3_600_000, now);
  assert.deepEqual([0, 0.5, 5, 30, 24 * 9, 24 * 40, 24 * 800].map(ago), ['now', '30m', '5h', '1d', '1w', '1mo', '2y']);
  assert.equal(ageText(now + 5000, now), 'now');
});
