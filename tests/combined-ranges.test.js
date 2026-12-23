// Combined range coverage & provider-side interval semantics
// (Phase 1.1.1 §P2): dateRange and instantRange are BOTH part of the scope
// identity; the mock provider selects each temporal kind by its OWN range
// with half-open instant intersection.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCalendarDataStore } from '../src/data-access/calendar-data-store.js';
import { createMockApiProvider } from '../src/data-access/mock-api-provider.js';

const BASE = {
  entityType: 'match', sport: 'football',
  timeConfirmationStatus: 'confirmed', eventStatus: 'scheduled',
  verificationStatus: 'verified', dataset: 'test',
  venue: 'V', location: 'L', tz: 'UTC', sourceIds: [], participantRefs: [], externalIds: []
};
const timed = (id, startAt, endAt) => ({
  ...BASE, id, entityType: 'match',
  temporalSpec: { type: 'instant', startAt, endAt, timeZoneId: 'UTC' },
  title: `Timed ${id}`
});
const dayEvent = (id, date) => ({
  ...BASE, id, entityType: 'match',
  temporalSpec: { type: 'date', date }, timeConfirmationStatus: 'tbc',
  title: `Day ${id}`
});
const series = (id, startDate, endDate) => ({
  ...BASE, id, entityType: 'competition_edition',
  temporalSpec: { type: 'date_range', startDate, endDate },
  title: `Series ${id}`
});

const ITEMS = [
  timed('early', '2027-06-15T10:00:00.000Z', '2027-06-15T11:00:00.000Z'),   // Early
  timed('late', '2027-06-15T18:00:00.000Z', '2027-06-15T20:00:00.000Z'),    // Late (intersects 17–21)
  timed('endsAtStart', '2027-06-15T15:00:00.000Z', '2027-06-15T17:00:00.000Z'), // ends exactly at 17:00
  timed('startsAtEnd', '2027-06-15T21:00:00.000Z', '2027-06-15T22:00:00.000Z'), // starts exactly at 21:00
  dayEvent('day15', '2027-06-15'),
  dayEvent('day16', '2027-06-16'),
  series('range14_17', '2027-06-14', '2027-06-17')
];

const WINDOW = { startAt: '2027-06-15T17:00:00.000Z', endAt: '2027-06-15T21:00:00.000Z' };

/** §P2.2 — mock provider: timed entities by half-open instant intersection. */
test('mock provider: instantRange selects timed entities by half-open intersection', async () => {
  const provider = createMockApiProvider({ items: ITEMS, latencyMs: 2 });
  const result = await provider.loadCalendarRange({
    dateRange: { from: '2027-06-15', to: '2027-06-15' },
    instantRange: WINDOW,
    displayTimeZone: 'UTC'
  });
  const ids = result.map((item) => item.id);
  assert.ok(ids.includes('late'), 'the intersecting timed event is returned');
  assert.ok(!ids.includes('early'), 'an event outside the instant window is NOT returned');
  assert.ok(!ids.includes('endsAtStart'), 'an event ENDING exactly at the window start does not intersect');
  assert.ok(!ids.includes('startsAtEnd'), 'an event STARTING exactly at the window end does not intersect');
});

/** §P2.2 — date/date-range entities keep calendar selection. */
test('mock provider: date and date-range entities stay selected by dateRange', async () => {
  const provider = createMockApiProvider({ items: ITEMS, latencyMs: 2 });
  const result = await provider.loadCalendarRange({
    dateRange: { from: '2027-06-15', to: '2027-06-16' },
    instantRange: WINDOW,
    displayTimeZone: 'UTC'
  });
  const ids = result.map((item) => item.id);
  assert.ok(ids.includes('day15') && ids.includes('day16'), 'date events selected by inclusive calendar overlap');
  assert.ok(ids.includes('range14_17'), 'a series overlapping the window is included');
  assert.ok(!ids.includes('early'), 'timed items still apply the instant window, not the day');
});

/** §P2.1 — combined scope identity: both ranges are part of the key. */
test('combined queries: same instantRange but different dateRange are DIFFERENT scopes', async () => {
  const provider = createMockApiProvider({ items: ITEMS, latencyMs: 2 });
  const store = createCalendarDataStore({ provider });
  const A = { dateRange: { from: '2027-06-15', to: '2027-06-15' }, instantRange: WINDOW, displayTimeZone: 'UTC' };
  const B = { dateRange: { from: '2027-06-16', to: '2027-06-16' }, instantRange: WINDOW, displayTimeZone: 'UTC' };

  await store.ensureRange(A);
  assert.equal(store.isRangeLoaded(A), true, 'A is covered');
  assert.equal(store.isRangeLoaded(B), false, 'B is NOT covered by A (dateRange differs)');

  const callsBefore = provider.calls.loadCalendarRange;
  const resultB = await store.ensureRange(B);
  assert.equal(resultB.fromCache, false, 'B actually re-queries the provider');
  assert.equal(provider.calls.loadCalendarRange, callsBefore + 1);
  assert.ok(store.getItemById('day16'), 'the date-based event of June 16 is NOT skipped');
  assert.ok(store.getItemById('late'), 'the intersecting timed event is loaded');

  // And the mirror case: same dateRange, different instantRange.
  const C = { dateRange: { from: '2027-06-15', to: '2027-06-15' }, instantRange: { startAt: '2027-06-15T09:00:00.000Z', endAt: '2027-06-15T12:00:00.000Z' }, displayTimeZone: 'UTC' };
  assert.equal(store.isRangeLoaded(C), false, 'C is NOT covered by A (instantRange differs)');
  const resultC = await store.ensureRange(C);
  assert.equal(resultC.fromCache, false);
  assert.ok(store.getItemById('early'), 'the morning window loads its timed event');
});

/** §P2.7 — identical repeated query uses the established coverage. */
test('an identical repeated combined query is served from coverage', async () => {
  const provider = createMockApiProvider({ items: ITEMS, latencyMs: 2 });
  const store = createCalendarDataStore({ provider });
  const query = { dateRange: { from: '2027-06-15', to: '2027-06-15' }, instantRange: WINDOW, displayTimeZone: 'UTC' };
  await store.ensureRange(query);
  const callsAfterFirst = provider.calls.loadCalendarRange;
  const second = await store.ensureRange(query);
  assert.equal(second.fromCache, true, 'no redundant provider call for an identical query');
  assert.equal(provider.calls.loadCalendarRange, callsAfterFirst);
});

/** A combined load never covers a pure calendar or pure instant scope. */
test('combined coverage never bleeds into single-range families', async () => {
  const provider = createMockApiProvider({ items: ITEMS, latencyMs: 2 });
  const store = createCalendarDataStore({ provider });
  const combined = { dateRange: { from: '2027-06-15', to: '2027-06-15' }, instantRange: WINDOW, displayTimeZone: 'UTC' };
  await store.ensureRange(combined);

  assert.equal(store.isRangeLoaded({ dateRange: { from: '2027-06-15', to: '2027-06-15' }, displayTimeZone: 'UTC' }), false,
    'a pure calendar query is NOT covered by a combined load');
  assert.equal(store.isRangeLoaded({ instantRange: WINDOW }), false,
    'a pure instant query is NOT covered by a combined load');
  assert.equal(store.isRangeLoaded(combined), true, 'the combined scope itself is covered');
});

/** Spec scenario — combined query loads both kinds correctly. */
test('store: a combined query loads both date-keyed and instant-keyed events', async () => {
  const provider = createMockApiProvider({ items: ITEMS, latencyMs: 2 });
  const store = createCalendarDataStore({ provider });
  const result = await store.ensureRange({
    dateRange: { from: '2027-06-15', to: '2027-06-16' },
    instantRange: WINDOW,
    displayTimeZone: 'UTC'
  });
  assert.equal(result.status, 'loaded');
  // late + day15 + day16 + range14_17 = 4 items; early/endsAtStart/startsAtEnd excluded.
  assert.equal(store.getItems().length, 4, 'exactly the contract-selected set');
  const ids = store.getItems().map((item) => item.id).sort();
  assert.deepEqual(ids, ['day15', 'day16', 'late', 'range14_17']);
});
