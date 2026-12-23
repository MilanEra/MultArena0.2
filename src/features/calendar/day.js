// Day View — a true-to-time 24-hour timeline.
// Timed events are positioned by their real start/end instants against the
// actual extent of the local day in the single scale zone (23, 24 or 25
// hours on DST days), simultaneous events split into lanes, and multi-day
// or date-only events occupy a separate all-day band above.
// On narrow screens the timeline is replaced by a grouped vertical agenda.
import { sportStyleVars, sportMeta } from '../../data/sports-registry.js';
import { $, escapeHtml } from '../../core/dom.js';
import { state } from '../../core/state.js';
import {
  dateLabel, dayBounds, eventSort, eventTime, hourMarks, scaleZone
} from '../../core/date-time.js';
import { daySpan, layoutLanes } from '../../core/overlaps.js';
import { t, localizedField } from '../../i18n/index.js';
import { allDayEventsOnKey, eventsOnKey, isFiltered, visibleEvents } from '../selectors.js';
import { bindEventButtons } from './shared.js';
import { renderDayAgenda } from './agenda.js';

function blockHtml(event, span, lane, laneCount, conflicted) {
  const top = span.start * 100;
  const height = Math.max(span.end - span.start, 0.02) * 100;
  const left = lane / laneCount * 100;
  const width = 100 / laneCount;
  const edge = [];
  if (span.startsBefore) edge.push(t('common.continuesBefore'));
  if (span.continuesAfter) edge.push(t('common.continuesAfter'));
  return `
    <button class="ma-event ma-event--${event.sport} ${conflicted ? 'ma-event--conflict' : ''}" data-sport="${event.sport}"
      data-event="${event.id}" role="option"
      style="${sportStyleVars(sportMeta(event.sport))};top:${top.toFixed(3)}%;height:${height.toFixed(3)}%;left:calc(${left.toFixed(2)}% + 4px);width:calc(${width.toFixed(2)}% - 8px)"
      aria-label="${escapeHtml(localizedField(event, 'title'))}, ${escapeHtml(eventTime(event))}">
      <span class="ma-event__time">${escapeHtml(eventTime(event))} – ${escapeHtml(eventTime(event, 'end'))}</span>
      <span class="ma-event__title">${escapeHtml(localizedField(event, 'title'))}</span>
      ${edge.length ? `<span class="ma-event__edge">${edge.join(' · ')}</span>` : ''}
    </button>`;
}

export function renderDay() {
  const key = state.selectedDate;
  const source = visibleEvents();
  const zone = scaleZone();

  // Z1: a local date that does not exist in the scale zone (a dateline
  // jump skipped it) gets an explicit state, never a fictitious 24 hours.
  if (dayBounds(key, zone).lengthMs === 0) {
    $('#calendarContent').innerHTML = `
      <div class="ma-empty"><div class="ma-empty__glyph">Ø</div>
        <strong>${t('empty.voidDateTitle')}</strong>
        <p>${t('empty.voidDateBody', { zone })}</p></div>`;
    return;
  }

  const bounds = (dayKey) => dayBounds(dayKey, zone);
  const allDay = allDayEventsOnKey(key, source).sort(eventSort);
  const timedEvents = eventsOnKey(key, source).filter((event) => event.kind === 'timed');

  // Fractional spans against the real local day in the scale zone.
  const spans = timedEvents.map((event) => ({
    event,
    span: daySpan(event, key, bounds)
  })).filter((entry) => entry.span);

  const clusters = layoutLanes(spans.map(({ event, span }) => ({
    id: event.id, event, span, start: span.start, end: span.end
  })));
  const conflictedIds = new Set(clusters
    .filter((cluster) => cluster.items.length > 1)
    .flatMap((cluster) => cluster.items.map((entry) => entry.item.id)));

  const summary = [
    `<span class="ma-day-summary__item"><b>${timedEvents.length + allDay.length}</b> ${t('common.events').toLocaleLowerCase()}</span>`,
    allDay.length ? `<span class="ma-day-summary__item"><b>${allDay.length}</b> ${t('common.series').toLocaleLowerCase()}</span>` : '',
    conflictedIds.size
      ? `<span class="ma-day-summary__item"><b>${conflictedIds.size}</b> ${t('common.inConflicts').toLocaleLowerCase()}</span>` : ''
  ].join('');

  const chips = allDay.map((event) => `
    <button class="ma-series-bar ma-series-bar--${event.sport}" data-sport="${event.sport}" style="${sportStyleVars(sportMeta(event.sport))}" data-event="${event.id}"
      aria-label="${escapeHtml(localizedField(event, 'title'))}, ${escapeHtml(t('common.allDay'))}">
      <span class="ma-series-bar__title">${escapeHtml(localizedField(event, 'title'))}</span>
      <span class="ma-series-bar__range">${event.kind === 'tbc' ? escapeHtml(t('common.timeTbc')) : ''}</span>
    </button>`).join('');

  const blocks = clusters.map((cluster) => cluster.items.map((entry) =>
    blockHtml(entry.item.event, entry.item.span, entry.lane, entry.laneCount, conflictedIds.has(entry.item.id))
  ).join('')).join('');

  // True hour marks of this local day: 24 normally, 23 on spring-forward,
  // 25 on fall-back (the repeated hour carries its UTC offset).
  const marks = hourMarks(key, zone);
  const hours = marks.map((mark) =>
    `<span style="--y:${(mark.fraction * 100).toFixed(3)}%">${escapeHtml(mark.label)}</span>`).join('');

  const emptyBody = isFiltered()
    ? `<div class="ma-empty"><div class="ma-empty__glyph">Ø</div>
        <strong>${t('empty.filteredTitle')}</strong><p>${t('empty.filteredBody')}</p>
        <button class="ma-button" data-agenda-clear>${t('empty.clearFilters')}</button></div>`
    : allDay.length
      ? `<p class="ma-calendar-note">${t('empty.noTimed')}</p>`
      : `<div class="ma-empty"><div class="ma-empty__glyph">—</div>
          <strong>${t('empty.quietTitle')}</strong><p>${t('empty.quietBody')}</p></div>`;

  $('#calendarContent').innerHTML = `
    <div class="ma-day-summary">${summary}</div>
    ${chips ? `<div class="ma-allday"><span class="ma-allday__label">${t('common.allDayBand')}</span>${chips}</div>` : ''}
    <div class="ma-desktop-only">
      ${blocks
        ? `<div class="ma-day-scroll"><div class="ma-time-layout">
             <div class="ma-time-axis">${hours}</div>
             <div class="ma-time-grid ma-day-events">${blocks}</div>
           </div></div>`
        : emptyBody}
    </div>
    <div class="ma-mobile-only">
      <div class="ma-mobile-agenda-head">
        <h3>${escapeHtml(dateLabel(key))}</h3>
        <span>${timedEvents.length + allDay.length} ${t('common.events').toLowerCase()}</span>
      </div>
      <div id="dayMobileAgenda"></div>
    </div>`;

  bindEventButtons();

  if (blocks) {
    // Focus the viewport on the first event without hiding the night hours.
    const container = $('.ma-day-scroll');
    const firstTop = Math.min(...spans.map(({ span }) => span.start));
    container.scrollTop = Math.max(0, firstTop * container.scrollHeight - 32);
  }

  const mobileMount = $('#dayMobileAgenda');
  if (mobileMount) renderDayAgenda(key, mobileMount);
}
