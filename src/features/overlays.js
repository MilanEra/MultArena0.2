// Overlays: the event details panel, catalog record panel, display settings
// and toast notifications. No live states, no scores — trust and accuracy
// mean demo events are always labelled as such.
import { createEventOpener } from './event-opener.js';
import { allItems, findItemById, resolveCalendarItemById } from './selectors.js';
import { sportStyleVars, sportLabel as registrySportLabel, isRegisteredSport } from '../data/sports-registry.js';
import { catalogState, findCatalogRecord } from '../data/catalog.js';
import { state } from '../core/state.js';
import { $, escapeHtml } from '../core/dom.js';
import {
  durationLabel, durationMinutes, eventTime,
  spanLabel, timed, timeTbc, venueTime, venueZone, zoneFor
} from '../core/date-time.js';
import { conflictingTimes } from '../core/overlaps.js';
import { busyDayCount, overlappingSeries } from './selectors.js';
import { t, localizedField } from '../i18n/index.js';

let toastTimer;
let lastFocused = null;

export function toast(message) {
  const element = $('#toast');
  element.textContent = message;
  element.classList.add('ma-toast--show');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => element.classList.remove('ma-toast--show'), 2400);
}

function showPanel() {
  lastFocused = document.activeElement;
  $('#eventPanel').hidden = false;
  $('#eventPanelBackdrop').hidden = false;
  $('#closePanel').focus();
}

export function closePanel() {
  // The user deliberately ended the event-open flow: any still-pending
  // async resolution must not re-open the panel with its late result
  // (1.1.1 §P4A). The opening of a CATALOG record cancels too (§P4B) —
  // see openCatalogRecord.
  eventOpener.cancelPending();
  $('#eventPanel').hidden = true;
  $('#eventPanelBackdrop').hidden = true;
  if (lastFocused && lastFocused.isConnected) lastFocused.focus();
}

function trapFocus(event) {
  if (event.key !== 'Tab' || $('#eventPanel').hidden) return;
  const focusables = $('#eventPanel').querySelectorAll('button, [href], select, input, [tabindex]:not([tabindex="-1"])');
  if (!focusables.length) return;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

if (typeof document !== 'undefined') document.addEventListener('keydown', trapFocus);

function kindLabel(event) {
  return timed(event) ? t('modal.timedEvent') : timeTbc(event) ? t('modal.tbcEvent') : t('modal.multiDayWindow');
}

function eventPanelBody(event) {
  const sport = isRegisteredSport(event.sport) ? event.sport : null;
  $('#panelSport').innerHTML = sport
    ? `<i class="ma-event__sport-dot" data-sport="${sport}" style="${sportStyleVars(sport)}"></i>${escapeHtml(registrySportLabel(sport))} · ${escapeHtml(event.tier || '')}`
    : '';
  $('#panelKicker').textContent = `${t('modal.demoEvent')} · ${kindLabel(event)}`;
  $('#panelTitle').textContent = localizedField(event, 'title');
  $('#panelDescription').textContent = localizedField(event, 'description');

  // The calendar scale always uses one zone; venue time is extra detail
  // information and never changes the event's position on the scale.
  // In "event" mode the panel simply leads with the venue time.
  const eventMode = state.timezone === 'event';
  const schedule = timed(event)
    ? `${spanLabel(event)} · ${eventTime(event)}–${eventTime(event, 'end')} (${durationLabel(durationMinutes(event))}, ${zoneFor()})`
    : spanLabel(event);
  const venueSchedule = timed(event)
    ? `${venueTime(event)}–${venueTime(event, 'end')} (${venueZone(event)})`
    : '—';

  $('#panelMeta').innerHTML = `
    <div class="ma-meta-cell"><span>${t('modal.schedule')}</span><strong>${escapeHtml(eventMode ? venueSchedule : schedule)}</strong></div>
    ${eventMode && timed(event) ? `<div class="ma-meta-cell"><span>${t('modal.calendarTime')}</span><strong>${escapeHtml(schedule)}</strong></div>` : ''}
    <div class="ma-meta-cell"><span>${t('modal.venueLocalTime')}</span><strong>${escapeHtml(venueSchedule)}</strong></div>
    <div class="ma-meta-cell"><span>${t('modal.location')}</span><strong>${escapeHtml(event.location)}</strong></div>
    <div class="ma-meta-cell"><span>${t('modal.venue')}</span><strong>${escapeHtml(event.venue)}</strong></div>
    <div class="ma-meta-cell"><span>${t('modal.venueTimezone')}</span><strong>${escapeHtml(event.tz)}</strong></div>`;

  // P3: three INDEPENDENT blocks — series periods, precise time overlaps and
  // calendar density are never merged into one list of "overlaps".
  const source = allItems();
  const series = overlappingSeries(event, source);
  const conflicts = conflictingTimes(event, source);
  const busy = busyDayCount(event, source);
  const names = (list) => list.slice(0, 4).map((item) => escapeHtml(localizedField(item, 'title'))).join(', ');

  // Event Overlap — confirmed series only; matches of one day never appear here.
  const overlapBlock = series.length
    ? `<p>${t('modal.activeDuring', { count: series.length })} ${names(series)}.</p>`
    : `<p>${t('modal.overlapNone')}</p>`;

  // Time Conflict — precise absolute instants, half-open intervals.
  const conflictBlock = !timed(event)
    ? `<p>${t('modal.noPreciseTime')}</p>`
    : conflicts.length
      ? `<p>${t('modal.timeConflicts', { count: conflicts.length })} ${names(conflicts)}.</p>`
      : `<p>${t('modal.timeConflictNone')}</p>`;

  // Busy Day — calendar density, B1, never deduplicated.
  const busyBlock = `<p>${event.kind === 'multi'
    ? t('modal.busyDayPeak', { count: busy })
    : t('modal.busyDayValue', { count: busy })}</p>`;

  $('#panelOverlap').innerHTML = `
    <h3>${t('modal.overlapTitle')}</h3>${overlapBlock}
    <h3>${t('modal.timeConflictTitle')}</h3>${conflictBlock}
    <h3>${t('modal.busyDayTitle')}</h3>${busyBlock}`;

  $('#copyEventLink').hidden = false;
  $('#copyEventLink').onclick = async () => {
    const url = `${location.origin}${location.pathname}#event=${encodeURIComponent(event.id)}`;
    try {
      await navigator.clipboard.writeText(url);
      toast(t('toast.linkCopied'));
    } catch {
      toast(t('toast.clipboardUnavailable'));
    }
  };
}

function catalogPanelBody(kind, id) {
  const record = findCatalogRecord(kind, id);
  if (!record) {
    closePanel();
    toast(t('toast.recordUnavailable'));
    return;
  }
  const isClub = kind === 'club';
  $('#panelSport').innerHTML = `<i class="ma-event__sport-dot" data-sport="football"></i>${isClub ? t('catalog.club') : t('catalog.competition')}`;
  $('#panelKicker').textContent = `${t('catalog.kicker')} · ${t('catalog.verified')}`;
  $('#panelTitle').textContent = record.name;
  $('#panelDescription').textContent = isClub ? t('catalog.clubNote') : t('catalog.competitionNote');

  if (isClub) {
    const league = catalogState().competitions.find((item) => item.id === record.primaryLeagueId);
    $('#panelMeta').innerHTML = `
      <div class="ma-meta-cell"><span>${t('catalog.country')}</span><strong>${escapeHtml(record.countryName)}</strong></div>
      <div class="ma-meta-cell"><span>${t('catalog.league')}</span><strong>${escapeHtml(league ? league.name : record.primaryLeagueId)}</strong></div>
      <div class="ma-meta-cell"><span>${t('catalog.catalogId')}</span><strong>${escapeHtml(record.id)}</strong></div>`;
  } else {
    $('#panelMeta').innerHTML = `
      <div class="ma-meta-cell"><span>${t('catalog.country')}</span><strong>${escapeHtml(record.countryName)}</strong></div>
      <div class="ma-meta-cell"><span>${t('catalog.type')}</span><strong>${escapeHtml(record.competitionType)}</strong></div>
      <div class="ma-meta-cell"><span>${t('catalog.catalogId')}</span><strong>${escapeHtml(record.id)}</strong></div>`;
  }
  $('#panelOverlap').innerHTML = `<h3>${t('catalog.fixtures')}</h3><p>${t('catalog.noFixtures')}</p>`;
  $('#copyEventLink').hidden = true;
}

// Panel bodies for the two async failure states — Not Found and Provider
// Error are NEVER conflated (§P5).
function eventNotFoundBody(eventId) {
  $('#panelSport').innerHTML = '';
  $('#panelKicker').textContent = '';
  $('#panelTitle').textContent = t('event.notFound');
  $('#panelDescription').textContent = t('event.notFoundDescription');
  $('#panelMeta').innerHTML =
    `<div class="ma-meta-cell"><span>${t('catalog.catalogId')}</span><strong>${escapeHtml(eventId)}</strong></div>`;
  $('#panelOverlap').innerHTML = '';
  $('#copyEventLink').hidden = true;
}

function eventLoadErrorBody() {
  $('#panelSport').innerHTML = '';
  $('#panelKicker').textContent = '';
  $('#panelTitle').textContent = t('event.loadError');
  $('#panelDescription').textContent = t('event.loadErrorDescription');
  $('#panelMeta').innerHTML = '';
  $('#panelOverlap').innerHTML = '';
  $('#copyEventLink').hidden = true;
}

// The single mechanism that turns an event id into an open panel: local
// store first, provider resolution for events outside loaded ranges, with
// a stale-resolution guard.
const eventOpener = createEventOpener({
  findItem: findItemById,
  resolveItem: (id) => resolveCalendarItemById(id),
  renderItem: eventPanelBody,
  show: showPanel,
  renderNotFound: eventNotFoundBody,
  renderLoadError: eventLoadErrorBody
});

export function openEvent(eventId) {
  eventOpener.open(eventId);
}

export function openCatalogRecord(kind, id) {
  // Replacing the event-open flow with a catalog record: a pending event
  // resolution must not hijack the panel afterwards (1.1.1 §P4B).
  eventOpener.cancelPending();
  catalogPanelBody(kind, id);
  showPanel();
}

export function openSettings() {
  lastFocused = document.activeElement;
  $('#settingsPanel').hidden = false;
  $('#settingsBackdrop').hidden = false;
  $('#settingsTimezone').value = state.timezone;
  $('#timezoneMode').value = state.timezone;
  $('#languageMode').value = document.documentElement.lang || 'en';
  $('#closeSettings').focus();
}

export function closeSettings() {
  $('#settingsPanel').hidden = true;
  $('#settingsBackdrop').hidden = true;
  if (lastFocused && lastFocused.isConnected) lastFocused.focus();
}
