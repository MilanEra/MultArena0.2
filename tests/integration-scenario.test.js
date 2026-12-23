// MANDATORY INTEGRATION SCENARIO (Phase 1.1 §11): provider lifecycle,
// canonical model, store upsert, projection and the user deep-link flow
// working as one coherent mechanism on a mock real provider.
import test from 'node:test';
import assert from 'node:assert/strict';
import { configureDataSource, getDataset, getActiveProvider } from '../src/data-access/data-source.js';
import { createMockApiProvider } from '../src/data-access/mock-api-provider.js';
import { eventsOnKey } from '../src/features/selectors.js';

// The provider serves a mutable list: the "backend" updates the match.
function realProvider(items, { latencyMs = 2 } = {}) {
  const base = createMockApiProvider({ items, latencyMs });
  return {
    fail: false,
    serving: items,
    ...base,
    async loadCalendarRange(query, options) {
      base.calls.loadCalendarRange += 1;
      if (this.fail) throw new Error('provider down');
      return createMockApiProvider({ items: this.serving, latencyMs })
        .loadCalendarRange(query, options);
    },
    get items() { return this.serving; },
    set items(next) { this.serving = next; }
  };
}

const JUNE = { dateRange: { from: '2027-06-01', to: '2027-06-30' }, displayTimeZone: 'UTC' };

const matchV1 = {
  id: 'match-1',
  entityType: 'match',
  sport: 'football',
  temporalSpec: { type: 'instant', startAt: '2027-06-15T18:00:00.000Z', endAt: '2027-06-15T20:00:00.000Z', timeZoneId: 'UTC' },
  timeConfirmationStatus: 'confirmed',
  eventStatus: 'scheduled',
  verificationStatus: 'verified',
  dataset: 'real',
  sourceIds: ['real-source'],
  editionId: null,
  participantRefs: [],
  externalIds: [{ provider: 'mock-api', externalId: 'match-1', entityId: 'match-1' }],
  title: 'Real Match v1',
  venue: 'Real Ground', location: 'Real City', tz: 'UTC',
  updatedAt: '2027-01-01T00:00:00.000Z'
};

const matchV2 = {
  ...matchV1,
  temporalSpec: { type: 'instant', startAt: '2027-06-16T20:00:00.000Z', endAt: '2027-06-16T22:00:00.000Z', timeZoneId: 'UTC' },
  title: 'Real Match v2 (moved)',
  updatedAt: '2027-01-02T00:00:00.000Z'
};

test('integration: configure real provider → load → update → move day → deep link', async () => {
  // 1. Configure the mock REAL provider and rebuild the store through the
  //    dataset lifecycle.
  const provider = realProvider([matchV1]);
  configureDataSource({ dataset: 'real', providers: { real: provider } });
  assert.equal(getDataset(), 'real');
  assert.equal(getActiveProvider(), provider);
  const { store } = await import('../src/data-access/store-instance.js');

  // 2–3. Load the canonical Match with its exact interval into the store.
  await store.bootstrap(JUNE);
  const first = store.getItemById('match-1');
  assert.equal(first.entityType, 'match');
  assert.equal(first.kind, 'timed');
  assert.equal(first.start, '2027-06-15T18:00:00.000Z');
  assert.ok(eventsOnKey('2027-06-15', store.getItems())
    .some((item) => item.id === 'match-1'), 'June 15 shows the match');

  // 4–5. The provider now serves an UPDATED version (moved to June 16) —
  //      the forced refresh upserts it under the same id.
  provider.items = [matchV2];
  const refreshed = await store.refresh(JUNE);
  assert.equal(refreshed.status, 'loaded');
  assert.equal(refreshed.updated, 1, 'the update replaced the old version');
  assert.equal(store.getItems().length, 1, 'still exactly one record');

  // 6. The old day no longer shows the stale time version.
  const items = store.getItems();
  assert.ok(!eventsOnKey('2027-06-15', items).some((item) => item.id === 'match-1'),
    'June 15 no longer shows the moved match');

  // 7. The new day shows the updated event with its actual interval.
  const on16 = eventsOnKey('2027-06-16', items).find((item) => item.id === 'match-1');
  assert.ok(on16, 'June 16 shows the updated event');
  assert.equal(on16.start, '2027-06-16T20:00:00.000Z');
  assert.equal(on16.end, '2027-06-16T22:00:00.000Z');

  // 8–9. Open the event by ID through the deep-link resolution path: the id
  //      is unchanged, the projection is current, and no duplicate exists.
  const resolved = await store.resolveCalendarItemById('match-1');
  assert.equal(resolved.id, 'match-1');
  assert.equal(resolved.title, 'Real Match v2 (moved)');
  assert.equal(resolved.start, '2027-06-16T20:00:00.000Z');
  assert.equal(store.getItems().length, 1, 'no duplicate after the by-id resolution');
  assert.equal(new Set(store.getItems().map((item) => item.id)).size, 1);

  // The dataset/provider/store stay consistent through the whole scenario.
  assert.equal(getDataset(), 'real');
  assert.equal(getActiveProvider(), provider);

  // Restore the default dataset for any subsequent test in this process.
  configureDataSource({ dataset: 'demo' });
});
