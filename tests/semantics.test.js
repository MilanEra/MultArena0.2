// P3 regression tests — Event Overlap / Time Conflict / Busy Day semantics.
//
// Product semantics (fixed by the owner, now backed by the NORMALIZED
// model — Scalable Architecture Foundation v1):
//   Event Overlap — intersections of CONFIRMED SERIES date ranges only.
//     A confirmed series is a CalendarItem with entityType
//     'competition_edition' (the demo fixtures d01–d13); a TBC record is
//     a match, timed records are never tournaments.
//   Time Conflict  — precise absolute instant overlaps (unchanged math).
//   Busy Day       — B1: plain count of calendar events, no deduplication.
//
// d23 (Champions Stage Weekend) is deliberately UNKNOWN: its kind is
// 'timed' with a three-day continuous interval, which is not a confirmed
// series and not a single session. Its technical Time Conflict result is
// characterized below for documentation only — it is NOT a product
// correctness reference and d23 is not reclassified in this iteration.
import test from 'node:test';
import assert from 'node:assert/strict';
import { state } from '../src/core/state.js';
import { conflictingTimes, overlappingRanges } from '../src/core/overlaps.js';
import {
  busyDayCount, eventsOnKey, isSeriesForEventOverlap, overlappingSeries
} from '../src/features/selectors.js';
import { buildDemoViewItems } from '../src/data-access/demo-adapter.js';

// PROJECTED Calendar View Models — the same 44 records the store serves
// after the Canonical → Calendar View Projection (Phase 1.1 §P4). Assertions
// are unchanged; classification comes from entityType, geometry from the
// derived view fields.
const ITEMS = buildDemoViewItems();

const byId = (id) => ITEMS.find((event) => event.id === id);
const idsOf = (list) => list.map((event) => event.id).sort();

const withTimezone = (mode, body) => {
  const previous = state.timezone;
  state.timezone = mode;
  try {
    return body();
  } finally {
    state.timezone = previous;
  }
};

test('series classification: only kind === multi is a confirmed series', () => {
  assert.equal(isSeriesForEventOverlap(byId('d06')), true, 'multi tournament');
  assert.equal(isSeriesForEventOverlap(byId('d28')), false, 'timed match');
  assert.equal(isSeriesForEventOverlap(byId('d50')), false, 'tbc is not a series by itself');
});

test('d28/d29: matches of one day show no Event Overlap with each other', () => {
  assert.deepEqual(idsOf(overlappingSeries(byId('d28'), ITEMS)), []);
  assert.deepEqual(idsOf(overlappingSeries(byId('d29'), ITEMS)), []);
});

test('d28/d29: no Time Conflict — their precise intervals never intersect', () => {
  assert.ok(!idsOf(conflictingTimes(byId('d28'), ITEMS)).includes('d29'));
  assert.ok(!idsOf(conflictingTimes(byId('d29'), ITEMS)).includes('d28'));
});

test('d30/d31/d32 keep their real Time Conflicts and gain no Event Overlap', () => {
  assert.deepEqual(idsOf(overlappingSeries(byId('d30'), ITEMS)), []);
  assert.deepEqual(idsOf(overlappingSeries(byId('d31'), ITEMS)), []);
  assert.deepEqual(idsOf(overlappingSeries(byId('d32'), ITEMS)), []);
  const conflictsOfD30 = idsOf(conflictingTimes(byId('d30'), ITEMS));
  assert.deepEqual(conflictsOfD30, ['d31', 'd32'], 'the evening triple still overlaps');
});

test('d50 (tbc, separate match) participates in neither overlap nor conflict', () => {
  assert.deepEqual(idsOf(overlappingSeries(byId('d50'), ITEMS)), []);
  assert.deepEqual(idsOf(conflictingTimes(byId('d50'), ITEMS)), []);
});

test('d23 (Unknown) conservatively shows no Event Overlap', () => {
  assert.deepEqual(idsOf(overlappingSeries(byId('d23'), ITEMS)), []);
});

test('characterization: d23 technical Time Conflict — documented, not endorsed', () => {
  // d23 is a continuous three-day timed interval; the half-open instant
  // math intersects the four events below. This documents CURRENT technical
  // behavior only: d23 stays Unknown, and this result must not be treated
  // as a product-correctness criterion for Time Conflict.
  assert.deepEqual(
    idsOf(conflictingTimes(byId('d23'), ITEMS)),
    ['d24', 'd25', 'd26', 'd27']
  );
});

test('d06 keeps its real tournament overlaps with d05, d07 and d08', () => {
  assert.deepEqual(idsOf(overlappingSeries(byId('d06'), ITEMS)), ['d05', 'd07', 'd08']);
});

test('d07 keeps its overlaps with d06 and d08', () => {
  assert.deepEqual(idsOf(overlappingSeries(byId('d07'), ITEMS)), ['d06', 'd08']);
});

test('a timed match inside a tournament period never becomes a series overlap', () => {
  // d33 (June 19, 15:30–17:30) runs inside d06's June 11–27 window.
  assert.ok(byId('d33').start.slice(0, 10) >= byId('d06').start &&
    byId('d33').start.slice(0, 10) <= byId('d06').end);
  assert.deepEqual(idsOf(overlappingSeries(byId('d33'), ITEMS)), [],
    'matches are never listed as tournament overlaps');
});

test('busy day: three events on one date, two overlapping in time', () => {
  const source = [
    { id: 'm1', kind: 'timed', start: '2027-06-21T10:00:00Z', end: '2027-06-21T11:00:00Z', tz: 'UTC' },
    { id: 'm2', kind: 'timed', start: '2027-06-21T10:30:00Z', end: '2027-06-21T11:30:00Z', tz: 'UTC' },
    { id: 'm3', kind: 'timed', start: '2027-06-21T16:00:00Z', end: '2027-06-21T17:00:00Z', tz: 'UTC' }
  ];
  withTimezone('utc', () => {
    // Busy Day = 3: plain count, never deduplicated by competition.
    for (const event of source) {
      assert.equal(busyDayCount(event, source), 3);
    }
    assert.equal(eventsOnKey('2027-06-21', source).length, 3);
    // Time Conflict exists only for the truly overlapping pair.
    assert.deepEqual(idsOf(conflictingTimes(source[0], source)), ['m2']);
    assert.deepEqual(idsOf(conflictingTimes(source[2], source)), []);
    // Event Overlap never arises from a shared day or competition.
    for (const event of source) {
      assert.deepEqual(idsOf(overlappingSeries(event, source)), []);
    }
  });
});

test('busy day counts calendar events without deduplication (B1)', () => {
  withTimezone('utc', () => {
    // 15 June: two all-day series plus the five timed sessions — every
    // record counts, however many share a competition.
    const onDay = eventsOnKey('2027-06-15', ITEMS).length;
    assert.ok(onDay >= 5);
    assert.equal(busyDayCount(byId('d28'), ITEMS), onDay,
      'a match reports the plain day count');
  });
});

test('overlappingRanges stays the generic date-range helper (untouched semantics)', () => {
  const items = [
    { id: 'a', start: '2027-06-01', end: '2027-06-10' },
    { id: 'b', start: '2027-06-10', end: '2027-06-20' }, // inclusive end → shares 10 June
    { id: 'c', start: '2027-06-21', end: '2027-06-25' }
  ];
  const startKeyOf = (event) => event.start;
  const endKeyOf = (event) => event.end;
  assert.deepEqual(
    overlappingRanges(items[0], items, startKeyOf, endKeyOf).map((item) => item.id),
    ['b']
  );
  assert.deepEqual(
    overlappingRanges(items[2], items, startKeyOf, endKeyOf).map((item) => item.id),
    []
  );
});
