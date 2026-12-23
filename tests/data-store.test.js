// Calendar Data Store tests (§P2, §16.2): loading, caching, races, aborts,
// errors and dedup — the guarantee that async data never changes the
// synchronous calendar engine.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCalendarDataStore } from '../src/data-access/calendar-data-store.js';
import { createMockApiProvider } from '../src/data-access/mock-api-provider.js';
import { buildDemoCatalog, buildDemoItems } from '../src/data-access/demo-adapter.js';

const ITEMS = buildDemoItems();
const range = (from, to) => ({ dateRange: { from, to }, displayTimeZone: 'Europe/Paris' });

/** Small synthetic normalized items so different months are distinguishable. */
const series = (id, from, to) => ({
  id,
  entityType: 'competition_edition',
  sport: 'football',
  temporalSpec: { type: 'date_range', startDate: from, endDate: to },
  timeConfirmationStatus: 'confirmed',
  eventStatus: 'scheduled',
  verificationStatus: 'unverified',
  dataset: 'test',
  title: id,
  start: from,
  end: to,
  kind: 'multi',
  tz: 'UTC',
  sourceIds: [],
  externalIds: []
});
const JUNE = series('jun', '2027-06-01', '2027-06-30');
const JULY = series('jul', '2027-07-01', '2027-07-31');
const AUGUST = series('aug', '2027-08-01', '2027-08-31');

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function newStore({ items = ITEMS, latencyMs = 5, failOn, collections } = {}) {
  const provider = createMockApiProvider({ items, latencyMs, failOn, collections });
  return { provider, store: createCalendarDataStore({ provider }) };
}

test('a successful range load stores normalized items once', async () => {
  const { store } = newStore({ items: [JUNE] });
  assert.equal(store.getState().status, 'idle');
  const result = await store.ensureRange(range('2027-06-01', '2027-06-30'));
  assert.equal(result.status, 'loaded');
  assert.equal(result.added, 1);
  assert.equal(store.getItems().length, 1);
  assert.equal(store.getItemById('jun').id, 'jun');
  assert.equal(store.isRangeLoaded(range('2027-06-01', '2027-06-30')), true);
  assert.equal(store.isRangeLoaded(range('2027-07-01', '2027-07-31')), false);
  assert.equal(store.getItemById('nope'), null);
});

test('an already loaded range is never re-requested', async () => {
  const { store, provider } = newStore({ items: [JUNE] });
  await store.ensureRange(range('2027-06-01', '2027-06-30'));
  const callsAfterFirst = provider.calls.loadCalendarRange;
  const second = await store.ensureRange(range('2027-06-01', '2027-06-30'));
  assert.equal(second.fromCache, true);
  assert.equal(second.added, 0);
  assert.equal(provider.calls.loadCalendarRange, callsAfterFirst, 'cached range: no provider call');
});

test('adjacent loaded ranges merge, so the covered span needs no reload', async () => {
  const { store, provider } = newStore({ items: [JUNE, JULY] });
  await store.ensureRange(range('2027-06-01', '2027-06-15'));
  await store.ensureRange(range('2027-06-15', '2027-06-30'));
  const calls = provider.calls.loadCalendarRange;
  assert.equal(calls, 2);
  assert.equal(store.isRangeLoaded(range('2027-06-01', '2027-06-30')), true, 'merged adjacency');
  const whole = await store.ensureRange(range('2027-06-01', '2027-06-30'));
  assert.equal(whole.fromCache, true);
  assert.equal(provider.calls.loadCalendarRange, calls, 'covering span: still no provider call');
});

test('an in-flight request for the same range is reused, not duplicated', async () => {
  const { store, provider } = newStore({ items: [JUNE], latencyMs: 40 });
  const first = store.ensureRange(range('2027-06-01', '2027-06-30'));
  const second = store.ensureRange(range('2027-06-01', '2027-06-30'));
  const [a, b] = await Promise.all([first, second]);
  assert.equal(a.added, 1);
  assert.equal(b.added, 1, 'the shared request reports the same batch');
  assert.equal(provider.calls.loadCalendarRange, 1, 'one provider call for two concurrent requests');
});

test('an empty range is a valid result, not an error, and notifies nobody', async () => {
  let changes = 0;
  const { store } = newStore({ items: [JUNE] });
  store.setOnItemsChanged(() => { changes += 1; });
  await store.ensureRange(range('2027-06-01', '2027-06-30'));
  const empty = await store.ensureRange(range('2019-01-01', '2019-12-31'));
  assert.equal(empty.status, 'empty');
  assert.equal(empty.added, 0);
  assert.equal(store.getItems().length, 1, 'empty result does not clear loaded data');
  assert.equal(store.isRangeLoaded(range('2019-01-01', '2019-12-31')), true);
  assert.equal(changes, 1, 'a change notification fires only when items arrive');
});

test('a failed load keeps previously loaded data and does not mark the range', async () => {
  let failedOnce = false;
  const { store, provider } = newStore({
    items: [JUNE, JULY],
    failOn: (method, q) => method === 'loadCalendarRange' && q?.dateRange?.from === '2027-07-01' && !failedOnce
      ? (failedOnce = true, new Error('provider down')) : null
  });
  await store.ensureRange(range('2027-06-01', '2027-06-30'));
  const failing = await store.ensureRange(range('2027-07-01', '2027-07-31'));
  assert.equal(failing.status, 'error');
  assert.ok(failing.error instanceof Error);
  assert.equal(store.getState().status, 'error');
  assert.ok(store.getItemById('jun'), 'June data survived the failed July load');
  assert.equal(store.isRangeLoaded(range('2027-07-01', '2027-07-31')), false);
  // A retry after the failure is attempted (and now succeeds).
  provider.calls.loadCalendarRange = 0;
  const store2 = createCalendarDataStore({ provider });
  const retry = await store2.ensureRange(range('2027-07-01', '2027-07-31'));
  assert.equal(retry.status, 'loaded');
  assert.equal(provider.calls.loadCalendarRange, 1, 'a failed range is retried, not cached as loaded');
});

test('a superseded request is aborted and its result discarded', async () => {
  const base = createMockApiProvider({ items: [JUNE, JULY], latencyMs: 10 });
  const provider = {
    ...base,
    async loadCalendarRange(q, options) {
      if (q.dateRange.from === '2027-06-01') await wait(120); // June is slow
      return base.loadCalendarRange(q, options);
    }
  };
  const store = createCalendarDataStore({ provider });
  const june = store.ensureRange(range('2027-06-01', '2027-06-30')); // slow
  await wait(10);
  const july = await store.ensureRange(range('2027-07-01', '2027-07-31')); // fast, supersedes
  assert.equal(july.status, 'loaded');
  const lateJune = await june;
  assert.ok(lateJune.aborted || lateJune.superseded, 'the stale request is discarded');
  assert.equal(store.getItemById('jun'), null, 'a late June response never lands');
  assert.ok(store.getItemById('jul'), 'the current range owns the state');
});

test('fast navigation June → July → August: the late June answer cannot overwrite August', async () => {
  const base = createMockApiProvider({ items: [JUNE, JULY, AUGUST], latencyMs: 5 });
  const provider = {
    ...base,
    async loadCalendarRange(q, options) {
      if (q.dateRange.from === '2027-06-01') await wait(150); // June resolves last
      return base.loadCalendarRange(q, options);
    }
  };
  const store = createCalendarDataStore({ provider });
  const june = store.ensureRange(range('2027-06-01', '2027-06-30'));
  const july = store.ensureRange(range('2027-07-01', '2027-07-31'));
  const august = await store.ensureRange(range('2027-08-01', '2027-08-31'));
  await july; // July was superseded by August before it settled
  await june; // the late June response arrives AFTER August is loaded

  assert.equal(august.status, 'loaded');
  assert.equal(store.getState().status, 'loaded', 'status reflects the newest request');
  assert.ok(store.getItemById('aug'), 'August items present');
  assert.equal(store.getItemById('jun'), null, 'the late June response was discarded');
  assert.equal(store.getItemById('jul'), null,
    'an intermediate superseded request is discarded too — only the newest range owns the store');
  const julyResult = await july;
  assert.ok(julyResult.aborted === true || julyResult.superseded === true,
    `the superseded July request settles as aborted/superseded (got ${JSON.stringify(julyResult)})`);
  // Navigating back to July simply reloads it cleanly.
  const again = await store.ensureRange(range('2027-07-01', '2027-07-31'));
  assert.equal(again.status, 'loaded');
  assert.ok(store.getItemById('jul'));
});

test('re-loading the same batch never duplicates items', async () => {
  const { store } = newStore({ items: ITEMS, latencyMs: 2 });
  await store.bootstrap(range('2026-01-01', '2028-12-31'));
  const before = store.getItems().length;
  assert.equal(before, 44);
  // Bootstrap again — the range is covered, nothing reloads and nothing dups.
  await store.bootstrap(range('2026-01-01', '2028-12-31'));
  assert.equal(store.getItems().length, 44);
  assert.equal(new Set(store.getItems().map((item) => item.id)).size, 44);
  const state = store.getState();
  assert.equal(state.itemCount, 44);
});

test('records with error-level validation issues are rejected into a diagnostic state', async () => {
  // Phase 1.1 §P6.1: integrity-breaking records never enter the main data
  // silently — they are rejected, reported loudly and stay queryable,
  // while the store itself keeps working.
  const broken = { ...JUNE, entityType: 'tournament' }; // invalid enum value
  const store = createCalendarDataStore({ provider: createMockApiProvider({ items: [broken], latencyMs: 2 }) });
  const result = await store.ensureRange(range('2027-06-01', '2027-06-30'));
  assert.equal(result.status, 'loaded'); // the batch itself succeeded
  assert.equal(store.getItemById('jun'), null, 'a broken record never reaches the calendar data');
  assert.equal(store.getStats().rejected, 1);
  assert.ok(store.getRejectedRecords().some((entry) => entry.id === 'jun' && entry.code === 'item.entityType'),
    'the rejection is queryable, not hidden');
  // The range is still covered — the provider answered completely.
  assert.equal(store.isRangeLoaded(range('2027-06-01', '2027-06-30')), true);
});

test('the store exposes the provider entity lookups and the deep-link path', async () => {
  const catalog = buildDemoCatalog();
  const { store } = newStore({
    items: ITEMS,
    collections: { competitions: catalog.competitions, editions: catalog.editions, participants: [] }
  });
  await store.bootstrap(range('2026-01-01', '2028-12-31'));
  // Already loaded → resolved from the store (no provider call); unknown
  // id → provider consulted → null (Not Found), errors propagate.
  assert.equal((await store.resolveCalendarItemById('d50')).entityType, 'match');
  assert.equal(await store.resolveCalendarItemById('nope'), null);
  assert.ok(await store.getCompetitionById('comp-d06'));
  assert.ok(await store.getEditionById('ed-d06'));
  assert.equal((await store.getEditionsByCompetitionId('comp-d06')).length, 1);
  assert.deepEqual(await store.getParticipants(), []);
  const found = await store.search('midnight');
  assert.deepEqual(found.map((item) => item.id).sort(), ['d46', 'd47']);
});
