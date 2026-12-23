// P1 regression tests — DST / timezone correctness of the day geometry.
// Every function receives an explicit IANA zone, so the expectations are
// host-timezone independent. Expected values follow the runtime's actual
// tzdb rules; the Havana cases adapt via the independent canary (see
// tests/havana-canary.test.js), never via the calendar code under test.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addDaysKey, dayBounds, hourMarks, localDateExists, monthGridKeys, weekKeysOf
} from '../src/core/date-time.js';
import { daySpan } from '../src/core/overlaps.js';
import { havanaCanary } from '../scripts/havana-canary.mjs';

const HOUR = 3600000;
const expectHours = (key, zone, hours, message) => {
  const bounds = dayBounds(key, zone);
  assert.equal(bounds.lengthMs, hours * HOUR, message || `${zone} ${key}`);
  return bounds;
};

test('America/Santiago 2027-09-05: skipped midnight, 23 hours starting 04:00Z', () => {
  const bounds = expectHours('2027-09-05', 'America/Santiago', 23);
  assert.equal(bounds.startMs, Date.UTC(2027, 8, 5, 4));
  const marks = hourMarks('2027-09-05', 'America/Santiago');
  assert.equal(marks.length, 23);
  assert.equal(marks[0].label, '01:00', 'the day starts at the first real local time');
  assert.ok(!marks.some((mark) => mark.label === '00:00'),
    'the skipped local midnight 00:00 does not exist that day');
});

test('Atlantic/Azores 2027-03-28: skipped midnight, 23 hours starting 01:00Z', () => {
  const bounds = expectHours('2027-03-28', 'Atlantic/Azores', 23);
  assert.equal(bounds.startMs, Date.UTC(2027, 2, 28, 1));
});

test('Europe/Paris keeps its spring and fall day lengths', () => {
  expectHours('2027-03-28', 'Europe/Paris', 23);
  expectHours('2027-10-31', 'Europe/Paris', 25);
});

test('Australia/Lord_Howe handles 30-minute transitions', () => {
  expectHours('2027-10-03', 'Australia/Lord_Howe', 23.5);
  expectHours('2027-04-04', 'Australia/Lord_Howe', 24.5);
});

test('Antarctica/Troll handles 2-hour transitions', () => {
  expectHours('2027-03-28', 'Antarctica/Troll', 22);
  expectHours('2027-10-31', 'Antarctica/Troll', 26);
});

test('America/Havana 2027-11-07: 25 hours, first occurrence of the repeated midnight', () => {
  const bounds = expectHours('2027-11-07', 'America/Havana', 25);
  // 00:00 CDT (04:00Z) comes first; the repeated 00:00 CST (05:00Z) is NOT
  // the day start.
  assert.equal(bounds.startMs, Date.UTC(2027, 10, 7, 4));
  const marks = hourMarks('2027-11-07', 'America/Havana');
  assert.equal(marks.length, 25);
  assert.equal(marks[0].label, '00:00');
});

test('America/Havana 2027-03-14 follows the runtime rules (canary-adaptive)', () => {
  // 2026f: Cuba stays on UTC−4 → an ordinary 24-hour day. Older tzdb keeps
  // DST → the clocks jump at midnight → 23 hours. The expectation is chosen
  // from the independent canary, never from dayBounds itself.
  const { status } = havanaCanary();
  const bounds = dayBounds('2027-03-14', 'America/Havana');
  if (status === 'CONSISTENT_WITH_2026F') {
    assert.equal(bounds.lengthMs, 24 * HOUR);
    assert.equal(bounds.startMs, Date.UTC(2027, 2, 14, 4));
  } else if (status === 'OLD_CUBA_RULE_DETECTED') {
    assert.equal(bounds.lengthMs, 23 * HOUR);
    assert.equal(bounds.startMs, Date.UTC(2027, 2, 14, 5), 'day starts at 01:00 local');
  } else {
    assert.ok([23, 24, 25].includes(bounds.lengthMs / HOUR),
      `unexpected runtime rules: ${bounds.lengthMs / HOUR}h`);
  }
});

test('normal days stay exactly 24 hours', () => {
  expectHours('2027-06-15', 'Europe/Paris', 24);
  expectHours('2027-06-15', 'UTC', 24);
  expectHours('2027-02-28', 'Pacific/Apia', 24, 'no DST zone');
  assert.equal(hourMarks('2027-06-15', 'Europe/Paris').length, 24);
});

test('Pacific/Apia 2011-12-30 never existed: policy Z1 (zero interval, no geometry)', () => {
  const bounds = dayBounds('2011-12-30', 'Pacific/Apia');
  assert.equal(bounds.startMs, bounds.endMs);
  assert.equal(bounds.lengthMs, 0);
  // The zero boundary is the dateline-jump instant itself.
  assert.equal(bounds.startMs, Date.UTC(2011, 11, 30, 10));
  assert.deepEqual(hourMarks('2011-12-30', 'Pacific/Apia'), []);
  const anyEvent = { id: 'x', kind: 'timed', start: '2011-12-29T00:00:00Z', end: '2012-01-01T00:00:00Z' };
  const voidBounds = (key) => dayBounds(key, 'Pacific/Apia');
  assert.equal(daySpan(anyEvent, '2011-12-30', voidBounds), null,
    'no geometry is ever created for a nonexistent local date');
  assert.equal(localDateExists('2011-12-30', 'Pacific/Apia'), false);
  assert.equal(localDateExists('2011-12-29', 'Pacific/Apia'), true);
  assert.equal(localDateExists('2011-12-31', 'Pacific/Apia'), true);
});

test('the day before a skipped date ends at the transition instant', () => {
  // Apia 2011-12-29 ran on UTC−10 and was an ordinary 24-hour local day,
  // but it must END exactly at the dateline jump (2011-12-30T10:00Z) —
  // never spilling into the nonexistent 30 December.
  const bounds = dayBounds('2011-12-29', 'Pacific/Apia');
  assert.equal(bounds.lengthMs, 24 * HOUR);
  assert.equal(bounds.endMs, Date.UTC(2011, 11, 30, 10));
  assert.notEqual(bounds.endMs, dayBounds('2011-12-31', 'Pacific/Apia').startMs - HOUR,
    'no borrowed hour from the next day');
});

test('day geometry never borrows the previous local date', () => {
  // The original defect: arithmetic candidates landing on the previous
  // local date were trusted. Every start instant below must actually
  // format into the requested date — verified through the first hour mark.
  for (const [zone, key, firstMark] of [
    ['America/Santiago', '2027-09-05', '01:00'],
    ['Atlantic/Azores', '2027-03-28', '01:00'],
    ['Pacific/Apia', '2011-12-31', '00:00']
  ]) {
    const bounds = dayBounds(key, zone);
    const marks = hourMarks(key, zone);
    assert.equal(marks[0].label, firstMark, `${zone} ${key}`);
    assert.ok(marks[0].ms >= bounds.startMs && marks[0].ms < bounds.endMs);
  }
});

test('Gregorian key arithmetic crosses a skipped date and keeps the grid continuous', () => {
  // The date 2011-12-30 exists as a KEY even though Pacific/Apia never
  // had it: navigation must be able to step onto it, and the grids must
  // show it exactly once (marked void), never duplicate the next day.
  assert.equal(addDaysKey('2011-12-29', 1), '2011-12-30');
  assert.equal(addDaysKey('2011-12-30', 1), '2011-12-31');
  assert.equal(addDaysKey('2011-12-31', -2), '2011-12-29');

  const week = weekKeysOf('2011-12-29');
  assert.equal(week.length, 7);
  assert.equal(week.filter((key) => key === '2011-12-30').length, 1,
    'the skipped date appears exactly once in the week grid');
  assert.equal(week.filter((key) => key === '2011-12-31').length, 1,
    'no duplicated next day');

  const grid = monthGridKeys(2011, 11);
  assert.equal(grid.length, 42);
  assert.equal(grid.filter((key) => key === '2011-12-30').length, 1,
    'the skipped date has its own month cell');
  assert.equal(grid.filter((key) => key === '2011-12-31').length, 1);
  assert.equal(grid[0], '2011-11-28', 'Monday-first November start');
});

test('key arithmetic stays Gregorian in every zone (no local Date normalization)', () => {
  assert.equal(addDaysKey('2027-12-31', 1), '2028-01-01');
  assert.equal(addDaysKey('2028-02-28', 1), '2028-02-29', 'leap year');
  assert.equal(weekKeysOf('2027-06-16')[0], '2027-06-14', 'Monday anchor');
  assert.deepEqual(monthGridKeys(2027, 5).slice(0, 7),
    ['2027-05-31', '2027-06-01', '2027-06-02', '2027-06-03', '2027-06-04', '2027-06-05', '2027-06-06']);
});
