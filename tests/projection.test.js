// Canonical → Calendar View Projection tests (Phase 1.1 §P4).
//
// All fixtures here are CANONICAL-only records: no legacy kind/start/end.
// The projection derives the view geometry; entityType keeps the product
// semantics (Event Overlap) — the two are never conflated.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ProjectionError, projectAll, toCalendarViewItem } from '../src/data-access/projection.js';
import {
  buildDemoCatalog, buildDemoItems, buildDemoViewItems
} from '../src/data-access/demo-adapter.js';
import { validateCollection } from '../src/data-access/validation.js';
import { eventsOnKey, isSeriesForEventOverlap, overlappingSeries } from '../src/features/selectors.js';
import { weekSeriesSpans } from '../src/features/calendar/week.js';
import { conflictingTimes } from '../src/core/overlaps.js';
import {
  dayBounds, durationMinutes, eventEndKey, eventStartKey,
  eventTime, keyInZone, timed, timeTbc
} from '../src/core/date-time.js';
import { daySpan } from '../src/core/overlaps.js';

const edition = (id, from, to) => ({
  id, entityType: 'competition_edition', sport: 'hockey',
  temporalSpec: { type: 'date_range', startDate: from, endDate: to },
  timeConfirmationStatus: 'confirmed', eventStatus: 'scheduled',
  verificationStatus: 'verified', dataset: 'test', sourceIds: [], editionId: `ed-${id}`,
  participantRefs: [], externalIds: [], title: `Series ${id}`, venue: 'V', location: 'L', tz: 'UTC'
});
const instantMatch = (id, startAt, endAt) => ({
  id, entityType: 'match', sport: 'football',
  temporalSpec: { type: 'instant', startAt, endAt, timeZoneId: 'Europe/London' },
  timeConfirmationStatus: 'confirmed', eventStatus: 'scheduled',
  verificationStatus: 'verified', dataset: 'test', sourceIds: [], editionId: null,
  participantRefs: [], externalIds: [], title: `Match ${id}`, venue: 'V', location: 'L', tz: 'Europe/London'
});
const sessionInstant = (id, startAt, endAt) => ({
  ...instantMatch(id, startAt, endAt), entityType: 'session', sport: 'athletics', title: `Session ${id}`
});
const tbcMatch = (id, date) => ({
  id, entityType: 'match', sport: 'football',
  temporalSpec: { type: 'date', date },
  timeConfirmationStatus: 'tbc', eventStatus: 'scheduled',
  verificationStatus: 'verified', dataset: 'test', sourceIds: [], editionId: null,
  participantRefs: [], externalIds: [], title: `TBC ${id}`, venue: 'V', location: 'L', tz: 'UTC'
});
const unknownInstant = (id, startAt, endAt) => ({
  ...instantMatch(id, startAt, endAt), entityType: 'unknown', title: `Unknown ${id}`
});

test('the projection derives geometry and never touches the canonical record', () => {
  const canonical = edition('e1', '2027-06-11', '2027-06-13');
  const frozen = JSON.stringify(canonical);
  const view = toCalendarViewItem(canonical);
  assert.equal(view.kind, 'multi');
  assert.equal(view.start, '2027-06-11');
  assert.equal(view.end, '2027-06-13');
  assert.equal(view.entityType, 'competition_edition');
  assert.equal(JSON.stringify(canonical), frozen, 'the canonical record is unmodified');
  assert.notEqual(view, canonical, 'the view model is a new object');
});

test('case 1 — Competition Edition + date_range forms multi-day geometry', () => {
  const view = toCalendarViewItem(edition('e1', '2027-06-11', '2027-06-17'));
  const spans = weekSeriesSpans([view], '2027-06-14', '2027-06-20');
  assert.equal(spans.length, 1);
  assert.equal(spans[0].startKey, '2027-06-11', 'the span keeps the real series bounds');
  assert.equal(spans[0].endKey, '2027-06-17');
  assert.equal(spans[0].start, 0, 'clamped to the week start');
  assert.equal(spans[0].end, 3, 'three visible days (June 14–17)');
  const items = [view];
  assert.ok(eventsOnKey('2027-06-12', items).length === 1);
  assert.ok(eventsOnKey('2027-06-18', items).length === 0, 'exclusive after the end day');
});

test('case 2 — Match + instant forms a precise timed interval', () => {
  const view = toCalendarViewItem(instantMatch('m1', '2027-06-15T18:00:00.000Z', '2027-06-15T20:00:00.000Z'));
  assert.equal(view.kind, 'timed');
  assert.equal(view.start, '2027-06-15T18:00:00.000Z');
  assert.equal(view.end, '2027-06-15T20:00:00.000Z');
  assert.ok(timed(view));
  const span = daySpan(view, '2027-06-15', (key) => dayBounds(key, 'UTC'));
  assert.ok(Math.abs(span.start - 18 / 24) < 1e-9);
  assert.ok(Math.abs(span.end - 20 / 24) < 1e-9);
  assert.equal(durationMinutes(view), 120);
  assert.ok(eventTime(view).includes('18'), eventTime(view));
});

test('case 3 — Match + date + TBC creates no fictive time conflict', () => {
  const view = toCalendarViewItem(tbcMatch('m2', '2027-05-16'));
  assert.equal(view.kind, 'tbc');
  assert.ok(timeTbc(view));
  assert.ok(!timed(view), 'a TBC date is not a timed interval');
  assert.deepEqual(conflictingTimes(view, [view]), [],
    'no artificial UTC instants, no fictive conflict');
});

test('case 4 — Session + instant renders by precise time', () => {
  const view = toCalendarViewItem(sessionInstant('s1', '2027-06-15T09:30:00.000Z', '2027-06-15T11:00:00.000Z'));
  assert.equal(view.kind, 'timed');
  assert.equal(view.entityType, 'session');
  assert.equal(eventStartKey(view), '2027-06-15');
  assert.equal(durationMinutes(view), 90);
});

test('case 5 — Unknown + instant keeps its timed geometry', () => {
  const view = toCalendarViewItem(unknownInstant('u1', '2027-06-15T13:00:00.000Z', '2027-06-17T15:00:00.000Z'));
  assert.equal(view.kind, 'timed');
  assert.ok(timed(view));
  assert.equal(eventStartKey(view), '2027-06-15');
  assert.equal(eventEndKey(view), '2027-06-17');
});

test('case 6 — Unknown entityType never participates in Event Overlap', () => {
  const series = toCalendarViewItem(edition('e2', '2027-06-14', '2027-06-18'));
  const unknown = toCalendarViewItem(unknownInstant('u2', '2027-06-15T10:00:00.000Z', '2027-06-15T12:00:00.000Z'));
  const items = [series, unknown, toCalendarViewItem(edition('e3', '2027-06-16', '2027-06-20'))];
  assert.equal(isSeriesForEventOverlap(unknown), false);
  assert.deepEqual(overlappingSeries(unknown, items).map((item) => item.id), []);
  assert.deepEqual(overlappingSeries(series, items).map((item) => item.id).sort(), ['e3'],
    'only the confirmed edition has Event Overlap');
});

test('cases 7–9 — d23, d50 and d01–d13 keep their documented semantics', () => {
  const items = buildDemoViewItems();
  const byId = (id) => items.find((item) => item.id === id);

  const d23 = byId('d23');
  assert.equal(d23.entityType, 'unknown');
  assert.equal(d23.kind, 'timed', 'd23 keeps its technical timed geometry');
  assert.ok(timed(d23));
  assert.equal(isSeriesForEventOverlap(d23), false, 'Event Overlap never classifies d23 as a competition');

  const d50 = byId('d50');
  assert.equal(d50.entityType, 'match');
  assert.equal(d50.kind, 'tbc');
  assert.ok(timeTbc(d50));
  assert.equal(eventStartKey(d50), '2027-05-16');

  const d06 = byId('d06');
  assert.equal(d06.entityType, 'competition_edition');
  assert.equal(d06.kind, 'multi');
  assert.deepEqual(overlappingSeries(d06, items).map((item) => item.id).sort(), ['d05', 'd07', 'd08'],
    'd01–d13 keep their real Event Overlap');
  assert.equal(new Set(items.filter(isSeriesForEventOverlap).map((i) => i.id)).size, 13);
});

test('case 10 — Edition bounds never diverge between catalog and view model', () => {
  const catalog = buildDemoCatalog();
  const canonical = buildDemoItems();
  for (const ed of catalog.editions) {
    const item = canonical.find((entry) => entry.id === ed.calendarItemId);
    assert.ok(item, `edition ${ed.id} references its calendar item`);
    assert.equal(item.temporalSpec.startDate, ed.startDate);
    assert.equal(item.temporalSpec.endDate, ed.endDate,
      'the item spec is DERIVED from the edition record — one owner');
    const view = toCalendarViewItem(item);
    assert.equal(view.start, ed.startDate);
    assert.equal(view.end, ed.endDate);
  }
  // A drifting copy is DETECTED at the collection integrity boundary.
  const drifted = catalog.editions.map((ed) =>
    ed.id === 'ed-d06' ? { ...ed, endDate: '2027-06-29' } : ed);
  const report = validateCollection({
    items: canonical, competitions: catalog.competitions, editions: drifted,
    participants: [], sources: catalog.sources
  });
  assert.ok(report.errors.some((entry) => entry.code === 'item.editionRange.mismatch'),
    'validation flags an edition/view model divergence');
});

test('projection rejects invalid specs loudly — no NaN, no RangeError, no silent skip', () => {
  assert.throws(() => toCalendarViewItem(instantMatch('x', 'nope', '2027-06-15T20:00:00.000Z')), ProjectionError);
  assert.throws(() => toCalendarViewItem(instantMatch('x', '2027-06-15T20:00:00.000Z', '2027-06-15T18:00:00.000Z')), ProjectionError);
  assert.throws(() => toCalendarViewItem(tbcMatch('x', '2027-06-31')), ProjectionError);
  assert.throws(() => toCalendarViewItem(edition('x', '2027-06-20', '2027-06-10')), ProjectionError);
  assert.throws(() => toCalendarViewItem({ id: 'x', entityType: 'match', temporalSpec: { type: 'date', date: '2027-06-15', startAt: '2027-06-15T00:00:00.000Z' }, timeConfirmationStatus: 'confirmed', eventStatus: 'scheduled', verificationStatus: 'verified' }), ProjectionError);
  assert.throws(() => toCalendarViewItem(null), ProjectionError);

  const { items, rejected } = projectAll([
    instantMatch('ok', '2027-06-15T18:00:00.000Z', '2027-06-15T20:00:00.000Z'),
    instantMatch('bad', 'nope', 'x')
  ]);
  assert.equal(items.length, 1);
  assert.equal(rejected.length, 1, 'batch projection reports failures instead of skipping silently');
  assert.equal(rejected[0].id, 'bad');
});

test('timezone rendering stays Foundation-correct through the projection', () => {
  const items = buildDemoViewItems();
  const d46 = items.find((item) => item.id === 'd46'); // ends at Paris local midnight
  // Absolute instants are carried verbatim; zone keys are computed with an
  // EXPLICIT zone — never a hidden conversion.
  assert.equal(keyInZone(d46.start, 'Europe/Paris'), '2027-06-14');
  assert.equal(keyInZone(new Date(Date.parse(d46.end) - 1), 'Europe/Paris'), '2027-06-14',
    'half-open end: no spill into the next day');
  assert.equal(keyInZone(d46.start, 'Pacific/Auckland'), '2027-06-15',
    'the same instant occupies June 15 in Auckland');
  // daySpan across zones without NaN/RangeError
  for (const zone of ['UTC', 'Europe/Paris', 'Pacific/Auckland']) {
    const dayKey = keyInZone(d46.start, zone);
    const span = daySpan(d46, dayKey, (key) => dayBounds(key, zone));
    assert.ok(span && Number.isFinite(span.start) && Number.isFinite(span.end),
      `finite geometry in ${zone}`);
  }
  // The 44 demo view items produce parseable times and string keys everywhere.
  for (const item of items) {
    if (item.kind === 'timed') assert.ok(!Number.isNaN(Date.parse(item.start)));
    assert.equal(typeof eventStartKey(item), 'string');
    assert.equal(typeof eventEndKey(item), 'string');
  }
});
