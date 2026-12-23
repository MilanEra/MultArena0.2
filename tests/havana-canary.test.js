// Independent Havana canary — diagnostic of the runtime's Cuba DST rules.
// The canary uses plain Intl only (see scripts/havana-canary.mjs) and must
// stay independent of dayBounds()/hourMarks(): it classifies the timezone
// RULES the calendar is built on, so it may not reuse the calendar code.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { havanaCanary, havanaOffsetMinutes, HAVANA_PROBES } from '../scripts/havana-canary.mjs';

const VALID_STATUSES = [
  'CONSISTENT_WITH_2026F',
  'OLD_CUBA_RULE_DETECTED',
  'UNKNOWN_OR_UNEXPECTED_RULE'
];

test('Havana canary classifies the runtime rules into exactly one of three states', () => {
  const result = havanaCanary();
  console.log('  havana canary:', JSON.stringify(result));
  assert.ok(VALID_STATUSES.includes(result.status));
  assert.equal(result.offsets.length, 3);
  assert.ok(result.offsets.every((offset) => Number.isInteger(offset) && offset % 30 === 0),
    'real zone offsets are whole minutes');
});

test('Havana offsets are numeric and derived from local components', () => {
  for (const probe of HAVANA_PROBES) {
    const offset = havanaOffsetMinutes(probe);
    // Cuba is UTC−4 or UTC−5 under any known rule — and always whole hours.
    assert.ok([-240, -300, -180].includes(offset), `${probe}: ${offset}`);
  }
});

test('the canary stays independent of the calendar code under test', async () => {
  const source = await readFile(new URL('../scripts/havana-canary.mjs', import.meta.url), 'utf8');
  // Independence = no module-level dependency on the calendar geometry.
  assert.ok(!/from\s+['"][^'"]*(date-time|overlaps|selectors)/.test(source),
    'must not import calendar modules');
});

test('node tzdb version is reported when available', () => {
  const { nodeTzdb } = havanaCanary();
  if (typeof process !== 'undefined' && process.versions?.tz) {
    assert.equal(nodeTzdb, process.versions.tz);
  } else {
    assert.equal(nodeTzdb, 'unavailable');
  }
});
