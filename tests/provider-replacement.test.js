// Provider replacement & refresh semantics (Phase 1.1.1 §P1, §P5).
//
// This file reconfigures the process-global data source on purpose — it
// runs in its own test process, so no other suite observes these states.
import test from 'node:test';
import assert from 'node:assert/strict';
import { configureDataSource, getActiveProvider, getDataset } from '../src/data-access/data-source.js';
import { createMockApiProvider } from '../src/data-access/mock-api-provider.js';

const REAL_A = {
  id: 'real-a1',
  entityType: 'match',
  sport: 'football',
  temporalSpec: { type: 'instant', startAt: '2027-06-15T18:00:00.000Z', endAt: '2027-06-15T20:00:00.000Z', timeZoneId: 'UTC' },
  timeConfirmationStatus: 'confirmed', eventStatus: 'scheduled', verificationStatus: 'verified',
  dataset: 'real', sourceIds: ['real-a'], title: 'From Provider A', venue: 'V', location: 'L', tz: 'UTC'
};
const REAL_B = {
  id: 'real-b1',
  entityType: 'match',
  sport: 'football',
  temporalSpec: { type: 'instant', startAt: '2027-06-16T18:00:00.000Z', endAt: '2027-06-16T20:00:00.000Z', timeZoneId: 'UTC' },
  timeConfirmationStatus: 'confirmed', eventStatus: 'scheduled', verificationStatus: 'verified',
  dataset: 'real', sourceIds: ['real-b'], title: 'From Provider B', venue: 'V', location: 'L', tz: 'UTC'
};

const WIDE = { dateRange: { from: '2026-01-01', to: '2028-12-31' }, displayTimeZone: 'UTC' };

/** Scenario 1 — Provider replacement with the SAME dataset. */
test('replacing the provider for the same dataset rebuilds the store onto the NEW provider', async () => {
  const providerA = createMockApiProvider({ items: [REAL_A], latencyMs: 2 });
  configureDataSource({ dataset: 'real', providers: { real: providerA } });
  const { store: storeA } = await import('../src/data-access/store-instance.js');
  await storeA.bootstrap(WIDE);
  assert.ok(storeA.getItemById('real-a1'), 'provider A served its event');
  const storeIdA = storeA.getState().itemCount;

  // Same dataset, DIFFERENT provider instance → the store must rebind.
  const providerB = createMockApiProvider({ items: [REAL_B], latencyMs: 2 });
  configureDataSource({ dataset: 'real', providers: { real: providerB } });
  assert.equal(getActiveProvider(), providerB, 'getActiveProvider returns the NEW provider');

  const { store: storeB } = await import('../src/data-access/store-instance.js');
  assert.notEqual(storeB, storeA, 'the store was rebuilt for the new provider');
  await storeB.bootstrap(WIDE);
  assert.ok(storeB.getItemById('real-b1'), 'the new store loads through Provider B');
  assert.equal(storeB.getItemById('real-a1'), null, 'Provider A data never leaks into the new store');
  assert.equal(storeB.getStats().providerCalls, 1, 'exactly one bootstrap call went to Provider B');
  assert.ok(providerB.calls.loadCalendarRange >= 1, 'Provider B actually received the request');
  assert.equal(storeIdA, 1);

  configureDataSource({ dataset: 'demo' });
});

test('a new store request is served by Provider B, not the replaced Provider A', async () => {
  const providerA = createMockApiProvider({ items: [REAL_A], latencyMs: 2 });
  configureDataSource({ dataset: 'real', providers: { real: providerA } });
  await import('../src/data-access/store-instance.js');
  const callsA0 = providerA.calls.loadCalendarRange;

  const providerB = createMockApiProvider({ items: [REAL_B], latencyMs: 2 });
  configureDataSource({ dataset: 'real', providers: { real: providerB } });
  const { store } = await import('../src/data-access/store-instance.js');
  await store.ensureRange({ dateRange: { from: '2027-06-01', to: '2027-06-30' }, displayTimeZone: 'UTC' });

  assert.equal(providerA.calls.loadCalendarRange, callsA0, 'Provider A is not consulted anymore');
  assert.ok(providerB.calls.loadCalendarRange >= 1, 'the request reached Provider B');
  assert.ok(store.getItemById('real-b1'));
  configureDataSource({ dataset: 'demo' });
});

test('reconfiguring the SAME dataset with the SAME provider is a no-op (no unnecessary rebuild)', async () => {
  const provider = createMockApiProvider({ items: [REAL_A], latencyMs: 2 });
  configureDataSource({ dataset: 'real', providers: { real: provider } });
  const { store: first } = await import('../src/data-access/store-instance.js');
  await first.bootstrap(WIDE);
  const callsAfterFirst = provider.calls.loadCalendarRange;

  // Same dataset + same provider instance → no rebuild, no data loss.
  configureDataSource({ dataset: 'real', providers: { real: provider } });
  const { store: second } = await import('../src/data-access/store-instance.js');
  assert.equal(second, first, 'the store is NOT rebuilt for an identical configuration');
  assert.ok(second.getItemById('real-a1'), 'the previously loaded data survives');
  assert.equal(provider.calls.loadCalendarRange, callsAfterFirst, 'no reload was triggered');
  configureDataSource({ dataset: 'demo' });
});

/** §P5 — refresh() semantics with an in-flight request. */
test('two identical in-flight ensureRange() calls share ONE provider request', async () => {
  const provider = createMockApiProvider({ items: [REAL_A], latencyMs: 40 });
  configureDataSource({ dataset: 'real', providers: { real: provider } });
  const { store } = await import('../src/data-access/store-instance.js');
  store.invalidate(WIDE);
  const first = store.ensureRange(WIDE); // plain, NOT forced → in flight
  const second = store.ensureRange(WIDE); // identical → must share
  const results = await Promise.all([first, second]);
  assert.ok(results.every((entry) => entry.status === 'loaded'));
  assert.equal(store.getStats().providerCalls, 1,
    'identical in-flight ensureRange() requests share ONE provider call');
  // Coverage is now established: a further identical query is a cache hit.
  const third = store.ensureRange(WIDE);
  const shared = await third;
  assert.equal(shared.fromCache, true, 'the covered scope is served without a new call');
  configureDataSource({ dataset: 'demo' });
});

test('refresh() during an in-flight request starts a NEW load and discards the OLD late answer', async () => {
  const provider = createMockApiProvider({ items: [REAL_A], latencyMs: 120 });
  configureDataSource({ dataset: 'real', providers: { real: provider } });
  const { store } = await import('../src/data-access/store-instance.js');
  const slow = store.ensureRange(WIDE); // slow request in flight
  await new Promise((resolve) => setTimeout(resolve, 5));

  const fresh = await store.refresh(WIDE); // forced: must NOT reuse the slow promise
  assert.equal(fresh.status, 'loaded', 'the forced refresh completed');
  assert.equal(store.getStats().providerCalls, 2, 'refresh issued its own provider call');
  const slowResult = await slow;
  assert.ok(slowResult.aborted === true || slowResult.superseded === true,
    `the older in-flight answer is discarded, never applied (${JSON.stringify(slowResult)})`);
  assert.ok(store.getItemById('real-a1'), 'the data from the freshest successful load is present');
  assert.equal(store.getState().status, 'loaded');
  configureDataSource({ dataset: 'demo' });
});

test('refresh() with the same provider: the in-flight slow response is discarded, the fresh one wins', async () => {
  // A controllable provider: the FIRST load is slow and serves OLD data;
  // after refresh() the provider serves NEW data quickly.
  let slowFirst = true;
  const OLD = { ...REAL_A, id: 'real-a1', title: 'Old' };
  const NEW = { ...REAL_A, id: 'real-a1', title: 'New', updatedAt: '2027-02-02T00:00:00.000Z' };
  const serving = () => (slowFirst ? OLD : NEW);
  const base = createMockApiProvider({ items: [OLD], latencyMs: 2 });
  const provider = {
    ...base,
    async loadCalendarRange(query, options) {
      base.calls.loadCalendarRange += 1;
      if (slowFirst) await new Promise((resolve) => setTimeout(resolve, 80));
      return createMockApiProvider({ items: [serving()], latencyMs: 2 }).loadCalendarRange(query, options);
    }
  };
  configureDataSource({ dataset: 'real', providers: { real: provider } });
  const { store } = await import('../src/data-access/store-instance.js');

  const slow = store.ensureRange(WIDE); // the slow first load (old data) in flight
  await new Promise((resolve) => setTimeout(resolve, 5));
  slowFirst = false; // the provider now has the NEW version

  const fresh = await store.refresh(WIDE); // forced: NEW provider call
  assert.equal(fresh.status, 'loaded', 'the forced refresh completed');
  assert.equal(store.getStats().providerCalls, 2, 'refresh fired a SECOND provider call (no reuse)');
  const slowResult = await slow;
  assert.ok(slowResult.aborted === true || slowResult.superseded === true,
    `the older in-flight request is discarded, not applied (${JSON.stringify(slowResult)})`);
  assert.equal(store.getItemById('real-a1')?.title, 'New', 'the fresh data is in the store');
  assert.equal(store.getState().status, 'loaded', 'the store status reflects the newest request');
  configureDataSource({ dataset: 'demo' });
});

test('invalidate() drops coverage; the next ensureRange() re-queries the provider', async () => {
  const provider = createMockApiProvider({ items: [REAL_A], latencyMs: 2 });
  configureDataSource({ dataset: 'real', providers: { real: provider } });
  const { store } = await import('../src/data-access/store-instance.js');
  await store.bootstrap(WIDE);
  const callsAfterBootstrap = provider.calls.loadCalendarRange;

  store.invalidate(WIDE);
  assert.equal(store.isRangeLoaded(WIDE), false, 'coverage invalidated');
  await store.ensureRange(WIDE);
  assert.equal(provider.calls.loadCalendarRange, callsAfterBootstrap + 1, 'the provider was asked again');
  assert.equal(store.isRangeLoaded(WIDE), true);
  configureDataSource({ dataset: 'demo' });
});
