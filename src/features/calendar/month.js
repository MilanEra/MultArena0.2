// Month View — a Monday-first calendar grid.
// Multi-day series run as continuous bars in per-series lanes across the
// cells; each day keeps an event count, up to two pills and a "+N more"
// overflow that leads to the selected-day agenda below the grid.
import { sportStyleVars, sportMeta } from '../../data/sports-registry.js';
import { $, escapeHtml } from '../../core/dom.js';
import { state } from '../../core/state.js';
import {
  dateKey, dateLabel, eventSort, eventTime, localDateExists, monthGridKeys,
  parseDateKey, scaleZone, weekdayLabels
} from '../../core/date-time.js';
import { t, sportLabel, localizedField } from '../../i18n/index.js';
import { eventsOnKey, isFiltered, visibleEvents } from '../selectors.js';
import { bindEventButtons, requestCalendarRender } from './shared.js';
import { renderDayAgenda } from './agenda.js';

const VISIBLE_PILLS = 2;
const VISIBLE_LANES = 3;

function seriesLanes(year, month, source) {
  // Stable per-series lane across the whole month: greedy assignment over
  // the series date ranges, mirroring the overlap geometry in Week/Day.
  const monthStart = `${year}-${String(month + 1).padStart(2, '0')}-01`;
  const monthEnd = dateKey(new Date(year, month + 1, 0));
  const running = source
    .filter((event) => event.kind === 'multi' && event.start <= monthEnd && event.end >= monthStart)
    .sort((a, b) => a.start.localeCompare(b.start) || b.end.localeCompare(a.end));
  const laneEnds = [];
  return running.map((event) => {
    let lane = laneEnds.findIndex((end) => end < event.start);
    if (lane === -1) lane = laneEnds.length;
    laneEnds[lane] = event.end;
    return { event, lane };
  });
}

export function renderMonth() {
  const year = state.cursor.getFullYear();
  const month = state.cursor.getMonth();
  // Gregorian keys keep the grid continuous: a date the scale zone skipped
  // still has its cell, marked as nonexistent (Z1).
  const keys = monthGridKeys(year, month);
  const monthPrefix = `${year}-${String(month + 1).padStart(2, '0')}-`;
  const source = visibleEvents();
  const lanes = seriesLanes(year, month, source);
  const todayKey = dateKey(new Date());

  const headings = weekdayLabels().map((label, index) =>
    `<span class="${index >= 5 ? 'ma-weekend' : ''}">${escapeHtml(label)}</span>`).join('');

  const cells = keys.map((key, index) => {
    const inMonth = key.startsWith(monthPrefix);
    // Z1: keep the Gregorian number for a continuous grid, but mark dates
    // that do not exist as local dates in the scale zone.
    const voidDay = inMonth && !localDateExists(key, scaleZone());
    const dayEvents = eventsOnKey(key, source);
    const n = dayEvents.length;

    const classes = [
      'ma-month-cell',
      inMonth ? '' : 'ma-month-cell--outside',
      voidDay ? 'ma-month-cell--void' : '',
      index % 7 >= 5 && inMonth ? 'ma-month-cell--weekend' : '',
      key === state.selectedDate && inMonth ? 'ma-month-cell--selected' : '',
      key === todayKey ? 'ma-month-cell--today' : ''
    ].filter(Boolean).join(' ');

    // One lane row per occupied lane; bars connect across cells because the
    // lane area renders edge-to-edge (no cell padding, see app.css).
    const lanesOnDay = inMonth ? lanes.filter(({ event }) => event.start <= key && event.end >= key) : [];
    const lanesCount = Math.min(VISIBLE_LANES, lanesOnDay.length ? Math.max(...lanesOnDay.map(({ lane }) => lane + 1)) : 0);
    const segments = Array.from({ length: lanesCount }, (_, laneIndex) => {
      const found = lanesOnDay.find(({ lane }) => lane === laneIndex);
      if (!found) return '<div class="ma-lane-row"></div>';
      const { event } = found;
      const shape = [];
      if (event.start === key) shape.push('start');
      if (event.end === key) shape.push('end');
      const label = event.start === key
        ? `<span class="ma-series-seg__title">${escapeHtml(localizedField(event, 'title'))}</span>` +
          `<span class="ma-series-seg__range">${escapeHtml(rangeShort(event))}</span>`
        : '';
      return `<div class="ma-lane-row"><button class="ma-series-seg ${shape.map((s) => `ma-series-seg--${s}`).join(' ')} ma-series-seg--${event.sport}" data-sport="${event.sport}" style="${sportStyleVars(sportMeta(event.sport))}"
        data-event="${event.id}" title="${escapeHtml(localizedField(event, 'title'))}"
        aria-label="${escapeHtml(localizedField(event, 'title'))}">${label}</button></div>`;
    }).join('');

    const pillsSource = inMonth ? dayEvents.filter((event) => event.kind !== 'multi') : [];
    const sorted = [...pillsSource].sort(eventSort);
    const pills = sorted.slice(0, VISIBLE_PILLS).map((event) => `
      <button class="ma-month-pill ${event.kind === 'tbc' ? 'ma-month-pill--tbc' : ''}" data-event="${event.id}"
        data-sport="${event.sport}" style="${sportStyleVars(sportMeta(event.sport))}"
        title="${escapeHtml(localizedField(event, 'title'))}">
        <i data-sport="${event.sport}"></i>
        ${event.kind === 'timed' ? `<time>${escapeHtml(eventTime(event))}</time>` : `<time>${escapeHtml(t('common.timeTbcShort'))}</time>`}
        <span>${escapeHtml(localizedField(event, 'title'))}</span>
      </button>`).join('');
    const more = sorted.length > VISIBLE_PILLS
      ? `<button class="ma-month-more" data-day="${key}">${t('common.more', { count: sorted.length - VISIBLE_PILLS })}</button>`
      : '';

    return `
      <div class="${classes}" data-day="${key}" ${inMonth && !voidDay ? 'tabindex="0" role="button"' : ''}
        title="${voidDay ? escapeHtml(t('common.voidDate')) : ''}"
        aria-label="${escapeHtml(dateLabel(key, { weekday: 'long', day: 'numeric', month: 'long' }))}${voidDay ? `. ${t('common.voidDate')}` : ''}${n ? `, ${n} ${t('common.events').toLowerCase()}` : ''}">
        <div class="ma-month-cell__top">
          <span class="ma-month-cell__date">${Number(key.slice(8))}</span>
          ${n ? `<span class="ma-month-cell__count ${n >= 5 ? 'ma-month-cell__count--hot' : ''}">${n}</span>` : ''}
        </div>
        ${lanesCount ? `<div class="ma-month-lanes" style="--lanes:${lanesCount}">${segments}</div>` : ''}
        ${(pills || more) ? `<div class="ma-month-cell__items">${pills}${more}</div>` : ''}
      </div>`;
  }).join('');

  $('#calendarContent').innerHTML = `
    <div class="ma-month-weekdays">${headings}</div>
    <div class="ma-month-grid">${cells}</div>
    ${isFiltered() && !visibleEvents().length
      ? `<div class="ma-empty"><div class="ma-empty__glyph">Ø</div><strong>${t('empty.filteredTitle')}</strong><p>${t('empty.filteredBody')}</p></div>`
      : ''}
    <div class="ma-month-day-agenda">
      <div class="ma-mobile-agenda-head" id="monthAgendaHead"></div>
      <div id="monthDayAgenda"></div>
    </div>`;

  bindEventButtons();

  $('#calendarContent').querySelectorAll('.ma-month-cell[data-day]').forEach((cell) => {
    // Outside-month and nonexistent (Z1) cells stay inert.
    if (cell.classList.contains('ma-month-cell--outside') || cell.classList.contains('ma-month-cell--void')) return;
    const select = () => {
      state.selectedDate = cell.dataset.day;
      state.cursor = parseDateKey(cell.dataset.day);
      requestCalendarRender();
    };
    cell.addEventListener('click', (event) => {
      if (event.target.closest('.ma-month-pill, .ma-month-more, .ma-series-seg')) return;
      select();
    });
    cell.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        select();
      }
    });
  });

  $('#calendarContent').querySelectorAll('.ma-month-more').forEach((button) => {
    button.addEventListener('click', () => {
      state.selectedDate = button.dataset.day;
      state.cursor = parseDateKey(button.dataset.day);
      requestCalendarRender();
      $('#monthDayAgenda').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
  });

  const locale = document.documentElement.lang === 'ru' ? 'ru-RU' : 'en-GB';
  $('#monthAgendaHead').innerHTML = `
    <h3>${escapeHtml(new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' }).format(parseDateKey(state.selectedDate)))}</h3>
    <span>${eventsOnKey(state.selectedDate).length} ${t('common.events').toLowerCase()}</span>`;
  renderDayAgenda(state.selectedDate, $('#monthDayAgenda'));
}

function rangeShort(event) {
  const fmt = (key) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(new Date(key + 'T00:00:00'));
  return event.start === event.end ? fmt(event.start) : `${fmt(event.start)}–${fmt(event.end).replace(/ \w+$/, '')}`;
}
