// Store lifecycle end on provider replacement (Phase 1.1.1.2 §P1).
//
// dispose() is the FINAL shutdown of a store instance: abort + epoch
// invalidation of the in-flight request (loadCalendarRange AND
// getCalendarItemById), listener drop, idempotence — while clear() keeps
// its reset-and-continue semantics. The store-instance rebuild disposes
// the previous store whenever the effective source changes.
//
// Harness notes: node:test may run the tests of one file concurrently;
// every test here touches the process-global data source, so the file
// uses one sequential root describe() block. Replacement scenarios
// (rebuild + dispose inside a single test) exercise the real
// store-instance.js path; unit scenarios build private stores via
// createCalendarDataStore to avoid cross-test module state. There is NO
// resetDataSource() teardown on purpose: it nulls the store-instance
// rebuild listener, and the next configure would silently skip the rebuild
// (a disposed binding would linger). Each test instead starts by
// configuring its OWN providers.real — the demo→real / provider-instance
// change always fires the live rebuild exactly as in the application.
import test from 'node:test';
import assert from 'node:assert/strict';
import { configureDataSource, getActiveProvider } from '../src/data-access/data-source.js';
import { createCalendarDataStore } from '../src/data-access/calendar-data-store.js';
import { createMockApiProvider } from '../src/data-access/mock-api-provider.js';

const mkItem = (id, hour) => ({
  id, entityType: 'match', sport: 'football',
  temporalSpec: { type: 'instant', startAt: `2027-06-15T${String(hour).padStart(2, '0')}:00:00.000Z`, endAt: `2027-06-15T${String(hour + 2).padStart(2, '0')}:00:00.000Z`, timeZoneId: 'UTC' },
  timeConfirmationStatus: 'confirmed', eventStatus: 'scheduled', verificationStatus: 'verified',
  dataset: 'real', sourceIds: [], title: `From ${id}`, venue: 'V', location: 'L', tz: 'UTC'
});
const REAL_A = mkItem('real-a1', 18);
const REAL_B = mkItem('real-b1', 18);
const WIDE = { dateRange: { from: '2026-01-01', to: '2028-12-31' }, displayTimeZone: 'UTC' };

test.describe('store lifecycle (sequential — process-global data source)', { concurrency: false }, () => {
  /** Scenario A — provider replacement with an in-flight request. */
  test('replacement disposes the old store: abort, no late mutation, no UI callback', async () => {
    const providerA = createMockApiProvider({ items: [REAL_A], latencyMs: 120 });
    configureDataSource({ dataset: 'real', providers: { real: providerA } });
    const { store: storeA } = await import('../src/data-access/store-instance.js');

    let listenerCalls = 0;
    storeA.setOnItemsChanged(() => { listenerCalls += 1; });

    const inFlight = storeA.ensureRange(WIDE); // slow provider A request in flight
    await new Promise((resolve) => setTimeout(resolve, 5));

    // Replace the provider for the SAME dataset — rebuild + dispose.
    const providerB = createMockApiProvider({ items: [REAL_B], latencyMs: 2 });
    configureDataSource({ dataset: 'real', providers: { real: providerB } });
    const { store: storeB } = await import('../src/data-access/store-instance.js');

    assert.equal(storeA.isDisposed(), true, 'the previous store lifecycle is ended');
    assert.equal(storeB.isDisposed(), false, 'the new store is live');
    assert.notEqual(storeA, storeB, 'the binding points to the rebuilt store');
    assert.equal(getActiveProvider(), providerB, 'the new store is bound to provider B');

    // The old request settles as discarded — provider A honoured AbortSignal
    // here (the epoch guard alone would suffice).
    const late = await inFlight;
    assert.ok(late.aborted === true || late.superseded === true,
      `the late provider A answer is discarded (${JSON.stringify(late)})`);
    assert.ok(providerA.calls.aborted >= 1, 'provider A received the abort (AbortSignal path)');
    assert.equal(storeA.getItems().length, 0, 'no data entered the disposed store');
    assert.equal(storeA.isRangeLoaded(WIDE), false, 'no coverage was restored');
    assert.equal(listenerCalls, 0, 'the disposed store NEVER called its UI listener');
    assert.equal(storeA.getState().status, 'idle', 'the disposed store status is idle');
  });

  test('a stubborn provider (no AbortSignal support) is still discarded by the epoch guard', async () => {
    const stubborn = {
      ...createMockApiProvider({ items: [REAL_A], latencyMs: 80 }),
      async loadCalendarRange(query, options) {
        // Ignores the signal: completes anyway after 80ms.
        await new Promise((resolve) => setTimeout(resolve, 80));
        return [REAL_A];
      }
    };
    configureDataSource({ dataset: 'real', providers: { real: stubborn } });
    const { store: storeA } = await import('../src/data-access/store-instance.js');
    let listenerCalls = 0;
    storeA.setOnItemsChanged(() => { listenerCalls += 1; });

    const inFlight = storeA.ensureRange(WIDE);
    await new Promise((resolve) => setTimeout(resolve, 5));

    const providerB = createMockApiProvider({ items: [REAL_B], latencyMs: 2 });
    configureDataSource({ dataset: 'real', providers: { real: providerB } });

    const late = await inFlight;
    assert.ok(late.aborted === true || late.superseded === true,
      `an unstoppable late answer is still discarded (${JSON.stringify(late)})`);
    assert.equal(storeA.getItems().length, 0, 'no data resurrected into the disposed store');
    assert.equal(listenerCalls, 0, 'no UI callback from the disposed store');
  });

  test('by-id resolution in flight during the replacement is discarded too (no late re-render)', async () => {
    const providerA = createMockApiProvider({ items: [REAL_A], latencyMs: 100 });
    configureDataSource({ dataset: 'real', providers: { real: providerA } });
    const { store: storeA } = await import('../src/data-access/store-instance.js');
    let listenerCalls = 0;
    storeA.setOnItemsChanged(() => { listenerCalls += 1; });

    const pending = storeA.resolveCalendarItemById('real-a1'); // provider fallback path
    await new Promise((resolve) => setTimeout(resolve, 5));

    const providerB = createMockApiProvider({ items: [REAL_B], latencyMs: 2 });
    configureDataSource({ dataset: 'real', providers: { real: providerB } });

    const resolved = await pending; // the late provider A answer arrives
    assert.equal(resolved, null, 'the late by-id resolution is discarded (null, not a view item)');
    assert.equal(storeA.getItemById('real-a1'), null, 'nothing was ingested');
    assert.equal(listenerCalls, 0, 'no UI callback from the disposed store');
  });

  /** Scenario B — the new store works exclusively with provider B. */
  test('after the replacement only provider B is consulted and its data lands', async () => {
    const providerA = createMockApiProvider({ items: [REAL_A], latencyMs: 2 });
    configureDataSource({ dataset: 'real', providers: { real: providerA } });
    await import('../src/data-access/store-instance.js'); // demo→real rebuild happens here
    const callsA0 = providerA.calls.loadCalendarRange;

    const providerB = createMockApiProvider({ items: [REAL_B], latencyMs: 2 });
    configureDataSource({ dataset: 'real', providers: { real: providerB } });
    const { store: storeB } = await import('../src/data-access/store-instance.js');

    await storeB.bootstrap(WIDE);
    assert.equal(providerA.calls.loadCalendarRange, callsA0, 'provider A is never consulted again');
    assert.ok(providerB.calls.loadCalendarRange >= 1, 'provider B served the bootstrap');
    assert.ok(storeB.getItemById('real-b1'), 'provider B data is in the new store');
    assert.equal(storeB.getItemById('real-a1'), null, 'provider A data never leaks in');
    assert.equal(storeB.isRangeLoaded(WIDE), true, 'the new store tracks its own coverage');
  });

  /** Scenario C — identical reconfiguration stays a no-op. */
  test('reconfiguring the same dataset with the same provider does NOT dispose the store', async () => {
    const provider = createMockApiProvider({ items: [REAL_A], latencyMs: 2 });
    configureDataSource({ dataset: 'real', providers: { real: provider } });
    const { store: first } = await import('../src/data-access/store-instance.js');
    await first.bootstrap(WIDE);
    assert.ok(first.getItemById('real-a1'));

    configureDataSource({ dataset: 'real', providers: { real: provider } });
    const { store: second } = await import('../src/data-access/store-instance.js');
    assert.equal(second, first, 'same instance — no rebuild');
    assert.equal(first.isDisposed(), false, 'the store lifecycle continues');
    assert.ok(second.getItemById('real-a1'), 'the loaded data survives');
  });

  /** Scenario D — dispose() lifecycle end (private store, no module state). */
  test('dispose() is idempotent and late answers/disposal never notify', async () => {
    const provider = createMockApiProvider({ items: [REAL_A], latencyMs: 60 });
    const store = createCalendarDataStore({ provider });
    let listenerCalls = 0;
    store.setOnItemsChanged(() => { listenerCalls += 1; });

    const inFlight = store.ensureRange(WIDE);
    await new Promise((resolve) => setTimeout(resolve, 5));
    store.dispose();
    store.dispose(); // repeated call — safe no-op
    store.dispose(); // third call for good measure
    assert.equal(store.isDisposed(), true);

    const late = await inFlight;
    assert.ok(late.aborted === true || late.superseded === true, 'the in-flight request settled as discarded');
    assert.equal(listenerCalls, 0, 'no UI notification from the disposed store');

    // Post-disposal requests settle as disposed, never hitting the provider.
    const callsBefore = provider.calls.loadCalendarRange;
    const post = await store.ensureRange(WIDE);
    assert.equal(post.disposed, true, 'a disposed store refuses new loads');
    assert.equal(provider.calls.loadCalendarRange, callsBefore, 'no provider call after disposal');
    assert.equal(await store.resolveCalendarItemById('real-a1'), null, 'by-id resolution is refused too');
    assert.equal(store.isRangeLoaded(WIDE), false, 'a disposed store reports no coverage');
  });

  test('a disposed store never ingests a late by-id answer (epoch guard)', async () => {
    const provider = createMockApiProvider({ items: [REAL_A], latencyMs: 80 });
    const store = createCalendarDataStore({ provider });
    let listenerCalls = 0;
    store.setOnItemsChanged(() => { listenerCalls += 1; });

    const pending = store.resolveCalendarItemById('real-a1');
    await new Promise((resolve) => setTimeout(resolve, 5));
    store.dispose();
    const resolved = await pending;
    assert.equal(resolved, null, 'the late answer resolves as discarded');
    assert.equal(store.getItemById('real-a1'), null, 'nothing ingested');
    assert.equal(listenerCalls, 0, 'no UI notification');
  });

  test('clear() keeps its reset-and-continue semantics (NOT disposed)', async () => {
    const provider = createMockApiProvider({ items: [REAL_A], latencyMs: 2 });
    const store = createCalendarDataStore({ provider });
    await store.bootstrap(WIDE);

    store.clear();
    assert.equal(store.isDisposed(), false, 'clear() does NOT end the lifecycle');
    const reloaded = await store.ensureRange(WIDE);
    assert.equal(reloaded.status, 'loaded', 'the store keeps working after clear()');
    assert.ok(store.getItemById('real-a1'));
  });

  test('a store disposed directly (not via replacement) never notifies its listener afterwards', async () => {
    const provider = createMockApiProvider({ items: [REAL_A], latencyMs: 40 });
    const store = createCalendarDataStore({ provider });
    let listenerCalls = 0;
    store.setOnItemsChanged(() => { listenerCalls += 1; });

    const inFlight = store.ensureRange(WIDE);
    await new Promise((resolve) => setTimeout(resolve, 5));
    store.dispose();
    await inFlight;
    assert.equal(listenerCalls, 0, 'no notification ever');
  });
});
