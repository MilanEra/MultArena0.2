// Store upsert, stale protection and invalidation tests (Phase 1.1 §P3).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCalendarDataStore } from '../src/data-access/calendar-data-store.js';
import { createMockApiProvider } from '../src/data-access/mock-api-provider.js';
import { eventsOnKey } from '../src/features/selectors.js';

const matchAt = (id, startAt, endAt, updatedAt) => ({
  id,
  entityType: 'match',
  sport: 'football',
  temporalSpec: { type: 'instant', startAt, endAt, timeZoneId: 'UTC' },
  timeConfirmationStatus: 'confirmed',
  eventStatus: 'scheduled',
  verificationStatus: 'verified',
  dataset: 'test',
  title: 'Movable Match',
  venue: 'V', location: 'L', tz: 'UTC',
  updatedAt
});

const JUNE_15_18 = matchAt('match-1', '2027-06-15T18:00:00.000Z', '2027-06-15T20:00:00.000Z', '2027-01-01T00:00:00.000Z');
const JUNE_16_20 = matchAt('match-1', '2027-06-16T20:00:00.000Z', '2027-06-16T22:00:00.000Z', '2027-01-02T00:00:00.000Z');

const range = (from, to) => ({ dateRange: { from, to }, displayTimeZone: 'UTC' });
const JUNE = range('2027-06-01', '2027-06-30');

/** A mock provider whose served list can be retargeted between loads. */
function makeProvider(items, { latencyMs = 2 } = {}) {
  const base = createMockApiProvider({ items, latencyMs });
  const wrapper = {
    fail: false,
    serving: items,
    ...base,
    async loadCalendarRange(query, options) {
      base.calls.loadCalendarRange += 1;
      if (wrapper.fail) throw new Error('provider down');
      return createMockApiProvider({ items: wrapper.serving, latencyMs })
        .loadCalendarRange(query, options);
    },
    get items() { return wrapper.serving; },
    set items(next) { wrapper.serving = next; }
  };
  return wrapper;
}

test('Test A — an updated match replaces the old version under the same id', async () => {
  const provider = makeProvider([JUNE_15_18]);
  const store = createCalendarDataStore({ provider });
  await store.ensureRange(JUNE);
  assert.equal(store.getItems().length, 1);

  provider.items = [JUNE_16_20]; // the schedule changed: June 16, 20:00–22:00
  const refreshed = await store.refresh(JUNE);
  assert.equal(refreshed.updated, 1, 'the new version replaced the old one');
  assert.equal(store.getItems().length, 1, 'exactly ONE record — no duplicate');
  const item = store.getItemById('match-1');
  assert.equal(item.start, '2027-06-16T20:00:00.000Z', 'the new time is available under the same id');
  assert.equal(item.end, '2027-06-16T22:00:00.000Z');
});

test('Test B — a stale version never overwrites a newer one', async () => {
  const provider = makeProvider([JUNE_16_20]); // stored: updatedAt Jan 2
  const store = createCalendarDataStore({ provider });
  await store.ensureRange(JUNE);

  provider.items = [JUNE_15_18]; // incoming: updatedAt Jan 1 — older
  const refreshed = await store.refresh(JUNE);
  assert.equal(refreshed.status, 'loaded');
  assert.equal(store.getItemById('match-1').start, '2027-06-16T20:00:00.000Z',
    'the newer version survives the stale update');
  assert.equal(store.getStats().stale, 1, 'the stale attempt is counted, not silent');
});

test('Test C — a match moved between days leaves no stale day behind', async () => {
  const provider = makeProvider([JUNE_15_18]);
  const store = createCalendarDataStore({ provider });
  let rerenders = 0;
  store.setOnItemsChanged(() => { rerenders += 1; });
  await store.ensureRange(JUNE);
  const before = eventsOnKey('2027-06-15', store.getItems());
  assert.ok(before.some((item) => item.id === 'match-1' && item.start === '2027-06-15T18:00:00.000Z'));

  provider.items = [JUNE_16_20];
  await store.refresh(JUNE);

  const items = store.getItems();
  const on15 = eventsOnKey('2027-06-15', items);
  const on16 = eventsOnKey('2027-06-16', items);
  assert.ok(!on15.some((item) => item.id === 'match-1'), 'the old day no longer shows the moved match');
  assert.ok(on16.some((item) => item.id === 'match-1' && item.start === '2027-06-16T20:00:00.000Z'),
    'the new day shows the updated event');
  assert.ok(rerenders >= 2, 'the change notified the application (re-render)');
});

test('Test D — a failed update keeps the previous valid data and invalidates coverage', async () => {
  const provider = makeProvider([JUNE_15_18]);
  const store = createCalendarDataStore({ provider });
  await store.ensureRange(JUNE);

  provider.fail = true; // the provider goes down
  provider.items = [];
  const failed = await store.refresh(JUNE);
  assert.equal(failed.status, 'error');
  assert.ok(failed.error instanceof Error);
  assert.ok(store.getItemById('match-1'), 'previous valid data survives the failed refresh');
  assert.equal(store.isRangeLoaded(JUNE), false,
    'the range is NOT marked covered — old coverage is not proof of freshness');
  assert.ok(store.getState().lastError instanceof Error, 'the error is available to the calling layer');

  provider.fail = false;
  provider.items = [JUNE_16_20];
  const retried = await store.refresh(JUNE);
  assert.equal(retried.status, 'loaded');
  assert.equal(store.getItemById('match-1').start, '2027-06-16T20:00:00.000Z');
});

test('Test E — reloading the identical record neither duplicates nor churns', async () => {
  const provider = makeProvider([JUNE_15_18]);
  const store = createCalendarDataStore({ provider });
  let rerenders = 0;
  store.setOnItemsChanged(() => { rerenders += 1; });
  await store.ensureRange(JUNE);
  const callsAfterFirst = provider.calls.loadCalendarRange;
  assert.equal(rerenders, 1);

  await store.refresh(JUNE); // same records again, forced
  const stats = store.getStats();
  assert.equal(store.getItems().length, 1, 'no duplicate created');
  assert.equal(stats.updated, 0, 'identical content triggers no update');
  assert.equal(rerenders, 1, 'no unnecessary change notifications');
  assert.ok(provider.calls.loadCalendarRange > callsAfterFirst, 'the forced refresh did hit the provider');
});

test('updatedAt freshness policy — all comparison cases are deterministic', async () => {
  // neither versioned → last-write-wins
  const providerA = makeProvider([matchAt('m-a', '2027-06-15T18:00:00.000Z', '2027-06-15T20:00:00.000Z', undefined)]);
  const storeA = createCalendarDataStore({ provider: providerA });
  await storeA.ensureRange(JUNE);
  providerA.items = [matchAt('m-a', '2027-06-16T18:00:00.000Z', '2027-06-16T20:00:00.000Z', undefined)];
  await storeA.refresh(JUNE);
  assert.equal(storeA.getItemById('m-a').start, '2027-06-16T18:00:00.000Z',
    'both unversioned → deterministic last-write-wins (documented)');

  // versioned beats unversioned
  const providerB = makeProvider([matchAt('m-b', '2027-06-15T18:00:00.000Z', '2027-06-15T20:00:00.000Z', undefined)]);
  const storeB = createCalendarDataStore({ provider: providerB });
  await storeB.ensureRange(JUNE);
  providerB.items = [matchAt('m-b', '2027-06-16T18:00:00.000Z', '2027-06-16T20:00:00.000Z', '2027-05-01T00:00:00.000Z')];
  await storeB.refresh(JUNE);
  assert.equal(storeB.getItemById('m-b').start, '2027-06-16T18:00:00.000Z', 'a versioned record beats an unversioned one');

  // unversioned never beats versioned
  const providerC = makeProvider([matchAt('m-c', '2027-06-15T18:00:00.000Z', '2027-06-15T20:00:00.000Z', '2027-05-01T00:00:00.000Z')]);
  const storeC = createCalendarDataStore({ provider: providerC });
  await storeC.ensureRange(JUNE);
  providerC.items = [matchAt('m-c', '2027-06-17T18:00:00.000Z', '2027-06-17T20:00:00.000Z', undefined)];
  await storeC.refresh(JUNE);
  assert.equal(storeC.getItemById('m-c').start, '2027-06-15T18:00:00.000Z',
    'an unversioned record never replaces a versioned one');

  // equal revision with different content keeps the stored record
  const providerD = makeProvider([matchAt('m-d', '2027-06-15T18:00:00.000Z', '2027-06-15T20:00:00.000Z', '2027-05-01T00:00:00.000Z')]);
  const storeD = createCalendarDataStore({ provider: providerD });
  await storeD.ensureRange(JUNE);
  providerD.items = [matchAt('m-d', '2027-06-18T18:00:00.000Z', '2027-06-18T20:00:00.000Z', '2027-05-01T00:00:00.000Z')];
  await storeD.refresh(JUNE);
  assert.equal(storeD.getItemById('m-d').start, '2027-06-15T18:00:00.000Z',
    'same revision keeps the stored record (content changes must bump updatedAt)');
});

test('invalidate + ensureRange reload on demand; clear resets the lifecycle', async () => {
  const provider = makeProvider([JUNE_15_18]);
  const store = createCalendarDataStore({ provider });
  await store.ensureRange(JUNE);
  assert.equal(store.isRangeLoaded(JUNE), true);

  store.invalidate(JUNE);
  assert.equal(store.isRangeLoaded(JUNE), false, 'invalidation drops the coverage');
  assert.ok(store.getItemById('match-1'), 'invalidation keeps the items (soft)');

  const calls = provider.calls.loadCalendarRange;
  await store.ensureRange(JUNE); // not covered → provider asked again
  assert.ok(provider.calls.loadCalendarRange > calls);
  assert.equal(store.isRangeLoaded(JUNE), true);

  store.clear();
  assert.equal(store.getItems().length, 0, 'clear resets items');
  assert.equal(store.isRangeLoaded(JUNE), false, 'clear resets coverage');
  assert.equal(store.isBootstrapped(), false);
});
