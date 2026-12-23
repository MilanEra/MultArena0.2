// Week View — a Monday-first, true-to-time seven-column grid on desktop.
// Overlapping sessions split into lanes per day; multi-day series run in a
// shared all-day band. On narrow screens the week becomes a compact
// seven-day selector plus a vertical agenda of the selected day.
import { sportStyleVars, sportMeta } from '../../data/sports-registry.js';
import { $, escapeHtml } from '../../core/dom.js';
import { state } from '../../core/state.js';
import {
  dateKey, dayBounds, eventTime, hourMarks, localDateExists, scaleZone,
  weekKeysOf, weekdayLabels
} from '../../core/date-time.js';
import { daySpan, layoutLanes } from '../../core/overlaps.js';
import { t, localizedField } from '../../i18n/index.js';
import { eventsOnKey, visibleEvents } from '../selectors.js';
import { bindEventButtons, requestCalendarRender } from './shared.js';
import { renderDayAgenda } from './agenda.js';

function rangeLabel(startKey, endKey) {
  const parse = (key) => new Date(key + 'T00:00:00');
  const sameMonth = startKey.slice(0, 7) === endKey.slice(0, 7);
  const day = (key) => new Intl.DateTimeFormat('en-GB', { day: 'numeric' }).format(parse(key));
  const month = (key) => new Intl.DateTimeFormat('en-GB', { month: 'short' }).format(parse(key));
  if (startKey === endKey) return `${day(startKey)} ${month(startKey)}`;
  if (sameMonth) return `${day(startKey)}–${day(endKey)} ${month(startKey)}`;
  return `${day(startKey)} ${month(startKey)} – ${day(endKey)} ${month(endKey)}`;
}

/**
 * Pure range geometry for the all-day band (unit-tested directly).
 * Returns only series that actually intersect the displayed week, clamped
 * to its first and last day, in a normalized shape:
 *   { event, start, end, startKey, endKey } with 0 ≤ start ≤ end ≤ 6
 * as day indices inside the week.
 * - a series that ended before the week is excluded;
 * - a series that starts after the week is excluded;
 * - a series crossing either edge is clipped to the visible days;
 * - end values earlier than start are normalized to a single day.
 */
export function weekSeriesSpans(series, weekStartKey, weekEndKey, weekLength = 7) {
  return series
    .map((event) => {
      const startKey = event.start;
      const endKey = event.end && event.end >= event.start ? event.end : event.start;
      return { event, startKey, endKey };
    })
    .filter(({ startKey, endKey }) => startKey <= weekEndKey && endKey >= weekStartKey)
    .map(({ event, startKey, endKey }) => {
      const start = startKey <= weekStartKey ? 0 : daysBetween(weekStartKey, startKey);
      const end = endKey >= weekEndKey ? weekLength - 1 : daysBetween(weekStartKey, endKey);
      return { event, startKey, endKey, start, end: Math.max(end, start) };
    });
}

/** Whole days between two ISO date keys (b - a), both at local midnight. */
function daysBetween(fromKey, toKey) {
  const from = new Date(fromKey + 'T00:00:00');
  const to = new Date(toKey + 'T00:00:00');
  return Math.round((to - from) / 86400000);
}

/**
 * P2: inclusive day spans → half-open lane intervals. Copies only — the
 * stored spans stay inclusive for rendering. layoutLanes is half-open, so
 * two series SHARING a calendar date would otherwise be treated as merely
 * touching and could land in one lane, drawing on top of each other.
 * Adjacent series without a shared date may still share a lane.
 */
export const weekLaneSpans = (spans) => spans.map((span) => ({ ...span, end: span.end + 1 }));

function allDayBand(days, source) {
  const series = source.filter((event) => event.kind !== 'timed');
  // `days` are Gregorian keys — a timezone may have skipped one of them.
  const spans = weekSeriesSpans(series, days[0], days[6]);

  // Lane occupancy uses the half-open copies; every visual property below
  // comes from the original inclusive span (end − 1 restores it), so no
  // bar ever gains an extra day.
  const lanes = layoutLanes(weekLaneSpans(spans));
  const rows = lanes.map((cluster) => cluster.items.map((entry) => {
    const { event, start, startKey, endKey } = entry.item;
    const end = entry.item.end - 1; // half-open lane interval back to inclusive days
    return `
      <button class="ma-series-bar ma-series-bar--${event.sport}" data-sport="${event.sport}" data-event="${event.id}"
        style="${sportStyleVars(sportMeta(event.sport))};grid-column:${start + 1} / ${end + 2};grid-row:${entry.lane + 1}"
        role="option" aria-label="${escapeHtml(localizedField(event, 'title'))}">
        <span class="ma-series-bar__title">${escapeHtml(localizedField(event, 'title'))}</span>
        <span class="ma-series-bar__range">${escapeHtml(rangeLabel(startKey, endKey))}</span>
      </button>`;
  }).join(''));

  return lanes.length
    ? `<div class="ma-week-allday">
         <div class="ma-week-allday__label">${t('common.allDayBand')}</div>
         <div class="ma-week-allday__grid">${rows}</div>
       </div>`
    : '';
}

function dayColumnBlocks(key, source) {
  const zone = scaleZone();
  const bounds = (dayKey) => dayBounds(dayKey, zone);
  const events = eventsOnKey(key, source).filter((event) => event.kind === 'timed');
  const spans = events.map((event) => ({
    id: event.id, event,
    span: daySpan(event, key, bounds)
  })).filter((entry) => entry.span);

  const clusters = layoutLanes(spans.map(({ event, span }) => ({
    id: event.id, event, span, start: span.start, end: span.end
  })));
  const conflictedIds = new Set(clusters
    .filter((cluster) => cluster.items.length > 1)
    .flatMap((cluster) => cluster.items.map((entry) => entry.item.id)));

  return clusters.map((cluster) => cluster.items.map((entry) => {
    const { event, span } = entry.item;
    const top = span.start * 100;
    const height = Math.max(span.end - span.start, 0.02) * 100;
    const left = entry.lane / entry.laneCount * 100;
    const width = 100 / entry.laneCount;
    const edge = [];
    if (span.startsBefore) edge.push(t('common.continuesBefore'));
    if (span.continuesAfter) edge.push(t('common.continuesAfter'));
    return `
      <button class="ma-event ma-event--${event.sport} ${conflictedIds.has(event.id) ? 'ma-event--conflict' : ''}" data-sport="${event.sport}"
        data-event="${event.id}" role="option"
        style="${sportStyleVars(sportMeta(event.sport))};top:${top.toFixed(3)}%;height:${height.toFixed(3)}%;left:calc(${left.toFixed(2)}% + 3px);width:calc(${width.toFixed(2)}% - 6px)"
        aria-label="${escapeHtml(localizedField(event, 'title'))}, ${escapeHtml(eventTime(event, 'start', zone))}">
        <span class="ma-event__time">${escapeHtml(eventTime(event, 'start', zone))}</span>
        <span class="ma-event__title">${escapeHtml(localizedField(event, 'title'))}</span>
        ${edge.length ? `<span class="ma-event__edge">${edge.join(' · ')}</span>` : ''}
      </button>`;
  }).join('')).join('');
}

export function renderWeek() {
  // Gregorian keys: the week grid stays continuous even when the scale
  // zone skipped a calendar date (that key renders as a void column).
  const days = weekKeysOf(state.selectedDate);
  const source = visibleEvents();
  const weekNames = weekdayLabels();
  const todayKey = dateKey(new Date());
  const zone = scaleZone();

  const heads = days.map((key, index) => {
    const dayEvents = eventsOnKey(key, source);
    const dots = [...new Set(dayEvents.map((event) => event.sport))]
      .map((sport) => `<i data-sport="${sport}" style="${sportStyleVars(sportMeta(sport))}"></i>`).join('');
    const classes = [
      'ma-week-day',
      (index >= 5) ? 'ma-week-day--weekend' : '',
      !localDateExists(key, zone) ? 'ma-week-day--void' : '',
      key === state.selectedDate ? 'ma-week-day--selected' : ''
    ].filter(Boolean).join(' ');
    return `
      <div class="${classes}" ${key === todayKey ? 'aria-current="date"' : ''}
        ${classes.includes('--void') ? `title="${escapeHtml(t('common.voidDate'))}"` : ''}>
        <div class="ma-week-day__head">
          <span class="ma-week-day__name">${escapeHtml(weekNames[index])}</span>
          <span class="ma-week-day__date">${Number(key.slice(8))}</span>
          <span class="ma-week-day__sport-dots">${dots}</span>
        </div>
      </div>`;
  }).join('');

  // Hour axis and per-column hour count follow the real local day in the
  // scale zone: 24 marks normally, 23 on spring-forward, 25 on fall-back.
  const axisMarks = hourMarks(days[0], zone);
  const hours = axisMarks.map((mark) => `<span>${escapeHtml(mark.label)}</span>`).join('');

  const columns = days.map((key, index) => {
    const dayHours = hourMarks(key, zone).length;
    if (dayHours === 0) {
      // Z1: this local date does not exist in the scale zone — a hatched
      // empty column, never a fictitious 24-hour grid.
      return `
    <div class="ma-week-day ${index >= 5 ? 'ma-week-day--weekend' : ''} ma-week-day--void">
      <div class="ma-week-day__body ma-week-day__body--void" title="${escapeHtml(t('common.voidDate'))}"></div>
    </div>`;
    }
    return `
    <div class="ma-week-day ${index >= 5 ? 'ma-week-day--weekend' : ''}">
      <div class="ma-week-day__body" style="--hours:${dayHours}">${dayColumnBlocks(key, source)}</div>
    </div>`;
  }).join('');

  const mobileChips = days.map((key, index) => {
    const count = eventsOnKey(key, source).length;
    return `
      <button class="ma-day-selector__day" data-day="${key}" aria-pressed="${key === state.selectedDate}">
        <span>${escapeHtml(weekNames[index].slice(0, 3))}</span><b>${Number(key.slice(8))}</b>
        <span class="ma-day-selector__count">${count || '·'}</span>
      </button>`;
  }).join('');

  $('#calendarContent').innerHTML = `
    <div class="ma-desktop-week">
      ${allDayBand(days, source)}
      <div class="ma-week-head-grid"><div class="ma-week-head-spacer"></div>${heads}</div>
      <div class="ma-week-grid">
        <div class="ma-time-axis ma-week-axis">${hours}</div>
        ${columns}
      </div>
    </div>
    <div class="ma-mobile-only">
      <div class="ma-day-selector">${mobileChips}</div>
      <div class="ma-mobile-agenda-head">
        <h3 id="weekMobileTitle"></h3><span id="weekMobileCount"></span>
      </div>
      <div id="weekMobileAgenda"></div>
    </div>`;

  bindEventButtons();

  $('#calendarContent').querySelectorAll('.ma-day-selector__day').forEach((button) => {
    button.addEventListener('click', () => {
      state.selectedDate = button.dataset.day;
      state.cursor = new Date(state.selectedDate + 'T00:00:00');
      requestCalendarRender();
    });
  });

  const selectedEvents = eventsOnKey(state.selectedDate, source);
  const locale = document.documentElement.lang === 'ru' ? 'ru-RU' : 'en-GB';
  $('#weekMobileTitle').textContent = new Intl.DateTimeFormat(locale,
    { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(state.selectedDate + 'T00:00:00'));
  $('#weekMobileCount').textContent = `${selectedEvents.length} ${t('common.events').toLowerCase()}`;
  renderDayAgenda(state.selectedDate, $('#weekMobileAgenda'));
}
