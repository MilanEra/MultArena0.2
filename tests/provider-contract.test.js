// Provider Contract tests (§P1, §16.1): the LocalDemoProvider satisfies
// the contract, serves normalized data with correct range boundaries, and
// an async mock provider proves the contract works for a future API.
import test from 'node:test';
import assert from 'node:assert/strict';
import { assertProviderContract, isAbortError, PROVIDER_METHODS } from '../src/data-access/provider-contract.js';
import { createLocalDemoProvider } from '../src/data-access/local-demo-provider.js';
import { createMockApiProvider } from '../src/data-access/mock-api-provider.js';
import { buildDemoItems } from '../src/data-access/demo-adapter.js';

const provider = createLocalDemoProvider();
const ITEMS = buildDemoItems();
const query = (from, to, extra = {}) => ({ dateRange: { from, to }, displayTimeZone: 'Europe/Paris', ...extra });

test('the demo provider and the mock provider implement the full contract', async () => {
  assertProviderContract(provider, 'local-demo');
  assertProviderContract(createMockApiProvider({ items: ITEMS }), 'mock-api');
  assert.equal(PROVIDER_METHODS.length, 7);
  // Every method returns a Promise.
  for (const method of PROVIDER_METHODS) {
    const result = method === 'loadCalendarRange' ? provider.loadCalendarRange(query('2027-06-01', '2027-06-30'))
      : method === 'getCalendarItemById' ? provider.getCalendarItemById('d01')
        : method === 'getCompetitionById' ? provider.getCompetitionById('comp-d01')
          : method === 'getEditionById' ? provider.getEditionById('ed-d01')
            : method === 'getEditionsByCompetitionId' ? provider.getEditionsByCompetitionId('comp-d01')
              : method === 'getParticipants' ? provider.getParticipants()
                : provider.search('cup');
    assert.ok(result instanceof Promise, `${method} returns a Promise`);
    await result; // and settles without throwing
  }
});

test('assertProviderContract lists what a broken provider is missing', () => {
  assert.throws(() => assertProviderContract({}, 'broken'),
    /missing provider contract methods: loadCalendarRange, getCalendarItemById/);
});

test('a wide range loads all 44 normalized items', async () => {
  const items = await provider.loadCalendarRange(query('2026-01-01', '2028-12-31'));
  assert.equal(items.length, 44);
  assert.ok(items.every((item) => item.entityType && item.temporalSpec));
});

test('range boundaries follow the occupied-days semantics', async () => {
  // d46 ends exactly at Paris local midnight into June 15 — it occupies
  // June 14 only and must not be selected by a June-15-only range.
  const on14 = await provider.loadCalendarRange(query('2027-06-14', '2027-06-14'));
  assert.ok(on14.some((item) => item.id === 'd46'));
  const juneOnly = await provider.loadCalendarRange(query('2027-06-15', '2027-06-30'));
  assert.ok(!juneOnly.some((item) => item.id === 'd46'));
  // d06 spans June 11–27 inclusive: edge days are both selected.
  const start = await provider.loadCalendarRange(query('2027-06-11', '2027-06-11'));
  const end = await provider.loadCalendarRange(query('2027-06-27', '2027-06-27'));
  assert.ok(start.some((item) => item.id === 'd06'));
  assert.ok(end.some((item) => item.id === 'd06'));
  const outside = await provider.loadCalendarRange(query('2027-07-01', '2027-07-05'));
  assert.ok(!outside.some((item) => item.id === 'd06'));
});

test('instant ranges use half-open interval overlap', async () => {
  const all = { dateRange: { from: '2027-01-01', to: '2027-12-31' } };
  // d46 runs 18:00Z–22:00Z on June 14: the June-15 UTC day [00:00Z,24:00Z)
  // does not overlap it.
  const june15Utc = await provider.loadCalendarRange({
    ...all,
    instantRange: { startAt: '2027-06-15T00:00:00.000Z', endAt: '2027-06-16T00:00:00.000Z' }
  });
  assert.ok(!june15Utc.some((item) => item.id === 'd46'));
  const june14Utc = await provider.loadCalendarRange({
    ...all,
    instantRange: { startAt: '2027-06-14T00:00:00.000Z', endAt: '2027-06-15T00:00:00.000Z' }
  });
  assert.ok(june14Utc.some((item) => item.id === 'd46'), 'touching the end instant does not overlap (half-open)');
});

test('sport filters restrict the range result', async () => {
  const football = await provider.loadCalendarRange(query('2026-01-01', '2028-12-31', {
    filters: { sportIds: ['football'] }
  }));
  assert.ok(football.length > 0);
  assert.ok(football.every((item) => item.sport === 'football'));
});

test('an empty range is a valid successful result, not an error', async () => {
  const items = await provider.loadCalendarRange(query('2019-01-01', '2019-12-31'));
  assert.deepEqual(items, []);
});

test('getCalendarItemById resolves deep-link ids and returns null for unknown', async () => {
  const d50 = await provider.getCalendarItemById('d50');
  assert.equal(d50.id, 'd50');
  assert.equal(d50.entityType, 'match');
  assert.equal(await provider.getCalendarItemById('nope'), null);
});

test('search matches titles, venues and locations; short queries do not run', async () => {
  const midnight = await provider.search('midnight');
  assert.deepEqual(midnight.map((item) => item.id).sort(), ['d46', 'd47']);
  assert.equal((await provider.search('Arena')).length > 0, true);
  assert.deepEqual(await provider.search('a'), []);
  assert.deepEqual(await provider.search('zzz-nothing'), []);
});

test('a pre-aborted signal rejects with AbortError without loading', async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    () => provider.loadCalendarRange(query('2027-06-01', '2027-06-30'), { signal: controller.signal }),
    (error) => isAbortError(error)
  );
  await assert.rejects(
    () => provider.getCalendarItemById('d01', { signal: controller.signal }),
    (error) => isAbortError(error)
  );
});

test('the mock provider honors abort mid-flight and counts its calls', async () => {
  const mock = createMockApiProvider({ items: ITEMS, latencyMs: 500 });
  const controller = new AbortController();
  const pending = mock.loadCalendarRange(query('2027-06-01', '2027-06-30'), { signal: controller.signal });
  controller.abort();
  await assert.rejects(() => pending, (error) => isAbortError(error));
  assert.equal(mock.calls.aborted, 1);
  assert.equal(mock.calls.loadCalendarRange, 1);
});

test('the mock provider surfaces injected failures as errors', async () => {
  const mock = createMockApiProvider({
    items: ITEMS,
    latencyMs: 5,
    failOn: (method) => method === 'loadCalendarRange' ? new Error('API unavailable') : null
  });
  await assert.rejects(() => mock.loadCalendarRange(query('2027-06-01', '2027-06-30')),
    /API unavailable/);
  // Other methods still work — a failing range load is not global.
  const item = await mock.getCalendarItemById('d01');
  assert.equal(item.id, 'd01');
});

test('requesting the real dataset without a provider is a hard error', async () => {
  const { configureDataSource, getDataset } = await import('../src/data-access/data-source.js');
  assert.throws(() => configureDataSource({ dataset: 'real' }),
    /Real data provider is not configured/);
  assert.equal(getDataset(), 'demo');
});
