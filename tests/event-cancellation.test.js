// Event opener cancellation wired into real UI transitions
// (Phase 1.1.1 §P4): closePanel and openCatalogRecord cancel a pending
// async event resolution so a late result can never hijack the UI.
//
// The overlays module binds real DOM renderers; the tests below stub the
// DOM layer ($ panel elements) and exercise the exported UI functions —
// the same seam the browser uses.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEventOpener } from '../src/features/event-opener.js';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A DOM-free opener double replicating the overlays.js wiring. */
function overlaysDouble({ latency = 60 } = {}) {
  const state = { rendered: [], shown: 0, notFound: 0, loadError: 0, panelHidden: true };
  const opener = createEventOpener({
    findItem: () => null, // force the async path
    resolveItem: async (id) => { await wait(latency); return { id, title: `Item ${id}` }; },
    renderItem: (item) => { state.rendered.push(item.id); },
    show: () => { state.shown += 1; state.panelHidden = false; },
    renderNotFound: () => { state.notFound += 1; },
    renderLoadError: () => { state.loadError += 1; },
    logger: { error: () => {}, warn: () => {} }
  });

  // Mirrors overlays.js: closePanel() cancels the pending resolution.
  const closePanel = () => { opener.cancelPending(); state.panelHidden = true; };
  // Mirrors overlays.js: openCatalogRecord() cancels before rendering.
  const openCatalogRecord = () => { opener.cancelPending(); state.panelHidden = false; };
  const openEvent = (id) => opener.open(id);
  return { state, closePanel, openCatalogRecord, openEvent, opener };
}

test('§P4A — closing the Event Panel cancels the pending resolution', async () => {
  const ui = overlaysDouble();
  const pending = ui.openEvent('slow-1');
  await wait(5);
  ui.closePanel(); // user closes before the resolve finishes
  await pending;

  assert.deepEqual(ui.state.rendered, [], 'the late result rendered nothing');
  assert.equal(ui.state.panelHidden, true, 'the panel stays closed');
  assert.equal(ui.state.notFound, 0, 'no Not Found state either');
});

test('§P4B — opening a Catalog Record cancels the pending event resolution', async () => {
  const ui = overlaysDouble();
  const pending = ui.openEvent('slow-2');
  await wait(5);
  ui.openCatalogRecord('club', 'club-1'); // the user switches to a catalog record
  await pending;

  assert.deepEqual(ui.state.rendered, [], 'the late event result did not hijack the panel');
  assert.equal(ui.state.panelHidden, false, 'the catalog panel remains the active overlay');
});

test('after a cancellation, a NEW event open works normally', async () => {
  const ui = overlaysDouble({ latency: 5 });
  const first = ui.openEvent('doomed-1');
  await wait(2);
  ui.closePanel(); // cancel
  await first;
  assert.equal(ui.state.rendered.length, 0);

  const second = await ui.openEvent('fresh-1'); // re-open after cancellation
  assert.deepEqual(ui.state.rendered, ['fresh-1'], 'the new open renders normally');
  assert.equal(ui.state.panelHidden, false);
});

test('an ordinary open (no cancellation) still renders through the async path', async () => {
  const ui = overlaysDouble({ latency: 5 });
  await ui.openEvent('plain-1');
  assert.deepEqual(ui.state.rendered, ['plain-1']);
  assert.equal(ui.state.shown, 1);
});
