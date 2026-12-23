// Global controls: view switching, period navigation, Today, timezone and
// language preferences, sports radar, keyboard shortcuts and deep links.
import { initTimezoneClock, refreshTimezoneClock } from './tz-clock.js';
import { state, savePreferences, VIEWS } from '../core/state.js';
import { $, $$ } from '../core/dom.js';
import { addDaysKey, dateKey, eventStartKey, parseDateKey } from '../core/date-time.js';
import { setLocale, t } from '../i18n/index.js';
import { closePanel, closeSettings, openEvent, openSettings, toast } from './overlays.js';
import { visibleEvents } from './selectors.js';

function changePeriod(delta, renderApp) {
  // Day and week navigation step Gregorian KEYS, not local Date objects:
  // in zones that skipped a calendar date, setDate stepping cannot cross
  // the gap (it normalizes forward and gets stuck) and would hide the
  // void date from the Day view.
  if (state.view === 'day') {
    state.selectedDate = addDaysKey(state.selectedDate, delta);
    state.cursor = parseDateKey(state.selectedDate);
  } else if (state.view === 'week') {
    state.selectedDate = addDaysKey(state.selectedDate, delta * 7);
    state.cursor = parseDateKey(state.selectedDate);
  } else if (state.view === 'year') {
    state.cursor = new Date(state.cursor.getFullYear() + delta, state.cursor.getMonth(), 1);
    state.selectedDate = dateKey(state.cursor);
  } else {
    state.cursor = new Date(state.cursor.getFullYear(), state.cursor.getMonth() + delta, 1);
    state.selectedDate = dateKey(state.cursor);
  }
  renderApp();
}

function goToday(renderApp) {
  state.cursor = new Date();
  state.selectedDate = dateKey(state.cursor);
  renderApp();
}

function populateRadar() {
  const source = visibleEvents();
  const cursorKey = dateKey(state.cursor);
  const upcoming = [...source].sort((a, b) =>
    eventStartKey(a).localeCompare(eventStartKey(b))).filter((event) =>
    eventStartKey(event) >= cursorKey).slice(0, 2);
  const items = [
    ...upcoming.map((event) => [t('radar.upcoming'), event.title]),
    [t('radar.note'), t('radar.noteText')],
    [t('radar.demoNote'), t('radar.demoText')]
  ];
  const content = [...items, ...items].map(([label, text]) =>
    `<span class="ma-radar__item"><i>${label}</i>${text}</span>`).join('');
  $('#radarTrack').innerHTML = content;
  const year = state.cursor.getFullYear();
  $('#radarSeason').textContent = `SEASON ${year} · DEMO`;
}

function updateTimezone(value, renderApp) {
  state.timezone = value;
  savePreferences();
  refreshTimezoneClock(); // HH:MM follows the new mode immediately
  renderApp();
}

export function initControls(renderApp) {
  populateRadar();
  initTimezoneClock(); // the HH:MM clock inside the TZ panel (one timer)

  $$('.ma-view-switcher button').forEach((button) => {
    button.addEventListener('click', () => {
      if (!VIEWS.includes(button.dataset.view)) return;
      state.view = button.dataset.view;
      renderApp();
    });
  });

  $('#prevPeriod').addEventListener('click', () => changePeriod(-1, renderApp));
  $('#nextPeriod').addEventListener('click', () => changePeriod(1, renderApp));
  $('#todayButton').addEventListener('click', () => goToday(renderApp));

  $('#timezoneMode').addEventListener('change', (event) => updateTimezone(event.target.value, renderApp));
  $('#settingsTimezone').addEventListener('change', (event) => updateTimezone(event.target.value, renderApp));

  $('#settingsButton').addEventListener('click', () => openSettings());
  $('#closeSettings').addEventListener('click', () => closeSettings());
  $('#settingsBackdrop').addEventListener('click', () => closeSettings());

  $('#languageMode').addEventListener('change', (event) => {
    setLocale(event.target.value);
    populateRadar();
    renderApp();
  });

  $$('.ma-nav-link[data-destination]').forEach((button) => {
    button.addEventListener('click', () => {
      const name = button.textContent.trim();
      toast(t('toast.comingSoon', { name }));
    });
  });

  $('#closePanel').addEventListener('click', () => closePanel());
  $('#closePanelSecondary').addEventListener('click', () => closePanel());
  $('#eventPanelBackdrop').addEventListener('click', () => closePanel());

  document.addEventListener('keydown', (event) => {
    const inField = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
    if (event.key === 'Escape') {
      closePanel();
      closeSettings();
    }
    if (event.key === '/' && !inField) {
      event.preventDefault();
      $('#globalSearch').focus();
    }
    if (!inField && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault();
      changePeriod(event.key === 'ArrowLeft' ? -1 : 1, renderApp);
    }
  });

  document.addEventListener('ma:refresh', () => renderApp());

}

/**
 * Open the event referenced by the location hash (`#event=…`). Called on
 * boot (after the data store is ready) and on every hashchange so a
 * deep link never races the initial data load. Unknown ids are NOT
 * filtered here — openEvent resolves them through the provider (or shows
 * the dedicated Not Found / Error states) via the event opener.
 */
export function handleEventDeepLink() {
  const hashEvent = location.hash.match(/event=([^&]+)/);
  if (!hashEvent) return;
  openEvent(decodeURIComponent(hashEvent[1]));
}
