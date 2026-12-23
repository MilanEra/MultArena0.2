// Calendar orchestration: period header, view dispatch and shared legend.
import { state } from '../core/state.js';
import { $ } from '../core/dom.js';
import { dateKey, dateLabel, monthLabel, weekKeysOf } from '../core/date-time.js';
import { t, getIntlLocale } from '../i18n/index.js';
import { eventsInRange, eventsOnKey, visibleEvents } from './selectors.js';
import { setCalendarRender } from './calendar/shared.js';
import { renderDay } from './calendar/day.js';
import { renderWeek } from './calendar/week.js';
import { renderMonth } from './calendar/month.js';
import { renderYear } from './calendar/year.js';

const SECTION = {
  day: { index: '01', title: () => t('section.day') },
  week: { index: '02', title: () => t('section.week') },
  month: { index: '03', title: () => t('section.month') },
  year: { index: '04', title: () => t('section.year') }
};

function periodTitles() {
  const year = state.cursor.getFullYear();
  const locale = getIntlLocale();
  if (state.view === 'day') {
    const weekday = dateLabel(state.selectedDate, { weekday: 'long' });
    const rest = dateLabel(state.selectedDate, { day: 'numeric', month: 'long', year: 'numeric' });
    return [`${weekday}, ${rest}`, `${t('view.dayScale')} · ${displayZoneShort()}`];
  }
  if (state.view === 'week') {
    const days = weekKeysOf(state.selectedDate);
    const firstLabel = dateLabel(days[0], { day: 'numeric', month: 'short' });
    const lastLabel = dateLabel(days[6], { day: 'numeric', month: 'short', year: 'numeric' });
    return [`${firstLabel} – ${lastLabel}`, `${t('view.weekScale')} · ${displayZoneShort()}`];
  }
  if (state.view === 'year') {
    return [String(year), `${t('view.yearScale')} · ${displayZoneShort()}`];
  }
  return [`${monthLabel(state.cursor.getMonth())} ${year}`, `${t('view.monthScale')} · ${displayZoneShort()}`];
}

function displayZoneShort() {
  const zone = state.timezone === 'utc' ? 'UTC' : Intl.DateTimeFormat().resolvedOptions().timeZone;
  const offset = new Intl.DateTimeFormat('en-GB', { timeZone: zone, timeZoneName: 'shortOffset' })
    .formatToParts(new Date()).find((part) => part.type === 'timeZoneName');
  return `${zone} (${offset ? offset.value.replace('GMT', 'UTC') : 'UTC'})`;
}

function periodCounts() {
  const source = visibleEvents();
  if (state.view === 'day') {
    const events = eventsOnKey(state.selectedDate, source);
    return `${events.length} ${t('common.events').toLowerCase()}`;
  }
  if (state.view === 'week') {
    const [start, end] = weekKeysOf(state.selectedDate);
    const inRange = eventsInRange(start, end, source);
    return `${inRange.length} ${t('common.events').toLowerCase()}`;
  }
  if (state.view === 'year') {
    const year = state.cursor.getFullYear();
    return `${eventsInRange(`${year}-01-01`, `${year}-12-31`, source).length} ${t('common.events').toLowerCase()}`;
  }
  const year = state.cursor.getFullYear();
  const month = state.cursor.getMonth();
  const inMonth = eventsInRange(
    dateKey(new Date(year, month, 1)), dateKey(new Date(year, month + 1, 0)), source);
  return `${inMonth.length} ${t('common.events').toLowerCase()}`;
}

function legendHtml() {
  return `
    <span><i class="ma-legend--series"></i>${t('legend.series')}</span>
    <span><i style="background:var(--ma-color-grid-strong)"></i>${t('legend.timed')}</span>
    <span><i class="ma-legend--conflict"></i>${t('legend.conflict')}</span>
    <span class="ma-legend--note">${t('legend.demoNote')}</span>`;
}

export function renderCalendarHeader() {
  const [title, meta] = periodTitles();
  $('#periodTitle').textContent = title;
  $('#periodMeta').textContent = meta;

  const section = SECTION[state.view] || SECTION.month;
  $('#sectionIndex').textContent = section.index;
  $('#sectionTitle').textContent = section.title();
  $('#sectionMeta').textContent = periodCounts();

  document.querySelectorAll('.ma-view-switcher button').forEach((button) => {
    const selected = button.dataset.view === state.view;
    button.classList.toggle('ma-button--selected', false);
    button.setAttribute('aria-pressed', String(selected));
  });

  $('#calendarLegend').innerHTML = legendHtml();
}

export function renderCalendarView(renderApp) {
  setCalendarRender(renderApp);
  if (state.view === 'day') renderDay();
  else if (state.view === 'week') renderWeek();
  else if (state.view === 'year') renderYear();
  else renderMonth();
}
