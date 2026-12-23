// Normalized data model tests (§P3, P4, P5, P7, P8) — entities, enums,
// the demo adapter classification, and validation (positive/negative).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ENTITY_TYPES, EVENT_STATUSES, SOURCE_TYPES, TEMPORAL_TYPES,
  TIME_CONFIRMATION_STATUSES, VERIFICATION_STATUSES, PARTICIPANT_ROLES,
  itemCalendarKeys, occupiedCalendarKeys
} from '../src/data-access/model.js';
import { DEMO_SOURCE, buildDemoCatalog, buildDemoItems, normalizeDemoEvent } from '../src/data-access/demo-adapter.js';
import { validateCalendarItem, validateCollection } from '../src/data-access/validation.js';
import { EVENTS } from '../src/data/events.js';

const ITEMS = buildDemoItems();
const byId = (id) => ITEMS.find((item) => item.id === id);

// ---------------------------------------------------------------- enums --
test('entity type, temporal type and the three status enums are separate vocabularies', () => {
  assert.deepEqual(ENTITY_TYPES, ['competition_edition', 'match', 'session', 'other', 'unknown']);
  assert.deepEqual(TEMPORAL_TYPES, ['instant', 'date', 'date_range', 'unknown']);
  assert.deepEqual(TIME_CONFIRMATION_STATUSES, ['confirmed', 'provisional', 'tbc', 'unknown']);
  assert.deepEqual(EVENT_STATUSES, ['scheduled', 'postponed', 'rescheduled', 'cancelled', 'completed', 'live', 'unknown']);
  assert.deepEqual(VERIFICATION_STATUSES, ['unverified', 'verified', 'conflicting', 'stale']);
  assert.ok(SOURCE_TYPES.includes('official') && SOURCE_TYPES.includes('manual'));
  // Participant roles are universal, not just home/away.
  for (const role of ['home', 'away', 'competitor', 'athlete', 'team', 'constructor', 'relay_member']) {
    assert.ok(PARTICIPANT_ROLES.includes(role));
  }
});

// ------------------------------------------------------ demo migration --
test('all 44 demo events become normalized CalendarItems with stable ids', () => {
  assert.equal(ITEMS.length, 44);
  assert.equal(new Set(ITEMS.map((item) => item.id)).size, 44);
  assert.deepEqual(ITEMS.map((item) => item.id).sort(),
    EVENTS.map((event) => event.id).sort());
  for (const item of ITEMS) {
    assert.equal(item.dataset, 'demo', `${item.id} must be explicit demo data`);
    assert.deepEqual(item.sourceIds, ['demo']);
    assert.equal(item.eventStatus, 'scheduled');
    assert.equal(item.verificationStatus, 'unverified');
  }
});

test('d01–d13 are confirmed competition editions with inclusive date ranges', () => {
  const series = ITEMS.filter((item) => item.entityType === 'competition_edition');
  assert.equal(series.length, 13);
  for (const item of series) {
    assert.equal(item.temporalSpec.type, 'date_range');
    assert.ok(item.temporalSpec.startDate <= item.temporalSpec.endDate);
    assert.equal(item.timeConfirmationStatus, 'confirmed');
    assert.ok(item.editionId, 'edition link present');
    // No artificial UTC instants on date-only data.
    assert.ok(!('startAt' in item.temporalSpec));
  }
});

test('d50 is a Match with a known date and TBC time — not a separate entity type', () => {
  const d50 = byId('d50');
  assert.equal(d50.entityType, 'match');
  assert.deepEqual(d50.temporalSpec, { type: 'date', date: '2027-05-16' });
  assert.equal(d50.timeConfirmationStatus, 'tbc');
  assert.equal(d50.editionId, null);
});

test('d23 stays unknown by entity type and is not reclassified', () => {
  const d23 = byId('d23');
  assert.equal(d23.entityType, 'unknown');
  assert.equal(d23.temporalSpec.type, 'instant'); // its precise interval is preserved
  assert.notEqual(d23.entityType, 'competition_edition');
});

test('timed fixtures without documented classification stay unknown, not guessed', () => {
  for (const item of ITEMS) {
    if (item.id === 'd23' || item.id === 'd50') continue;
    if (item.entityType === 'competition_edition') continue;
    assert.equal(item.entityType, 'unknown', `${item.id} must not be guessed into match/session`);
    assert.equal(item.temporalSpec.type, 'instant');
    assert.equal(item.temporalSpec.timeZoneId, item.tz);
  }
});

test('external ids are unique per provider and point at the canonical id', () => {
  const seen = new Set();
  for (const item of ITEMS) {
    assert.equal(item.externalIds.length, 1);
    const external = item.externalIds[0];
    const key = `${external.provider}+${external.externalId}`;
    assert.ok(!seen.has(key), `duplicate provider+externalId ${key}`);
    seen.add(key);
    assert.equal(external.entityId, item.id);
  }
});

// ---------------------------------------------------- demo catalog (P4) --
test('the demo catalog derives Competition / CompetitionEdition pairs', async () => {
  const catalog = buildDemoCatalog();
  assert.equal(catalog.competitions.length, 13);
  assert.equal(catalog.editions.length, 13);
  const d06 = byId('d06');
  const edition = catalog.editions.find((entry) => entry.id === d06.editionId);
  assert.equal(edition.competitionId, 'comp-d06');
  assert.equal(edition.startDate, d06.temporalSpec.startDate);
  assert.equal(edition.endDate, d06.temporalSpec.endDate);
  assert.equal(edition.calendarItemId, 'd06');
  const { createLocalDemoProvider } = await import('../src/data-access/local-demo-provider.js');
  const provider = createLocalDemoProvider();
  assert.equal((await provider.getEditionById(edition.id)).competitionId, 'comp-d06');
  const editions = await provider.getEditionsByCompetitionId('comp-d06');
  assert.equal(editions.length, 1);
  assert.equal((await provider.getCompetitionById('comp-d06')).name, d06.title);
  assert.equal(await provider.getCompetitionById('comp-nope'), null);
  assert.deepEqual(await provider.getParticipants(), []);
});

test('the demo Source entity is explicit about being manual demo data', () => {
  assert.equal(DEMO_SOURCE.id, 'demo');
  assert.equal(DEMO_SOURCE.sourceType, 'manual');
  assert.equal(DEMO_SOURCE.reliabilityTier, 'demo');
});

// ------------------------------------------------------- temporal specs --
test('calendar keys are derived per temporal type, instants occupy half-open days', () => {
  const d46 = byId('d46'); // ends exactly at local midnight (Europe/Paris)
  assert.deepEqual(occupiedCalendarKeys(d46, 'Europe/Paris'),
    { startKey: '2027-06-14', endKey: '2027-06-14' },
    'an event ending at local midnight does not spill into the next day');
  assert.deepEqual(itemCalendarKeys(d46, 'Europe/Paris'),
    { startKey: '2027-06-14', endKey: '2027-06-15' }, 'raw instant keys differ from occupied keys');
  const d50 = byId('d50');
  assert.deepEqual(itemCalendarKeys(d50, 'Europe/Paris'), { startKey: '2027-05-16', endKey: '2027-05-16' });
  const unknown = { id: 'u', entityType: 'other', temporalSpec: { type: 'unknown' } };
  assert.equal(itemCalendarKeys(unknown, 'UTC'), null);
});

// ---------------------------------------------------------- validation --
test('the whole normalized demo collection validates without errors', () => {
  const catalog = buildDemoCatalog();
  const report = validateCollection({
    items: ITEMS,
    competitions: catalog.competitions,
    editions: catalog.editions,
    participants: catalog.participants,
    sources: catalog.sources
  });
  assert.equal(report.ok, true);
  assert.equal(report.errors.length, 0);
  // Honest incompleteness: one match (d50) has no participants, the
  // unclassified timed fixtures produce infos, not errors.
  assert.equal(report.warnings.length, 1);
  assert.ok(report.infos.length > 0);
});

test('validation rejects broken identifiers, temporal data and references', () => {
  const base = {
    id: 'x1', entityType: 'match', sport: 'football',
    temporalSpec: { type: 'instant', startAt: '2027-06-15T18:00:00.000Z', endAt: '2027-06-15T20:00:00.000Z' },
    timeConfirmationStatus: 'confirmed', eventStatus: 'scheduled', verificationStatus: 'unverified'
  };
  const codesOf = (item, context = {}) =>
    validateCalendarItem(item, context).map((entry) => entry.code);
  const errorsOf = (item, context = {}) =>
    validateCalendarItem(item, context).filter((entry) => entry.severity === 'error').map((entry) => entry.code);

  assert.ok(!codesOf(base).includes('item.id'));
  assert.ok(codesOf({ ...base, id: '' }).includes('item.id'));
  assert.ok(codesOf({ ...base, entityType: 'tournament' }).includes('item.entityType'));
  assert.ok(codesOf({ ...base, verificationStatus: 'maybe' }).includes('item.verificationStatus'));
  assert.ok(codesOf({ ...base, eventStatus: 'delayed' }).includes('item.eventStatus'));
  assert.ok(codesOf({ ...base, timeConfirmationStatus: 'soon' }).includes('item.timeConfirmationStatus'));
  assert.ok(codesOf({ ...base, sport: 'cricket' }).includes('item.sport'));
  assert.ok(codesOf({ ...base, temporalSpec: { type: 'instant', startAt: '2027-06-15T20:00:00.000Z', endAt: '2027-06-15T18:00:00.000Z' } })
    .includes('item.temporalSpec.instant.order'), 'endAt must be after startAt');
  assert.ok(codesOf({ ...base, temporalSpec: { type: 'instant', startAt: 'not-a-date', endAt: '2027-06-15T20:00:00.000Z' } })
    .includes('item.temporalSpec.instant'));
  assert.ok(codesOf({ ...base, temporalSpec: { type: 'instant', startAt: '2027-06-15T18:00:00.000Z', endAt: '2027-06-15T20:00:00.000Z', timeZoneId: 'Mars/Olympus' } })
    .includes('item.temporalSpec.timeZoneId'), 'IANA zone ids must resolve');
  assert.ok(codesOf({ ...base, temporalSpec: { type: 'date', date: '2027-06-31' } })
    .includes('item.temporalSpec.date'), 'invalid calendar date');
  assert.ok(codesOf({ ...base, temporalSpec: { type: 'date', date: '2027-06-15', startAt: '2027-06-15T00:00:00.000Z' } })
    .includes('item.temporalSpec.artificialInstant'), 'date-only must not carry UTC instants');
  assert.ok(codesOf({ ...base, temporalSpec: { type: 'date_range', startDate: '2027-06-20', endDate: '2027-06-10' } })
    .includes('item.temporalSpec.date_range.order'), 'startDate must not be after endDate');
  assert.ok(codesOf({ ...base, temporalSpec: { type: 'unknown', date: '2027-06-15' } })
    .includes('item.temporalSpec.unknown'));

  // Reference integrity with a provided context.
  const editions = [{ id: 'ed-1', competitionId: 'c-1' }];
  assert.deepEqual(errorsOf({ ...base, editionId: 'ed-1' }, { editions }), [],
    'a valid edition link produces no errors (warnings about participants aside)');
  assert.ok(codesOf({ ...base, editionId: 'ed-x' }, { editions }).includes('item.editionId'));
  const participants = [{ id: 'p-1' }];
  assert.ok(codesOf({ ...base, participantRefs: [{ participantId: 'p-x' }] }, { participants })
    .includes('item.participantRefs'), 'missing participant');
  assert.ok(validateCalendarItem(base).some((entry) => entry.severity === 'warning'),
    'a match without participants is incomplete, not invalid');
});

test('collection validation catches duplicates and broken edition links', () => {
  const item = normalizeDemoEvent(EVENTS[0]);
  const report = validateCollection({
    items: [item, { ...item }], // duplicate id
    editions: [{ id: 'ed-9', competitionId: 'comp-missing' }],
    sources: [DEMO_SOURCE, { ...DEMO_SOURCE }]
  });
  assert.ok(report.errors.some((entry) => entry.code === 'item.id.duplicate'));
  assert.ok(report.errors.some((entry) => entry.code === 'edition.competitionId'));
  assert.ok(report.errors.some((entry) => entry.code === 'source.id.duplicate'));
  assert.equal(report.ok, false);

  const dupes = validateCollection({
    items: [item, { ...normalizeDemoEvent(EVENTS[1]), id: item.id }],
    sources: [DEMO_SOURCE]
  });
  assert.ok(dupes.errors.some((entry) => entry.code === 'item.id.duplicate'));
});
