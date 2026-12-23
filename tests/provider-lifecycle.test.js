// Provider lifecycle tests (Phase 1.1 §P1): the selected dataset, the
// active provider and the store's actual data must ALWAYS agree.
//
// This file reconfigures the process-global data source on purpose — it
// runs in its own test process, so no other suite observes these states.
import test from 'node:test';
import assert from 'node:assert/strict';
import { configureDataSource, getActiveProvider, getDataset } from '../src/data-access/data-source.js';
import { createMockApiProvider } from '../src/data-access/mock-api-provider.js';

/** A canonical event that exists ONLY in the mock "real" dataset. */
const REAL_MATCH = {
  id: 'real-x1',
  entityType: 'match',
  sport: 'football',
  temporalSpec: { type: 'instant', startAt: '2027-06-15T18:00:00.000Z', endAt: '2027-06-15T20:00:00.000Z', timeZoneId: 'Europe/London' },
  timeConfirmationStatus: 'confirmed',
  eventStatus: 'scheduled',
  verificationStatus: 'verified',
  dataset: 'real',
  sourceIds: ['real-source'],
  editionId: null,
  participantRefs: [],
  externalIds: [{ provider: 'mock-api', externalId: 'real-x1', entityId: 'real-x1' }],
  title: 'Real Fixture Match',
  venue: 'Test Ground',
  location: 'London, United Kingdom',
  tz: 'Europe/London'
};

const WIDE = { dateRange: { from: '2026-01-01', to: '2028-12-31' }, displayTimeZone: 'UTC' };

test('demo scenario: the default dataset binds the LocalDemoProvider and its 44 events', async () => {
  assert.equal(getDataset(), 'demo');
  const provider = getActiveProvider();
  assert.equal(provider.dataset, 'demo');
  const { store } = await import('../src/data-access/store-instance.js');
  await store.bootstrap(WIDE);
  assert.equal(store.getItems().length, 44, 'the demo bootstrap loads the demo events');
  assert.ok(store.getItemById('d01'), 'a demo deep-link id resolves');
});

test('real scenario acceptance: a configured mock provider serves real data, not demo', async () => {
  const mock = createMockApiProvider({ items: [REAL_MATCH], latencyMs: 2 });
  configureDataSource({ dataset: 'real', providers: { real: mock } });
  assert.equal(getDataset(), 'real');
  assert.equal(getActiveProvider(), mock, 'the active provider IS the configured one');

  const { store } = await import('../src/data-access/store-instance.js');
  await store.bootstrap(WIDE);
  const items = store.getItems();
  assert.equal(items.length, 1, 'exactly the mock provider\'s data');
  assert.equal(store.getItemById('real-x1')?.entityType, 'match');
  assert.ok(store.getItemById('real-x1').kind === 'timed', 'resolved through the projection');
  assert.equal(store.getItemById('d01'), null, 'demo fixtures never leak into the real dataset');
});

test('switching back to demo rebuilds the store without previous-dataset data', async () => {
  configureDataSource({ dataset: 'demo' });
  assert.equal(getDataset(), 'demo');
  const { store } = await import('../src/data-access/store-instance.js');
  await store.bootstrap(WIDE);
  assert.equal(store.getItems().length, 44);
  assert.equal(store.getItemById('real-x1'), null, 'previous dataset data is not carried over');
  assert.equal(getDataset(), 'demo');
});

test('the active provider follows the configuration — no premature fixation', () => {
  const demoProviderBefore = getActiveProvider(); // resolved for demo use
  const mock = createMockApiProvider({ items: [] });
  configureDataSource({ dataset: 'real', providers: { real: mock } });
  assert.equal(getActiveProvider(), mock, 'after switching, a NEW resolution returns the real provider');
  assert.notEqual(getActiveProvider(), demoProviderBefore);
  configureDataSource({ dataset: 'demo' });
  assert.equal(getActiveProvider(), demoProviderBefore, 'the memoized demo instance is reused');
});

test('a dataset switch discards old in-flight state, coverage and data', async () => {
  const { store: previousStore } = await import('../src/data-access/store-instance.js');
  const slowDemo = previousStore.ensureRange({ dateRange: { from: '2019-01-01', to: '2019-12-31' }, displayTimeZone: 'UTC' });
  configureDataSource({ dataset: 'real', providers: { real: createMockApiProvider({ items: [REAL_MATCH], latencyMs: 300 }) } });
  const { store: rebuilt } = await import('../src/data-access/store-instance.js');
  assert.notEqual(rebuilt, previousStore, 'the store is rebuilt, not reused');
  assert.equal(rebuilt.getItems().length, 0, 'fresh store — no items from the previous dataset');
  assert.equal(rebuilt.isBootstrapped(), false);
  await slowDemo; // the old request settles into the DISCARDED store
  assert.equal(rebuilt.getItems().length, 0, 'the late response of the old store cannot leak in');
  configureDataSource({ dataset: 'demo' });
});

test('dataset, provider and loaded data agree at every step (no split-brain)', async () => {
  const mock = createMockApiProvider({ items: [REAL_MATCH], latencyMs: 2 });
  configureDataSource({ dataset: 'real', providers: { real: mock } });
  const { store } = await import('../src/data-access/store-instance.js');
  await store.bootstrap(WIDE);
  assert.equal(getDataset(), 'real');
  assert.equal(getActiveProvider(), mock);
  assert.ok(store.getItemById('real-x1'));
  assert.equal(store.getItemById('d50'), null);
  configureDataSource({ dataset: 'demo' });
  const { store: demoStore } = await import('../src/data-access/store-instance.js');
  assert.equal(getActiveProvider().dataset, 'demo');
  assert.equal(demoStore.getItemById('real-x1'), null, 'the rebuilt store dropped the real item');
  await demoStore.bootstrap(WIDE);
  assert.equal(demoStore.getItemById('d50')?.entityType, 'match');
});
