// Application entry point: boot order is locale → Sports Registry
// (data/sports.json, MUST resolve before the store) → calendar data store
// (async provider load) → first render → deep link → async football
// catalog (search suggestions only).
import { setLocale, getLocaleCode } from './i18n/index.js';
import { loadCatalog } from './data/catalog.js';
import { loadSportsRegistry } from './data/sports-registry.js';
import { scaleZone } from './core/date-time.js';
import { renderSportFilters } from './features/filters.js';
import { renderCalendarHeader, renderCalendarView } from './features/calendar.js';
import { handleEventDeepLink, initControls } from './features/controls.js';
import { initSearch } from './features/search.js';
import { initEventHover } from './features/event-hover.js';
import { periodRange } from './features/selectors.js';
import { configureDataSource } from './data-access/data-source.js';
import { BOOTSTRAP_RANGE, setStoreItemsListener, store } from './data-access/store-instance.js';

export function renderApp() {
  renderCalendarHeader();
  renderSportFilters(renderApp);
  renderCalendarView(renderApp);
  ensureCurrentPeriod();
}

/**
 * Make sure the data store covers the range the active view needs. Views
 * always render synchronously from the store; this only triggers an async
 * load for ranges that are not covered yet (the demo bootstrap window
 * already covers the fixtures, so navigation within it loads nothing).
 */
async function ensureCurrentPeriod() {
  const [from, to] = periodRange();
  try {
    await store.ensureRange({ dateRange: { from, to }, displayTimeZone: scaleZone() });
  } catch (error) {
    console.error('Calendar period load failed', error);
  }
}

async function boot() {
  setLocale(getLocaleCode());
  initControls(renderApp);
  initSearch();
  initEventHover(); // delegated on #calendarContent — survives re-renders
  // Sports Registry FIRST (§P3 v1.1): load + validate data/sports.json
  // BEFORE the calendar store bootstraps, so item validation always sees
  // the FULL sport list (no four-sport window). A failed registry load is
  // a startup error: surface it and stop — never continue silently with
  // a partial sport list (spec §3.4).
  try {
    await loadSportsRegistry();
  } catch (error) {
    console.error('Sports registry load failed — startup aborted', error);
    showStartupError(error);
    return;
  }
  // Explicit dataset lifecycle (§P1): configure FIRST, then the store,
  // then bootstrap — the store can never bind a provider from a different
  // dataset configuration.
  configureDataSource({ dataset: 'demo' });
  // Late-arriving calendar data re-renders through the existing flow; the
  // listener survives store rebuilds.
  setStoreItemsListener(renderApp);
  try {
    await store.bootstrap({ dateRange: BOOTSTRAP_RANGE, displayTimeZone: scaleZone() });
  } catch (error) {
    // The store stays usable (empty) — the calendar must still render.
    console.error('Calendar data bootstrap failed', error);
  }
  renderApp();
  handleEventDeepLink();
  window.addEventListener('hashchange', handleEventDeepLink);
  loadCatalog().then(() => {
    // The catalog only powers search suggestions; no calendar data changes.
  });
}

/** Controlled startup failure surface (spec §3.4): a clear diagnostic
 *  message in the calendar area — same plain-error convention the app
 *  already uses for store failures (console + visible notice). */
function showStartupError(error) {
  const host = document.getElementById('calendarContent');
  if (host) {
    host.innerHTML = `<div class="ma-startup-error" role="alert">${escapeHtml(String(error?.message || error))}</div>`;
  }
}

// Escape helper stays local: main.js renders one diagnostic string.
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[ch]);
}

boot();
