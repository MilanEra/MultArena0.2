// View Independence tests (§16.5): no calendar view or feature module
// depends on the demo dataset or on a provider — selectors are the single
// seam — and swapping the provider does not change calendar geometry.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { createLocalDemoProvider } from '../src/data-access/local-demo-provider.js';
import { createMockApiProvider } from '../src/data-access/mock-api-provider.js';

const ROOT = path.resolve('src');

async function listModules(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await listModules(full));
    else if (entry.name.endsWith('.js')) files.push(full);
  }
  return files;
}

test('the demo fixtures are imported by the demo adapter only', async () => {
  const modules = await listModules(ROOT);
  const importers = [];
  for (const file of modules) {
    const source = await readFile(file, 'utf8');
    if (/from\s+['"][^'"]*data\/events\.js['"]/.test(source)) importers.push(path.relative('.', file));
  }
  assert.equal(importers.length, 1, 'EVENTS must be bound in exactly one place');
  assert.ok(importers[0].endsWith(['data-access', 'demo-adapter.js'].join(path.sep)),
    `unexpected importer: ${importers[0]}`);
});

test('no calendar view imports the demo data or a provider', async () => {
  const views = ['day', 'week', 'month', 'year', 'agenda', 'shared']
    .map((name) => path.join(ROOT, 'features', 'calendar', `${name}.js`));
  for (const view of views) {
    const source = await readFile(view, 'utf8');
    assert.ok(!/data\/events/.test(source), `${view} must not import demo events`);
    assert.ok(!/data-access/.test(source), `${view} must not import providers or the store`);
  }
});

test('selectors is the only feature seam to the data-access layer', async () => {
  const features = await listModules(path.join(ROOT, 'features'));
  const seams = [];
  for (const file of features) {
    const source = await readFile(file, 'utf8');
    if (/data-access/.test(source)) seams.push(path.relative(path.join(ROOT, 'features'), file));
  }
  // selectors (calendar data for the views) and search (a user action);
  // app-level orchestration lives in main.js, outside features/.
  assert.deepEqual(seams.sort(), ['search.js', 'selectors.js']);
});

test('features modules do not import the demo dataset', async () => {
  const features = await listModules(path.join(ROOT, 'features'));
  for (const file of features) {
    const source = await readFile(file, 'utf8');
    assert.ok(!/data\/events/.test(source), `${file} must not import demo events`);
  }
});

test('swapping the provider does not change calendar geometry', async () => {
  const { eventsOnKey, eventsInRange } = await import('../src/features/selectors.js');
  const { weekSeriesSpans } = await import('../src/features/calendar/week.js');
  const { daySpan } = await import('../src/core/overlaps.js');
  const { dayBounds, eventStartKey } = await import('../src/core/date-time.js');

  const demoProvider = createLocalDemoProvider();
  const mockProvider = createMockApiProvider({
    items: await demoProvider.loadCalendarRange(
      { dateRange: { from: '2026-01-01', to: '2028-12-31' }, displayTimeZone: 'UTC' })
  });
  const fromDemo = await demoProvider.loadCalendarRange(
    { dateRange: { from: '2026-01-01', to: '2028-12-31' }, displayTimeZone: 'UTC' });
  const fromMock = await mockProvider.loadCalendarRange(
    { dateRange: { from: '2026-01-01', to: '2028-12-31' }, displayTimeZone: 'UTC' });
  assert.equal(fromDemo.length, fromMock.length);

  // Identical bucketing, ranges and lane geometry from either provider.
  for (const key of ['2027-06-15', '2027-06-19', '2027-10-31']) {
    assert.deepEqual(eventsOnKey(key, fromDemo).map((item) => item.id).sort(),
      eventsOnKey(key, fromMock).map((item) => item.id).sort(), `day ${key}`);
  }
  assert.deepEqual(eventsInRange('2027-06-14', '2027-06-20', fromDemo).map((item) => item.id).sort(),
    eventsInRange('2027-06-14', '2027-06-20', fromMock).map((item) => item.id).sort());

  const spansOf = (source) => weekSeriesSpans(
    source.filter((item) => item.entityType === 'competition_edition'), '2027-06-14', '2027-06-20')
    .map((span) => [span.event.id, span.start, span.end, span.startKey, span.endKey]);
  assert.deepEqual(spansOf(fromDemo), spansOf(fromMock), 'week lane geometry');

  const bounds = (key) => dayBounds(key, 'Europe/Paris');
  const d46demo = fromDemo.find((item) => item.id === 'd46');
  const d46mock = fromMock.find((item) => item.id === 'd46');
  assert.deepEqual(daySpan(d46demo, '2027-06-14', bounds), daySpan(d46mock, '2027-06-14', bounds));
  assert.equal(eventStartKey(d46demo), eventStartKey(d46mock));

  // The normalized model carries the same classification either way.
  assert.deepEqual(fromDemo.filter((item) => item.entityType === 'competition_edition').map((i) => i.id),
    fromMock.filter((item) => item.entityType === 'competition_edition').map((i) => i.id));
});

test('the store keeps the calendar engine synchronous — no awaits in views', async () => {
  const views = ['day', 'week', 'month', 'year', 'agenda']
    .map((name) => path.join(ROOT, 'features', 'calendar', `${name}.js`));
  for (const view of views) {
    const source = await readFile(view, 'utf8');
    assert.ok(!/\bawait\b/.test(source), `${view} must not await inside rendering`);
  }
});
