// Event selection: sport filters and period queries.
// The same selectors feed all four scales so the numbers always reconcile.
import { state } from '../core/state.js';
import {
  addDaysKey, eventEndKey, eventStartKey, timed, weekKeysOf
} from '../core/date-time.js';
import { store } from '../data-access/store-instance.js';

/**
 * Unified async resolution by ID (§P5): store first, provider fallback for
 * events outside loaded ranges. Not Found (null) and Provider Error
 * (throw) are distinct. Returns the projected Calendar View Model.
 */
export function resolveCalendarItemById(id, options) {
  return store.resolveCalendarItemById(id, options);
}

/**
 * Every loaded normalized CalendarItem, unfiltered — the store-backed
 * replacement of the former direct EVENTS import. Selectors are the ONLY
 * seam between the calendar views and the data-access layer.
 */
export function allItems() {
  return store.getItems();
}

/** Deep-link / panel lookup by stable id. */
export function findItemById(id) {
  return store.getItemById(id);
}

export function eventMatches(event) {
  return !state.sports.size || state.sports.has(event.sport);
}

export function visibleEvents() {
  return allItems().filter(eventMatches);
}

/** All visible events touching a calendar date key (any kind). */
export function eventsOnKey(key, source = visibleEvents()) {
  return source.filter((event) => {
    const start = eventStartKey(event); // computed once per event per pass
    const end = eventEndKey(event);
    return start != null && end != null && start <= key && end >= key;
  });
}

/** All visible events whose date ranges intersect [start, end] keys. */
export function eventsInRange(start, end, source = visibleEvents()) {
  return source.filter((event) => {
    const startKey = eventStartKey(event);
    const endKey = eventEndKey(event);
    return startKey != null && endKey != null && startKey <= end && endKey >= start;
  });
}

/** Date-only and time-TBC events — the all-day band population. */
export function allDayEventsOnKey(key, source = visibleEvents()) {
  return eventsOnKey(key, source).filter((event) => !timed(event));
}

/** The date-key range the current view is responsible for. */
export function periodRange() {
  const year = state.cursor.getFullYear();
  const month = state.cursor.getMonth();
  if (state.view === 'year') return [`${year}-01-01`, `${year}-12-31`];
  if (state.view === 'week') {
    const keys = weekKeysOf(state.selectedDate);
    return [keys[0], keys[6]];
  }
  if (state.view === 'day') return [state.selectedDate, state.selectedDate];
  const pad = (value) => String(value).padStart(2, '0');
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return [`${year}-${pad(month + 1)}-01`, `${year}-${pad(month + 1)}-${pad(daysInMonth)}`];
}

/** True when the current sport filter excludes everything in a period. */
export function isFiltered() {
  return state.sports.size > 0;
}

/**
 * Event Overlap classification, now backed by the NORMALIZED MODEL
 * (Scalable Architecture Foundation v1): a confirmed competition series is
 * a CalendarItem with entityType 'competition_edition'. The former
 * `kind === 'multi'` rule was the demo-era approximation of exactly this;
 * legacy records without entityType are never series.
 */
export const isSeriesForEventOverlap = (event) => event?.entityType === 'competition_edition';

/**
 * Event Overlap: other CONFIRMED SERIES whose inclusive date-only ranges
 * intersect the selected series. A non-series (match, session, TBC) never
 * has Event Overlap, and ordinary matches of one day are never listed as
 * tournaments. Date-only keys only — no absolute intervals, no viewer
 * timezone involved.
 */
export function overlappingSeries(event, source = visibleEvents()) {
  if (!isSeriesForEventOverlap(event)) return [];
  const from = eventStartKey(event);
  const to = eventEndKey(event);
  return source.filter((other) => other.id !== event.id &&
    isSeriesForEventOverlap(other) &&
    eventStartKey(other) <= to && from <= eventEndKey(other));
}

/**
 * Busy Day (B1): the number of CALENDAR EVENTS on a date — every event
 * counts, no deduplication by competition. For a series the busiest day of
 * its range is reported.
 */
export function busyDayCount(event, source = visibleEvents()) {
  if (isSeriesForEventOverlap(event)) {
    let busiest = 0;
    for (let key = eventStartKey(event); key <= eventEndKey(event); key = addDaysKey(key, 1)) {
      busiest = Math.max(busiest, eventsOnKey(key, source).length);
    }
    return busiest;
  }
  return eventsOnKey(eventStartKey(event), source).length;
}
