// Pure instantRange query semantics (Phase 1.1.1.2 §P2) — the contract rule
// fixed by this iteration:
//
//   instantRange WITHOUT dateRange = a PURE INSTANT query. ONLY timed
//   entities whose [startAt, endAt) half-open interval intersects the query
//   window are returned. Date/date-range entities are NOT included (no
//   calendar window is given to select them by). A missing dateRange never
//   means "no filtering", and a malformed instantRange matches nothing
//   (an empty page — never the whole dataset).
//
// Combined queries (dateRange + instantRange) keep the 1.1.1 §P2 semantics:
// date/date-range by inclusive calendar overlap, timed by instant overlap.
//
// These tests call the REAL createMockApiProvider().loadCalendarRange() and
// the store coverage path — not an extracted filter helper.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createMockApiProvider } from '../src/data-access/mock-api-provider.js';
import { createCalendarDataStore } from '../src/data-access/calendar-data-store.js';

const BASE = {
  entityType: 'match', sport: 'football',
  timeConfirmationStatus: 'confirmed', eventStatus: 'scheduled',
  verificationStatus: 'verified', dataset: 'test',
  venue: 'V', location: 'L', tz: 'UTC', sourceIds: [], participantRefs: [], externalIds: []
};
const timed = (id, startAt, endAt) => ({
  ...BASE, id, temporalSpec: { type: 'instant', startAt, endAt, timeZoneId: 'UTC' }, title: id
});
const dayEvent = (id, date) => ({
  ...BASE, id, temporalSpec: { type: 'date', date }, timeConfirmationStatus: 'tbc', title: id
});
const series = (id, startDate, endDate) => ({
  ...BASE, id, entityType: 'competition_edition',
  temporalSpec: { type: 'date_range', startDate, endDate }, title: id
});

// The audit's exact fixture: Early 10–11, Late 18–20, a date-based Day.
const ITEMS = [
  timed('early', '2027-06-15T10:00:00.000Z', '2027-06-15T11:00:00.000Z'),
  timed('late', '2027-06-15T18:00:00.000Z', '2027-06-15T20:00:00.000Z'),
  timed('endsAt17', '2027-06-15T15:00:00.000Z', '2027-06-15T17:00:00.000Z'),
  timed('startsAt21', '2027-06-15T21:00:00.000Z', '2027-06-15T22:00:00.000Z'),
  dayEvent('day', '2027-06-15'),
  series('series', '2027-06-14', '2027-06-17')
];
const PURE = { instantRange: { startAt: '2027-06-15T17:00:00.000Z', endAt: '2027-06-15T21:00:00.000Z' } };

test('1+2. pure instant query 17:00–21:00 returns ONLY Late (not Early, not Day)', async () => {
  const provider = createMockApiProvider({ items: ITEMS, latencyMs: 2 });
  const result = await provider.loadCalendarRange(PURE);
  assert.deepEqual(result.map((item) => item.id), ['late'],
    'exactly the intersecting timed entity; no early, no date-based');
});

test('3+4. touching boundaries are excluded (ends at 17:00, starts at 21:00)', async () => {
  const provider = createMockApiProvider({ items: ITEMS, latencyMs: 2 });
  const result = await provider.loadCalendarRange(PURE);
  const ids = result.map((item) => item.id);
  assert.ok(!ids.includes('endsAt17'), 'an event ENDING exactly at the window start is excluded');
  assert.ok(!ids.includes('startsAt21'), 'an event STARTING exactly at the window end is excluded');
});

test('5. date-based entities are NOT auto-included without a dateRange', async () => {
  const provider = createMockApiProvider({ items: ITEMS, latencyMs: 2 });
  const result = await provider.loadCalendarRange(PURE);
  const ids = result.map((item) => item.id);
  assert.ok(!ids.includes('day'), 'the date-based event is not in a pure instant result');
  assert.ok(!ids.includes('series'), 'the date-range series is not in a pure instant result');
});

test('6. date-based and date-range selection stays correct when dateRange IS given', async () => {
  const provider = createMockApiProvider({ items: ITEMS, latencyMs: 2 });
  const result = await provider.loadCalendarRange({
    dateRange: { from: '2027-06-15', to: '2027-06-16' },
    displayTimeZone: 'UTC'
  });
  const ids = result.map((item) => item.id).sort();
  // day + series by calendar overlap; timed items by their day keys in UTC.
  assert.deepEqual(ids, ['day', 'early', 'endsAt17', 'late', 'series', 'startsAt21'].sort(),
    'the calendar query selects by day keys (instant fallback) — all four timed events are on June 15');
});

test('7. combined query keeps serving both kinds (1.1.1 semantics intact)', async () => {
  const provider = createMockApiProvider({ items: ITEMS, latencyMs: 2 });
  const result = await provider.loadCalendarRange({
    dateRange: { from: '2027-06-15', to: '2027-06-16' },
    instantRange: { startAt: '2027-06-15T17:00:00.000Z', endAt: '2027-06-15T21:00:00.000Z' },
    displayTimeZone: 'UTC'
  });
  const ids = result.map((item) => item.id).sort();
  assert.deepEqual(ids, ['day', 'late', 'series'],
    'date kinds by dateRange + Late by instantRange; early/endsAt17/startsAt21 excluded');
});

test('8. repeated identical query reuses store coverage (no second provider call)', async () => {
  const provider = createMockApiProvider({ items: ITEMS, latencyMs: 2 });
  const store = createCalendarDataStore({ provider });
  const first = await store.ensureRange(PURE);
  assert.equal(first.status, 'loaded', 'Late intersects → a loaded page');
  assert.equal(store.getItems().length, 1, 'exactly the one intersecting timed item');
  assert.equal(store.getItemById('late').id, 'late');
  assert.equal(store.isRangeLoaded(PURE), true, 'the pure instant scope is covered');

  const callsAfterFirst = provider.calls.loadCalendarRange;
  const second = await store.ensureRange(PURE);
  assert.equal(second.fromCache, true, 'the identical query is served from coverage');
  assert.equal(provider.calls.loadCalendarRange, callsAfterFirst, 'no redundant provider call');
});

test('9. a malformed instantRange never degrades into an unbounded load', async () => {
  const provider = createMockApiProvider({ items: ITEMS, latencyMs: 2 });
  const inverted = await provider.loadCalendarRange({
    instantRange: { startAt: '2027-06-15T21:00:00.000Z', endAt: '2027-06-15T17:00:00.000Z' }
  });
  assert.equal(inverted.length, 0, 'an inverted window matches nothing');

  const unparseable = await provider.loadCalendarRange({
    instantRange: { startAt: 'not-a-date', endAt: '2027-06-15T21:00:00.000Z' }
  });
  assert.equal(unparseable.length, 0, 'an unparseable window matches nothing — never the full dataset');

  // The store side: a malformed query yields NO coverage (an empty page is
  // complete, so coverage IS marked — but an identical malformed query then
  // stays a cache hit and never loads the world either).
  const store = createCalendarDataStore({ provider });
  const result = await store.ensureRange({
    instantRange: { startAt: 'not-a-date', endAt: '2027-06-15T21:00:00.000Z' }
  });
  assert.equal(result.status, 'empty', 'the malformed query settles as an empty page');
  assert.equal(store.getItems().length, 0, 'no unbounded data entered the store');
});

// ---------------------------------------------------------------------------
// 1.1.1.3 §P2 — MALFORMED instantRange in a COMBINED query. A broken
// window is NOT an absent one: it must not silently disable the precise
// filter. Three states: ABSENT (calendar fallback), VALID (intersection),
// MALFORMED (timed excluded; date kinds still selected by dateRange).
// ---------------------------------------------------------------------------
const DAY = dayEvent('day-m', '2027-06-15');
const SERIES_M = series('series-m', '2027-06-14', '2027-06-17');
const TIMED_M = timed('timed-m', '2027-06-15T10:00:00.000Z', '2027-06-15T11:00:00.000Z');
const COMBINED_BASE = {
  dateRange: { from: '2027-06-15', to: '2027-06-15' },
  displayTimeZone: 'UTC'
};

test('P2-1. combined query with a MALFORMED instantRange returns NO timed entities', async () => {
  const provider = createMockApiProvider({ items: [DAY, SERIES_M, TIMED_M], latencyMs: 2 });
  const result = await provider.loadCalendarRange({
    ...COMBINED_BASE,
    instantRange: { startAt: 'not-a-date', endAt: '2027-06-15T21:00:00.000Z' }
  });
  const ids = result.map((item) => item.id);
  assert.ok(!ids.includes('timed-m'), 'the timed event inside dateRange is excluded');
});

test('P2-2+3. date-based and date-range entities still return under a valid dateRange', async () => {
  const provider = createMockApiProvider({ items: [DAY, SERIES_M, TIMED_M], latencyMs: 2 });
  const result = await provider.loadCalendarRange({
    ...COMBINED_BASE,
    instantRange: { startAt: 'not-a-date', endAt: '2027-06-15T21:00:00.000Z' }
  });
  const ids = result.map((item) => item.id).sort();
  assert.deepEqual(ids, ['day-m', 'series-m'], 'exactly the calendar-selected entities');
});

test('P2-3b. inverted bounds are malformed too (timed excluded, date kinds kept)', async () => {
  const provider = createMockApiProvider({ items: [DAY, SERIES_M, TIMED_M], latencyMs: 2 });
  const result = await provider.loadCalendarRange({
    ...COMBINED_BASE,
    instantRange: { startAt: '2027-06-15T21:00:00.000Z', endAt: '2027-06-15T17:00:00.000Z' }
  });
  const ids = result.map((item) => item.id).sort();
  assert.deepEqual(ids, ['day-m', 'series-m']);
});

test('P2-4. a VALID combined query keeps working exactly as before', async () => {
  const provider = createMockApiProvider({ items: [DAY, SERIES_M, TIMED_M], latencyMs: 2 });
  const result = await provider.loadCalendarRange({
    ...COMBINED_BASE,
    instantRange: { startAt: '2027-06-15T09:00:00.000Z', endAt: '2027-06-15T12:00:00.000Z' }
  });
  const ids = result.map((item) => item.id).sort();
  assert.deepEqual(ids, ['day-m', 'series-m', 'timed-m'],
    'valid window: timed by intersection + date kinds by dateRange');
});

test('P2-5. ABSENT instantRange keeps the legacy calendar fallback for timed entities', async () => {
  const provider = createMockApiProvider({ items: [DAY, SERIES_M, TIMED_M], latencyMs: 2 });
  const result = await provider.loadCalendarRange(COMBINED_BASE);
  const ids = result.map((item) => item.id).sort();
  assert.deepEqual(ids, ['day-m', 'series-m', 'timed-m'],
    'no instant window: timed falls back to its calendar keys (1.1.1.2 case A)');
});
