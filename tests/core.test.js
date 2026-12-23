import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, dateKey, dayBounds, parseDateKey, startOfWeek, monthMatrix, heatLevel, keyInZone, minutesOfDay } from '../src/core/date-time.js';
import { EVENTS } from '../src/data/events.js';
import { SPORTS } from '../src/data/sports.js';
import { intervalsOverlap, layoutLanes, conflictClusters, daySpan } from '../src/core/overlaps.js';
import { store } from '../src/data-access/store-instance.js';

// Store-backed selectors: the demo dataset is bootstrapped once so default
// selector sources serve the same 44 events the raw fixtures always did.
await store.bootstrap({ dateRange: { from: '2027-01-01', to: '2027-12-31' }, displayTimeZone: 'UTC' });

test('date keys round-trip without timezone serialization', () => {
  const date = parseDateKey('2027-06-15');
  assert.equal(dateKey(date), '2027-06-15');
});

test('week starts on Monday', () => {
  const monday = startOfWeek(parseDateKey('2027-06-17'));
  assert.equal(dateKey(monday), '2027-06-14');
});

test('adding days crosses month and year boundaries', () => {
  assert.equal(dateKey(addDays(parseDateKey('2027-12-31'), 1)), '2028-01-01');
});

test('month matrix is Monday-first with 42 cells covering the month', () => {
  const matrix = monthMatrix(parseDateKey('2027-06-15'));
  assert.equal(matrix.length, 42);
  assert.equal(matrix[0].getDay(), 1); // Monday
  assert.ok(matrix.some((day) => dateKey(day) === '2027-06-01'));
  assert.ok(matrix.some((day) => dateKey(day) === '2027-06-30'));
});

test('heat ramp boundaries match the five design-system levels', () => {
  assert.equal(heatLevel(0), 0);
  assert.equal(heatLevel(1), 1);
  assert.equal(heatLevel(2), 1);
  assert.equal(heatLevel(3), 2);
  assert.equal(heatLevel(4), 2);
  assert.equal(heatLevel(5), 3);
  assert.equal(heatLevel(6), 3);
  assert.equal(heatLevel(7), 4);
});

test('demo catalog is fully marked as demo with valid kinds, zones and ranges', () => {
  const ids = EVENTS.map((event) => event.id);
  assert.equal(new Set(ids).size, ids.length);
  const validKinds = new Set(['timed', 'multi', 'tbc']);
  for (const event of EVENTS) {
    assert.ok(SPORTS[event.sport], `${event.id} references ${event.sport}`);
    assert.equal(event.source, 'demo', `${event.id} must be marked as demo data`);
    assert.ok(validKinds.has(event.kind), `${event.id} has kind ${event.kind}`);
    assert.ok(event.tz, `${event.id} needs a venue timezone`);
    new Intl.DateTimeFormat('en', { timeZone: event.tz }); // throws on invalid IANA zone
    assert.ok(new Date(event.end) >= new Date(event.start), `${event.id} ends before it starts`);
    if (event.kind === 'timed') {
      assert.ok(event.start.includes('T') && event.end.includes('T'), `${event.id} timed needs ISO instants`);
    } else {
      assert.ok(!event.start.includes('T'), `${event.id} date-only events stay date-only`);
    }
  }
});

test('June 15 carries the three-way evening time conflict', async () => {
  const { eventsOnKey } = await import('../src/features/selectors.js');
  const items = eventsOnKey('2027-06-15');
  assert.ok(items.length >= 6, 'the default selected day is rich');
  for (const id of ['d28', 'd29', 'd30', 'd31', 'd32']) {
    assert.ok(items.some((event) => event.id === id), `${id} on June 15`);
  }
});

test('three overlapping evening sessions split into three lanes', async () => {
  const { eventsOnKey } = await import('../src/features/selectors.js');
  const evening = eventsOnKey('2027-06-15').filter((event) =>
    ['d30', 'd31', 'd32'].includes(event.id));
  const zones = { d30: 'Europe/Paris', d31: 'Europe/Paris', d32: 'Europe/Stockholm' };
  const spans = evening.map((event) => ({
    id: event.id,
    start: minutesOfDay(event.start, zones[event.id]),
    end: minutesOfDay(event.end, zones[event.id])
  }));
  const clusters = layoutLanes(spans);
  assert.equal(clusters.length, 1);
  assert.equal(clusters[0].laneCount, 3);
});

test('interval math distinguishes overlap, adjacency and separation', () => {
  assert.ok(intervalsOverlap(60, 120, 90, 150));
  assert.ok(!intervalsOverlap(60, 120, 120, 180)); // touching is not overlapping
  assert.ok(!intervalsOverlap(60, 90, 100, 120));
});

test('lane allocation reuses lanes after events finish', () => {
  const clusters = layoutLanes([
    { id: 'a', start: 0, end: 60 },
    { id: 'b', start: 30, end: 90 },
    { id: 'c', start: 70, end: 100 } // overlaps b (30–90) but lane 0 is free again
  ]);
  const byId = new Map(clusters.flatMap((cluster) =>
    cluster.items.map((entry) => [entry.item.id, entry.lane])));
  assert.equal(byId.get('a'), 0);
  assert.equal(byId.get('b'), 1);
  assert.equal(byId.get('c'), 0);
  assert.equal(clusters.length, 1, 'all three form one connected cluster');
  assert.equal(clusters[0].laneCount, 2);
});

test('conflict clusters flag only multi-item groups', () => {
  const groups = conflictClusters([
    { id: 'a', start: 0, end: 60 },
    { id: 'b', start: 30, end: 90 },
    { id: 'c', start: 200, end: 260 }
  ]);
  assert.equal(groups.length, 1);
});

test('timezone bucketing puts the New York showcase on the next European day', () => {
  const iso = '2027-06-04T19:00:00-04:00';
  assert.equal(keyInZone(iso, 'America/New_York'), '2027-06-04');
  assert.equal(keyInZone(iso, 'Europe/Madrid'), '2027-06-05');
  assert.equal(keyInZone(iso, 'UTC'), '2027-06-04');
});

test('DST weekend stays on the correct calendar days in Prague', () => {
  const before = '2027-10-30T19:00:00+02:00';
  const after = '2027-10-31T13:00:00+01:00';
  assert.equal(keyInZone(before, 'Europe/Prague'), '2027-10-30');
  assert.equal(keyInZone(after, 'Europe/Prague'), '2027-10-31');
  assert.equal(keyInZone(before, 'UTC'), '2027-10-30');
  assert.equal(keyInZone(after, 'UTC'), '2027-10-31');
});

test('daySpan clamps a multi-day event to start, middle and end days', () => {
  // Ported to the stabilized daySpan API: real local-day bounds, fractional
  // geometry — the same assertions in the corrected coordinate system.
  const bounds = (key) => dayBounds(key, 'Europe/Madrid');
  const event = { id: 'x', kind: 'timed', start: '2027-06-04T13:00:00+02:00', end: '2027-06-06T17:00:00+02:00' };
  const startDay = daySpan(event, '2027-06-04', bounds);
  const middleDay = daySpan(event, '2027-06-05', bounds);
  const endDay = daySpan(event, '2027-06-06', bounds);
  const away = daySpan(event, '2027-06-07', bounds);
  assert.ok(Math.abs(startDay.start - 13 / 24) < 1e-9);
  assert.equal(startDay.end, 1);
  assert.ok(startDay.continuesAfter);
  assert.deepEqual([middleDay.start, middleDay.end], [0, 1]);
  assert.ok(middleDay.startsBefore && middleDay.continuesAfter);
  assert.equal(endDay.start, 0);
  assert.ok(Math.abs(endDay.end - 17 / 24) < 1e-9);
  assert.equal(away, null);
});

test('multi-day series intersect ranges across scales consistently', async () => {
  const { eventsOnKey, eventsInRange } = await import('../src/features/selectors.js');
  const onDay = eventsOnKey('2027-06-19').map((event) => event.id);
  for (const id of ['d06', 'd07', 'd08', 'd33', 'd34', 'd35', 'd36', 'd37']) {
    assert.ok(onDay.includes(id), `${id} expected on the busiest sample day`);
  }
  const week = eventsInRange('2027-06-14', '2027-06-20').map((event) => event.id);
  assert.ok(week.includes('d06') && week.includes('d07') && week.includes('d08'));
});

test('localization content supports optional per-language event fields', async () => {
  const { localizedField, t } = await import('../src/i18n/index.js');
  const record = { title: 'Sample event', translations: { ru: { title: 'Демо-событие' } } };
  assert.equal(localizedField(record, 'title'), 'Sample event');
  assert.equal(t('view.month'), 'Month');
});

test('calendar views are separated into independently importable modules', async () => {
  const [year, month, week, day, agenda] = await Promise.all([
    import('../src/features/calendar/year.js'),
    import('../src/features/calendar/month.js'),
    import('../src/features/calendar/week.js'),
    import('../src/features/calendar/day.js'),
    import('../src/features/calendar/agenda.js')
  ]);
  assert.equal(typeof year.renderYear, 'function');
  assert.equal(typeof month.renderMonth, 'function');
  assert.equal(typeof week.renderWeek, 'function');
  assert.equal(typeof day.renderDay, 'function');
  assert.equal(typeof agenda.renderDayAgenda, 'function');
});

test('search finds demo events by title and reference data stays separate', async () => {
  // Phase 1: calendar-item search goes through the data-access layer
  // (provider.search); the football catalog keeps serving reference data
  // (clubs/competitions) and degrades silently when not loaded.
  const { createLocalDemoProvider } = await import('../src/data-access/local-demo-provider.js');
  const { searchReference } = await import('../src/data/catalog.js');
  const provider = createLocalDemoProvider();
  const results = await provider.search('Continental Cup');
  assert.ok(results.some((event) => event.id === 'd25'));
  const none = await provider.search('zzzz-nothing');
  assert.equal(none.length, 0);
  const short = await provider.search('a');
  assert.equal(short.length, 0, 'queries under two characters do not search');
  const reference = searchReference('Arsenal');
  assert.deepEqual(reference, { clubs: [], competitions: [] }, 'reference search degrades without a loaded catalog');
});

test('football catalog contains 96 men senior clubs assigned to five national leagues', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const { dirname, join } = await import('node:path');
  const root = dirname(fileURLToPath(import.meta.url));
  const clubs = JSON.parse(await readFile(join(root, '../data/football/clubs.json'), 'utf8'));
  const competitions = JSON.parse(await readFile(join(root, '../data/football/competitions.json'), 'utf8'));
  const ids = clubs.clubs.map((club) => club.id);
  assert.equal(clubs.clubs.length, 96);
  assert.equal(new Set(ids).size, 96);
  assert.equal(clubs.scope.gender, 'men');
  assert.equal(clubs.scope.ageCategory, 'senior');
  const counts = Object.groupBy(clubs.clubs, (club) => club.countryCode);
  assert.deepEqual(Object.fromEntries(Object.entries(counts).map(([key, value]) => [key, value.length])), {
    GER: 18, ENG: 20, ESP: 20, FRA: 18, ITA: 20
  });
  const competitionIds = new Set(competitions.competitions.map((item) => item.id));
  for (const club of clubs.clubs) assert.ok(competitionIds.has(club.primaryLeagueId));
});

test('football competition catalog includes five leagues, domestic cups and three UEFA cups', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const { dirname, join } = await import('node:path');
  const root = dirname(fileURLToPath(import.meta.url));
  const catalog = JSON.parse(await readFile(join(root, '../data/football/competitions.json'), 'utf8'));
  assert.equal(catalog.competitions.filter((item) => item.competitionType === 'league').length, 5);
  assert.equal(catalog.competitions.filter((item) => item.competitionType === 'domestic_cup').length, 6);
  assert.equal(catalog.competitions.filter((item) => item.competitionType === 'continental_cup').length, 3);
  assert.ok(catalog.competitions.some((item) => item.id === 'uefa-europa-league' && item.sourceLabel === 'League Europe'));
  assert.ok(catalog.competitions.every((item) => item.gender === 'men' && item.ageCategory === 'senior'));
});

test('football fixture file starts empty and national teams are not pre-created', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const { dirname, join } = await import('node:path');
  const root = dirname(fileURLToPath(import.meta.url));
  const events = JSON.parse(await readFile(join(root, '../data/football/events.json'), 'utf8'));
  const manifest = JSON.parse(await readFile(join(root, '../data/manifest.json'), 'utf8'));
  assert.deepEqual(events.events, []);
  assert.deepEqual(manifest.availableSports, ['football']);
  assert.deepEqual(manifest.plannedSports, ['tennis', 'basketball', 'hockey']);
  assert.equal(Object.hasOwn(events, 'nationalTeams'), false);
});
