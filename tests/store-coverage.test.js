// Range coverage identity tests (Phase 1.1 §P2): a loaded range may only be
// reused for queries that would return the SAME records — the same dates in
// a different timezone (different absolute boundaries) or with different
// provider-side filters are different queries.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCalendarDataStore } from '../src/data-access/calendar-data-store.js';
import { createMockApiProvider } from '../src/data-access/mock-api-provider.js';

/** A timed event whose UTC day and Auckland day differ. */
const NIGHT_MATCH = {
  id: 'night-1',
  entityType: 'match',
  sport: 'football',
  temporalSpec: { type: 'instant', startAt: '2027-06-14T22:30:00.000Z', endAt: '2027-06-15T00:30:00.000Z', timeZoneId: 'Pacific/Auckland' },
  timeConfirmationStatus: 'confirmed',
  eventStatus: 'scheduled',
  verificationStatus: 'verified',
  dataset: 'test',
  title: 'Auckland Night Match',
  venue: 'V', location: 'L', tz: 'Pacific/Auckland'
};
const JUNE_SERIES = {
  id: 'series-1',
  entityType: 'competition_edition',
  sport: 'hockey',
  temporalSpec: { type: 'date_range', startDate: '2027-06-01', endDate: '2027-06-30' },
  timeConfirmationStatus: 'confirmed',
  eventStatus: 'scheduled',
  verificationStatus: 'verified',
  dataset: 'test',
  title: 'June Series', venue: 'V', location: 'L', tz: 'UTC'
};

const query = (from, to, extra = {}) => ({ dateRange: { from, to }, displayTimeZone: 'UTC', ...extra });

function newStore(items) {
  const provider = createMockApiProvider({ items, latencyMs: 2 });
  return { provider, store: createCalendarDataStore({ provider }) };
}

test('the same calendar dates in a different timezone reload (different absolute boundaries)', async () => {
  const { store, provider } = newStore([NIGHT_MATCH]);
  // UTC June 15 covers [00:00Z, 24:00Z); Auckland June 15 covers
  // [2027-06-14T12:00Z, 2027-06-15T12:00Z) — different absolute windows.
  await store.ensureRange(query('2027-06-15', '2027-06-15'));
  assert.equal(provider.calls.loadCalendarRange, 1);
  await store.ensureRange({ dateRange: { from: '2027-06-15', to: '2027-06-15' }, displayTimeZone: 'Pacific/Auckland' });
  assert.equal(provider.calls.loadCalendarRange, 2,
    'same dates, different zone — the provider must be asked again');
  // And the results differ where they should: the night match starts
  // 22:30Z on June 14 — inside the Auckland window, on the UTC day before.
  const utc = await store.search(''); // passthrough sanity — search not needed here
  assert.ok(store.getItems().length === 1);
});

test('an identical query never reloads', async () => {
  const { store, provider } = newStore([NIGHT_MATCH]);
  await store.ensureRange(query('2027-06-01', '2027-06-30'));
  const second = await store.ensureRange(query('2027-06-01', '2027-06-30'));
  assert.equal(second.fromCache, true);
  assert.equal(provider.calls.loadCalendarRange, 1);
});

test('changing provider-side filters never skips necessary events', async () => {
  const { store, provider } = newStore([NIGHT_MATCH, JUNE_SERIES]);
  // Option A policy: the app never filters provider-side — but IF a
  // filtered query is issued, its coverage may not cover the unfiltered one.
  await store.ensureRange(query('2027-06-01', '2027-06-30', { filters: { sportIds: ['hockey'] } }));
  assert.equal(store.getItems().length, 1, 'filtered load returns only hockey');
  const unfiltered = await store.ensureRange(query('2027-06-01', '2027-06-30'));
  assert.equal(unfiltered.fromCache, false, 'the filtered coverage does not cover the unfiltered query');
  assert.equal(store.getItems().length, 2, 'after the unfiltered load NOTHING is missing');
  assert.equal(provider.calls.loadCalendarRange, 2);
  // And the same filtered query again is cached.
  const again = await store.ensureRange(query('2027-06-01', '2027-06-30', { filters: { sportIds: ['hockey'] } }));
  assert.equal(again.fromCache, true);
});

test('a full-range provider answer keeps the whole set (client-side filtering stays local)', async () => {
  const { store } = newStore([NIGHT_MATCH, JUNE_SERIES]);
  await store.ensureRange(query('2027-06-01', '2027-06-30'));
  const items = store.getItems();
  assert.equal(items.length, 2, 'the store holds the full set; sport filtering is a selector concern');
});

test('overlapping ranges merge correctly and never create false coverage', async () => {
  const { store, provider } = newStore([JUNE_SERIES]);
  await store.ensureRange(query('2027-06-01', '2027-06-15'));
  await store.ensureRange(query('2027-06-10', '2027-06-20'));
  assert.equal(provider.calls.loadCalendarRange, 2);
  assert.equal(store.getItems().length, 1, 'no duplicates from overlapping loads');
  assert.equal(store.isRangeLoaded(query('2027-06-05', '2027-06-18')), true, 'inside both loads');
  assert.equal(store.isRangeLoaded(query('2027-05-31', '2027-06-18')), false, 'the edge day before is NOT covered');
  assert.equal(store.isRangeLoaded(query('2027-06-05', '2027-06-21')), false, 'the edge day after is NOT covered');
});

test('an aborted request never marks its range as loaded', async () => {
  const base = createMockApiProvider({ items: [JUNE_SERIES], latencyMs: 300 });
  const provider = {
    ...base,
    async loadCalendarRange(q, options) { return base.loadCalendarRange(q, options); }
  };
  const store = createCalendarDataStore({ provider });
  const slow = store.ensureRange(query('2027-06-01', '2027-06-15')); // slow load in flight
  await new Promise((resolve) => setTimeout(resolve, 5));
  await store.ensureRange(query('2027-07-01', '2027-07-31')); // supersedes → aborts the slow one
  const late = await slow;
  assert.ok(late.aborted || late.superseded);
  assert.equal(store.isRangeLoaded(query('2027-06-01', '2027-06-15')), false,
    'the aborted June load is NOT covered');
});

test('a pagination-incomplete response is ingested but NEVER marks coverage', async () => {
  const items = [JUNE_SERIES];
  let page = 1;
  const provider = {
    ...createMockApiProvider({ items, latencyMs: 2 }),
    async loadCalendarRange() {
      if (page === 1) {
        page = 2;
        return { items: [JUNE_SERIES], hasMore: true }; // first page only
      }
      return items; // complete array
    }
  };
  const store = createCalendarDataStore({ provider });
  const partial = await store.ensureRange(query('2027-06-01', '2027-06-30'));
  assert.equal(partial.status, 'partial');
  assert.equal(partial.complete, false);
  assert.equal(store.getItems().length, 1, 'the partial data is available');
  assert.equal(store.isRangeLoaded(query('2027-06-01', '2027-06-30')), false,
    'the first page is never mistaken for a full load');
  const complete = await store.ensureRange(query('2027-06-01', '2027-06-30'));
  assert.equal(complete.status, 'loaded');
  assert.equal(store.isRangeLoaded(query('2027-06-01', '2027-06-30')), true);
});

test('an unloadable provider response is an error, not an empty success', async () => {
  const provider = {
    ...createMockApiProvider({ items: [], latencyMs: 2 }),
    async loadCalendarRange() { return { total: 0 }; } // malformed envelope
  };
  const store = createCalendarDataStore({ provider });
  const result = await store.ensureRange(query('2027-06-01', '2027-06-30'));
  assert.equal(result.status, 'error');
  assert.ok(result.error instanceof TypeError);
  assert.equal(store.isRangeLoaded(query('2027-06-01', '2027-06-30')), false);
});
