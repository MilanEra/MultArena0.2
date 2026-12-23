// Epoch separation: range request sequence vs store lifecycle generation
// (Phase 1.1.1.3 §P1).
//
// The confirmed defect: resolveCalendarItemById() shared requestSeq with
// range loads, so a PLAIN ensureRange() null out a pending by-ID open
// (search/deep link) although nothing was replaced or cancelled. The fix
// splits the two epochs: range competition (requestSeq) vs lifecycle
// generation (lifecycleEpoch — bumped by clear() and dispose()).
//
// Also preserved (already-covered 1.1.1.2 guarantees re-verified here):
//   • by-ID resolution does NOT land after clear() (lifecycle bump);
//   • by-ID resolution does NOT land after dispose();
//   • a late old-provider answer after a source replacement never enters
//     the new store (a rebuilt store is a different instance; the old
//     closure's epoch/instance no longer matches).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCalendarDataStore } from '../src/data-access/calendar-data-store.js';
import { createMockApiProvider } from '../src/data-access/mock-api-provider.js';

const mkItem = (id, day = 15) => ({
  id, entityType: 'match', sport: 'football',
  temporalSpec: { type: 'instant', startAt: `2027-06-${day}T18:00:00.000Z`, endAt: `2027-06-${day}T20:00:00.000Z`, timeZoneId: 'UTC' },
  timeConfirmationStatus: 'confirmed', eventStatus: 'scheduled', verificationStatus: 'verified',
  dataset: 'test', sourceIds: [], participantRefs: [], externalIds: [],
  title: `Event ${id}`, venue: 'V', location: 'L', tz: 'UTC', translations: {}
});

test('MAIN: a plain ensureRange() no longer invalidates a pending by-ID resolution', async () => {
  const provider = createMockApiProvider({
    items: [mkItem('hidden-1', 20), mkItem('range-1', 10)], latencyMs: 60
  });
  const store = createCalendarDataStore({ provider });
  const notifications = [];
  store.setOnItemsChanged(() => notifications.push(Date.now()));

  // 1–2. A by-ID resolution for an item NOT in the store starts first.
  const pendingResolve = store.resolveCalendarItemById('hidden-1');
  await new Promise((resolve) => setTimeout(resolve, 5)); // in flight

  // 3. A normal calendar load for a different range runs CONCURRENTLY.
  const pendingRange = store.ensureRange({ dateRange: { from: '2027-06-01', to: '2027-06-30' }, displayTimeZone: 'UTC' });

  // 4. Both promises settle.
  const [resolved, range] = await Promise.all([pendingResolve, pendingRange]);

  // 5. The by-ID result is NOT lost to the range request sequence.
  assert.ok(resolved, 'the by-ID resolution returns the found event (not null)');
  assert.equal(resolved.id, 'hidden-1');
  assert.ok(store.getItemById('hidden-1'), 'the event landed in the store');
  assert.ok(range.complete !== undefined || range.status !== undefined, 'the range load completed');
  assert.ok(range.added >= 2 || store.getItems().length >= 2, 'range data landed too');
  assert.ok(notifications.length >= 1, 'listeners were notified about the data changes');
});

test('converse: a by-ID resolution does not disturb an in-flight range load', async () => {
  const provider = createMockApiProvider({ items: [mkItem('a-1'), mkItem('b-1')], latencyMs: 40 });
  const store = createCalendarDataStore({ provider });

  const pendingRange = store.ensureRange({ dateRange: { from: '2027-06-01', to: '2027-06-30' }, displayTimeZone: 'UTC' });
  const pendingResolve = store.resolveCalendarItemById('b-1');
  const [range, resolved] = await Promise.all([pendingRange, pendingResolve]);

  assert.equal(range.status, 'loaded', 'the range load settled normally');
  assert.equal(range.superseded, undefined, 'the range result was not discarded');
  assert.equal(resolved.id, 'b-1', 'the resolution returned its event');
});

test('legacy guard: by-ID resolution does NOT land after clear()', async () => {
  const provider = createMockApiProvider({ items: [mkItem('late-1')], latencyMs: 60 });
  const store = createCalendarDataStore({ provider });
  const pending = store.resolveCalendarItemById('late-1');
  await new Promise((resolve) => setTimeout(resolve, 5));
  store.clear();
  const resolved = await pending;
  assert.equal(resolved, null, 'cleared store discards the late by-ID answer');
  assert.equal(store.getItemById('late-1'), null, 'nothing ingested');
});

test('legacy guard: by-ID resolution does NOT land after dispose()', async () => {
  const provider = createMockApiProvider({ items: [mkItem('late-1')], latencyMs: 60 });
  const store = createCalendarDataStore({ provider });
  const pending = store.resolveCalendarItemById('late-1');
  await new Promise((resolve) => setTimeout(resolve, 5));
  store.dispose();
  const resolved = await pending;
  assert.equal(resolved, null, 'disposed store discards the late by-ID answer');
  assert.equal(store.getItemById('late-1'), null, 'nothing ingested');
});

test('legacy guard: a late old-provider answer never enters the NEW store after replacement', async () => {
  const { configureDataSource } = await import('../src/data-access/data-source.js');
  const providerA = createMockApiProvider({ items: [mkItem('old-1', 18)], latencyMs: 100 });
  configureDataSource({ dataset: 'real', providers: { real: providerA } });
  const { store: storeA } = await import('../src/data-access/store-instance.js');

  const pending = storeA.resolveCalendarItemById('old-1');
  await new Promise((resolve) => setTimeout(resolve, 5));

  const providerB = createMockApiProvider({ items: [mkItem('new-1', 16)], latencyMs: 2 });
  configureDataSource({ dataset: 'real', providers: { real: providerB } });
  const { store: storeB } = await import('../src/data-access/store-instance.js');

  const resolved = await pending; // the late provider A answer arrives
  assert.equal(resolved, null, 'the old store discarded it');
  assert.equal(storeB.getItemById('old-1'), null, 'the NEW store never received old data');
  // And the new store serves its own data normally:
  await storeB.bootstrap({ dateRange: { from: '2026-01-01', to: '2028-12-31' }, displayTimeZone: 'UTC' });
  assert.ok(storeB.getItemById('new-1'), 'the new store works with provider B data');
});
