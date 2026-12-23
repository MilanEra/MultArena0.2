// Store.clear() safety (Phase 1.1.1 §P3): a full lifecycle reset that
// aborts the in-flight request, discards its late answer and leaves the
// store ready — for providers WITH AbortSignal support and WITHOUT it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCalendarDataStore } from '../src/data-access/calendar-data-store.js';
import { createMockApiProvider } from '../src/data-access/mock-api-provider.js';

const MATCH = {
  id: 'm-1', entityType: 'match', sport: 'football',
  temporalSpec: { type: 'instant', startAt: '2027-06-15T18:00:00.000Z', endAt: '2027-06-15T20:00:00.000Z', timeZoneId: 'UTC' },
  timeConfirmationStatus: 'confirmed', eventStatus: 'scheduled', verificationStatus: 'verified',
  dataset: 'test', title: 'M', venue: 'V', location: 'L', tz: 'UTC'
};
const RANGE = { dateRange: { from: '2027-06-01', to: '2027-06-30' }, displayTimeZone: 'UTC' };

test('clear() aborts an in-flight request; the late answer restores NOTHING', async () => {
  const provider = createMockApiProvider({ items: [MATCH], latencyMs: 80 });
  const store = createCalendarDataStore({ provider });
  const inFlight = store.ensureRange(RANGE); // still loading when clear() hits
  await new Promise((resolve) => setTimeout(resolve, 5));

  store.clear();
  assert.equal(store.getState().status, 'idle', 'status is the clean state');
  assert.equal(store.getItems().length, 0, 'no items');
  assert.equal(store.isRangeLoaded(RANGE), false, 'no coverage');
  assert.equal(store.getStats().inFlight, 0, 'the active request reference is dropped');

  const late = await inFlight; // the old promise must settle, not hang
  assert.ok(late.aborted === true || late.superseded === true,
    `the late answer is discarded, not applied (${JSON.stringify(late)})`);
  assert.equal(store.getItems().length, 0, 'the late answer added no data');
  assert.equal(store.isRangeLoaded(RANGE), false, 'the late answer restored no coverage');
  assert.equal(store.getState().status, 'idle', 'the late answer did not touch the status');

  // The store is ready for new requests right away.
  const fresh = await store.ensureRange(RANGE);
  assert.equal(fresh.status, 'loaded', 'a new request after clear() succeeds');
  assert.ok(store.getItemById('m-1'));
  assert.equal(store.isRangeLoaded(RANGE), true);
});

test('clear() discards a late answer even from a provider WITHOUT abort support', async () => {
  // This provider ignores AbortSignal: the request completes anyway.
  const stubborn = {
    ...createMockApiProvider({ items: [MATCH], latencyMs: 60 }),
    async loadCalendarRange(query, options) {
      await new Promise((resolve) => setTimeout(resolve, 60)); // ignores the signal
      return [MATCH];
    }
  };
  const store = createCalendarDataStore({ provider: stubborn });
  const inFlight = store.ensureRange(RANGE);
  await new Promise((resolve) => setTimeout(resolve, 5));
  store.clear();

  const late = await inFlight;
  // The epoch guard discards the response regardless of abort support.
  assert.ok(late.aborted === true || late.superseded === true,
    `an unstoppable late answer is still discarded (${JSON.stringify(late)})`);
  assert.equal(store.getItems().length, 0, 'no data resurrected');
  assert.equal(store.isRangeLoaded(RANGE), false, 'no coverage resurrected');
  assert.equal(store.getState().status, 'idle');
});

test('clear() also resets diagnostics and bootstrap state', async () => {
  const provider = createMockApiProvider({ items: [MATCH], latencyMs: 2 });
  const store = createCalendarDataStore({ provider });
  await store.bootstrap(RANGE);
  assert.equal(store.isBootstrapped(), true);

  store.clear();
  assert.equal(store.isBootstrapped(), false);
  assert.deepEqual(store.getRejectedRecords(), [], 'diagnostics reset');
  assert.equal(store.getState().lastError, null);
});

test('clear() with nothing in flight is a safe no-op', () => {
  const store = createCalendarDataStore({ provider: createMockApiProvider({ items: [], latencyMs: 2 }) });
  assert.doesNotThrow(() => store.clear());
  assert.equal(store.getState().status, 'idle');
});
