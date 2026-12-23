// Async event resolution by ID (Phase 1.1 §P5): the unified store mechanism
// plus the event-opener state machine with its stale-resolution guard.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCalendarDataStore } from '../src/data-access/calendar-data-store.js';
import { createMockApiProvider } from '../src/data-access/mock-api-provider.js';
import { createEventOpener } from '../src/features/event-opener.js';

const AUGUST_MATCH = {
  id: 'aug-1',
  entityType: 'match',
  sport: 'football',
  temporalSpec: { type: 'instant', startAt: '2027-08-14T18:00:00.000Z', endAt: '2027-08-14T20:00:00.000Z', timeZoneId: 'UTC' },
  timeConfirmationStatus: 'confirmed',
  eventStatus: 'scheduled',
  verificationStatus: 'verified',
  dataset: 'test',
  title: 'August Match',
  venue: 'V', location: 'L', tz: 'UTC'
};
const JUNE_SERIES = {
  id: 'june-1',
  entityType: 'competition_edition',
  sport: 'hockey',
  temporalSpec: { type: 'date_range', startDate: '2027-06-01', endDate: '2027-06-20' },
  timeConfirmationStatus: 'confirmed',
  eventStatus: 'scheduled',
  verificationStatus: 'verified',
  dataset: 'test',
  title: 'June Series', venue: 'V', location: 'L', tz: 'UTC'
};

const JUNE_QUERY = { dateRange: { from: '2027-06-01', to: '2027-06-30' }, displayTimeZone: 'UTC' };
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A spy-driven event opener for state-machine assertions. `resolveWith`:
 * undefined → a per-id canonical item; null → Not Found; Error → failure.
 */
function spyOpener({ latency = 0, resolveWith } = {}) {
  const calls = [];
  const resolve = (id) => {
    if (resolveWith === null) return null;
    if (resolveWith instanceof Error) throw resolveWith;
    if (typeof resolveWith === 'function') return resolveWith(id);
    return { ...AUGUST_MATCH, id };
  };
  const opener = createEventOpener({
    findItem: (id) => { calls.push(['find', id]); return null; },
    resolveItem: async (id) => {
      calls.push(['resolve', id]);
      await wait(latency);
      return resolve(id);
    },
    renderItem: (item) => calls.push(['render', item?.id]),
    show: () => calls.push(['show']),
    renderNotFound: (id) => calls.push(['notFound', id]),
    renderLoadError: () => calls.push(['loadError']),
    logger: { error: () => {}, warn: () => {} }
  });
  return { opener, calls };
}

test('Test A — cold-load deep link: an unloaded id resolves through the provider', async () => {
  const provider = createMockApiProvider({ items: [AUGUST_MATCH], latencyMs: 2 });
  const store = createCalendarDataStore({ provider });
  assert.equal(store.getItemById('aug-1'), null, 'store starts without the id');
  const item = await store.resolveCalendarItemById('aug-1');
  assert.equal(item.id, 'aug-1');
  assert.equal(item.kind, 'timed', 'the canonical record was projected for the UI');
  assert.ok(store.getItemById('aug-1'), 'the resolved record is stored for later use');
  assert.equal(store.isRangeLoaded(JUNE_QUERY), false, 'resolution makes no coverage claim');

  // Through the opener state machine, the panel renders after resolution.
  const { opener, calls } = spyOpener({ latency: 2 });
  await opener.open('aug-1');
  assert.deepEqual(calls.map((entry) => entry[0]), ['find', 'resolve', 'render', 'show']);
});

test('Test B — a search result outside the loaded range opens its card', async () => {
  // The provider holds June AND August data; the store loads June only —
  // the August event resolves through the provider (the search scenario).
  const provider = createMockApiProvider({ items: [AUGUST_MATCH, JUNE_SERIES], latencyMs: 2 });
  const store = createCalendarDataStore({ provider });
  await store.ensureRange(JUNE_QUERY); // June only — the store holds June data
  assert.ok(store.getItemById('june-1'), 'the June series is loaded locally');
  assert.equal(store.getItemById('aug-1'), null, 'the August event is NOT in the local store yet');
  const item = await store.resolveCalendarItemById('aug-1'); // August event
  assert.equal(item.id, 'aug-1', 'the provider filled the gap');
  assert.ok(store.getItemById('aug-1'));
});

test('Test C — an already loaded event never hits the provider again', async () => {
  const provider = createMockApiProvider({ items: [AUGUST_MATCH, JUNE_SERIES], latencyMs: 2 });
  const store = createCalendarDataStore({ provider });
  await store.bootstrap({ dateRange: { from: '2026-01-01', to: '2028-12-31' }, displayTimeZone: 'UTC' });
  const before = provider.calls.getCalendarItemById;
  const item = await store.resolveCalendarItemById('aug-1');
  assert.equal(item.id, 'aug-1');
  assert.equal(provider.calls.getCalendarItemById, before, 'resolved from the store, no provider call');

  const openerSpy = spyOpener();
  // The opener consults the store first (findItem) — a hit renders directly.
  const direct = createEventOpener({
    findItem: () => AUGUST_MATCH,
    resolveItem: async () => { throw new Error('must not be called'); },
    renderItem: (entry) => openerSpy.calls.push(['render', entry.id]),
    show: () => openerSpy.calls.push(['show']),
    renderNotFound: () => {},
    renderLoadError: () => {}
  });
  await direct.open('aug-1');
  assert.deepEqual(openerSpy.calls.map((entry) => entry[0]), ['render', 'show']);
});

test('Test D — Not Found: the provider has no such entity', async () => {
  const provider = createMockApiProvider({ items: [], latencyMs: 2 });
  const store = createCalendarDataStore({ provider });
  assert.equal(await store.resolveCalendarItemById('nope-1'), null);

  const { opener, calls } = spyOpener({ resolveWith: null });
  await opener.open('nope-1');
  assert.deepEqual(calls.map((entry) => entry[0]), ['find', 'resolve', 'notFound', 'show']);
});

test('Test E — Provider Error is an error, never a Not Found', async () => {
  const provider = {
    ...createMockApiProvider({ items: [], latencyMs: 2 }),
    async getCalendarItemById() { throw new Error('API unavailable'); }
  };
  const store = createCalendarDataStore({ provider });
  await assert.rejects(() => store.resolveCalendarItemById('err-1'), /API unavailable/);

  const { opener, calls } = spyOpener({ resolveWith: new Error('API unavailable') });
  await opener.open('err-1');
  assert.deepEqual(calls.map((entry) => entry[0]), ['find', 'resolve', 'loadError', 'show'],
    'the load-error state is shown, not the not-found state');
});

test('Test F — a stale resolution never overwrites the newer user choice', async () => {
  const { opener, calls } = spyOpener({ latency: 60 }); // slow first resolution
  const first = opener.open('slow-1');
  await wait(5);
  const second = opener.open('fast-1'); // the user moved on
  await Promise.all([first, second]);
  const rendered = calls.filter((entry) => entry[0] === 'render');
  assert.equal(rendered.length, 1, 'only ONE panel render happened');
  assert.equal(rendered[0][1], 'fast-1', 'the stale slow-1 result was discarded');

  // cancelPending invalidates in-flight work without side effects.
  const { opener: cancelOpener, calls: cancelCalls } = spyOpener({ latency: 40 });
  const pending = cancelOpener.open('doomed-1');
  cancelOpener.cancelPending();
  await pending;
  assert.ok(!cancelCalls.some((entry) => entry[0] === 'render' || entry[0] === 'notFound' || entry[0] === 'loadError'),
    'a cancelled resolution renders nothing');
});

test('a rejected record fails resolution loudly instead of rendering garbage', async () => {
  const broken = { ...AUGUST_MATCH, entityType: 'tournament' };
  const store = createCalendarDataStore({ provider: createMockApiProvider({ items: [broken], latencyMs: 2 }) });
  await assert.rejects(() => store.resolveCalendarItemById('aug-1'), /rejected by validation/);
  assert.ok(store.getRejectedRecords().some((entry) => entry.id === 'aug-1'));
});
