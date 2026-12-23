// Event opener cancellation on the PRODUCTION path (Phase 1.1.1.2 §P3).
//
// Unlike tests/event-cancellation.test.js (a DOM-free double of the opener
// wiring), this suite imports the REAL src/features/overlays.js — the very
// module the browser loads — with a minimal DOM shim: the module reads the
// same #eventPanel element the real page has, and openEvent/closePanel/
// openCatalogRecord are the production functions. The store-instance
// binding is production too; the provider boundary is controlled by
// configuring a mock provider with controllable latency BEFORE importing
// overlays (the demo LocalDemoProvider would resolve instantly).
//
// The provider answer is deferred manually (latency 100ms), so the panel
// transition happens while the resolution is in flight — then the promise
// settles and the test asserts the REAL panel element state.
import test from 'node:test';
import assert from 'node:assert/strict';
import { configureDataSource } from '../src/data-access/data-source.js';

/** Minimal DOM surface overlays.js touches (ids from index.html). */
function installDomShim() {
  const elements = new Map();
  const make = (id) => ({
    id, hidden: false, innerHTML: '', textContent: '', value: '',
    classList: { add() {}, remove() {}, contains() { return false; } },
    addEventListener() {}, removeEventListener() {},
    querySelectorAll() { return []; }, querySelector() { return null; },
    focus() {}, setAttribute() {}, getAttribute() { return null; },
    dataset: {}, style: {}, onclick: null, isConnected: true
  });
  const el = (id) => {
    if (!elements.has(id)) elements.set(id, make(id));
    return elements.get(id);
  };
  globalThis.document = {
    activeElement: null,
    addEventListener() {},
    removeEventListener() {},
    documentElement: { lang: 'en', dataset: {} },
    title: 'MultArena',
    querySelector: (sel) => el(sel),
    getElementById: (id) => el(id)
  };
  globalThis.window = {
    clearTimeout() {}, setTimeout,
    addEventListener() {}, location: { origin: 'http://localhost', pathname: '/' }
  };
  globalThis.localStorage = {
    getItem() { return null; }, setItem() {}, removeItem() {}
  };
  // fetch shim for src/data/catalog.js: loadCatalog() reads the REAL
  // data/football files, so findCatalogRecord() resolves a genuine record
  // through the production loading path (no catalog test double).
  globalThis.fetch = async (path) => {
    const { readFile } = await import('node:fs/promises');
    try {
      const body = await readFile(new URL(`../${path.replace(/^\.\//, '')}`, import.meta.url), 'utf8');
      return { ok: true, json: async () => JSON.parse(body) };
    } catch {
      return { ok: false };
    }
  };
  Object.defineProperty(globalThis, 'navigator', {
    value: { clipboard: { writeText: async () => {} } },
    configurable: true
  });
  return {
    panel: () => el('#eventPanel'),
    title: () => el('#panelTitle'),
    backdrop: () => el('#eventPanelBackdrop'),
    clean: () => elements.clear()
  };
}

// The shim must exist BEFORE the production module import.
const dom = installDomShim();

const mkItem = (id, hour) => ({
  id, entityType: 'match', sport: 'football',
  temporalSpec: {
    type: 'instant',
    startAt: `2027-06-15T${String(hour).padStart(2, '0')}:00:00.000Z`,
    endAt: `2027-06-15T${String(hour + 2).padStart(2, '0')}:00:00.000Z`,
    timeZoneId: 'UTC'
  },
  timeConfirmationStatus: 'confirmed', eventStatus: 'scheduled', verificationStatus: 'verified',
  dataset: 'real', sourceIds: [], participantRefs: [], externalIds: [],
  title: `Event ${id}`, venue: 'V', location: 'L', tz: 'UTC', translations: {}
});

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test.describe('event opener cancellation — the REAL overlays.js path', { concurrency: false }, () => {
  let overlays;
  let provider;
  let panel;
  let title;
  let catalogRecord;

  test.before(async () => {
    // Configure a controllable provider FIRST: store-instance builds the
    // store binding with it, and overlays (via selectors → store) resolve
    // events through the provider fallback path.
    const { createMockApiProvider } = await import('../src/data-access/mock-api-provider.js');
    provider = createMockApiProvider({
      items: [mkItem('slow-1', 18), mkItem('fast-1', 10), mkItem('fresh-1', 12), mkItem('unseen-1', 14)],
      latencyMs: 100
    });
    configureDataSource({ dataset: 'real', providers: { real: provider } });
    // store-instance rebuild fires on demo→real; importing AFTER the
    // configuration gives overlays the rebuilt binding.
    ({ store: globalThis.__store } = await import('../src/data-access/store-instance.js'));
    overlays = await import('../src/features/overlays.js');
    panel = dom.panel();
    title = dom.title(); // the element the production renderer writes
    // Load the REAL football catalog through the production loader, so
    // Scenario B opens a genuine record that findCatalogRecord() resolves.
    const { loadCatalog, findCatalogRecord } = await import('../src/data/catalog.js');
    await loadCatalog();
    catalogRecord = findCatalogRecord('club', 'de-gladbach');
    assert.ok(catalogRecord, 'a real catalog record is loaded for Scenario B');
  });

  test.after(() => {
    // No process-global reset: the suite owns its provider; later files in
    // their own processes reconfigure from scratch.
  });

  test('Scenario A — closing the panel during a slow resolve keeps it closed', async () => {
    panel.hidden = true; // start closed
    const opening = overlays.openEvent('slow-1'); // production open → async path
    await wait(10); // the provider call is in flight (latency 100ms)
    assert.equal(provider.calls.getCalendarItemById, 1, 'the provider fallback was engaged');

    overlays.closePanel(); // the REAL UI transition cancels the pending resolution
    assert.equal(panel.hidden, true, 'the panel is closed by closePanel');

    await wait(150); // the provider answer arrives late
    assert.equal(panel.hidden, true, 'the panel REMAINS closed — the late result did not re-open it');
    void opening;
  });

  test('Scenario B — opening a catalog record during a slow resolve keeps the catalog active', async () => {
    panel.hidden = true;
    const opening = overlays.openEvent('slow-1'); // slow resolve in flight
    await wait(10);

    // The REAL transition with a REAL catalog record loaded above; the
    // production renderer writes its name to #panelTitle.
    overlays.openCatalogRecord('club', catalogRecord.id);
    assert.equal(panel.hidden, false, 'the catalog panel is open');
    assert.equal(title.textContent, catalogRecord.name,
      'the catalog record opened — #panelTitle holds the record name');
    const titleAfterCatalog = title.textContent;

    await wait(150); // the late event answer arrives
    assert.equal(panel.hidden, false, 'a panel is still shown (the catalog record)');
    assert.equal(title.textContent, titleAfterCatalog,
      'the late event answer did NOT overwrite #panelTitle — the catalog record stays active');
    assert.ok(!title.textContent.includes('Event slow-1'),
      'the stale event title never replaced the catalog record');
    void opening;
  });

  test('Scenario C1 — an ordinary open of an existing event works (provider fallback path)', async () => {
    panel.hidden = true;
    const callsBefore = provider.calls.getCalendarItemById;
    overlays.openEvent('fast-1');
    await wait(150); // resolves through the provider
    assert.equal(provider.calls.getCalendarItemById, callsBefore + 1, 'the by-id fallback was used');
    assert.equal(panel.hidden, false, 'the event panel opened');
    assert.ok(title.textContent.includes('Event fast-1'), 'the real renderer drew the event title');
  });

  test('Scenario C2 — a cached open never hits the provider', async () => {
    // fast-1 was ingested by the previous test's resolution → local hit.
    const callsBefore = provider.calls.getCalendarItemById;
    overlays.openEvent('fast-1');
    await wait(20);
    assert.equal(provider.calls.getCalendarItemById, callsBefore, 'no provider call for a cached item');
    assert.equal(panel.hidden, false, 'the panel opened from the local store');
    assert.ok(title.textContent.includes('Event fast-1'));
  });

  test('Scenario C3 — a new open after a cancellation works normally', async () => {
    panel.hidden = true;
    const opening = overlays.openEvent('slow-1'); // will be cancelled
    await wait(10);
    overlays.closePanel();
    await wait(150); // the cancelled resolution settles as a no-op
    void opening;

    overlays.openEvent('fresh-1'); // a NEW open after the cancellation
    await wait(150);
    assert.equal(panel.hidden, false, 'the new event opens normally');
    assert.ok(title.textContent.includes('Event fresh-1'), 'the fresh event is rendered');
  });

  test('the cancelled resolution never re-renders (renderer call isolation)', async () => {
    // slow-1 is CACHED by the previous tests (local-hit renders
    // synchronously), so this scenario uses a FRESH id — guaranteed to go
    // through the async provider fallback while closePanel fires mid-flight.
    panel.hidden = true;
    title.textContent = 'SENTINEL';
    const callsBefore = provider.calls.getCalendarItemById;
    const opening = overlays.openEvent('unseen-1'); // async path
    await wait(10);
    assert.equal(provider.calls.getCalendarItemById, callsBefore + 1,
      'the provider fallback was engaged (async path confirmed)');
    overlays.closePanel();
    await wait(150);
    assert.equal(title.textContent, 'SENTINEL',
      'the late renderer never ran — the sentinel text is intact');
    assert.equal(panel.hidden, true, 'the panel stayed closed');
    void opening;
  });
});
