// Year View — the whole sporting year at a glance.
// A twelve-bar load profile, twelve mini-month heatmaps on a five-level
// ramp, a legible legend, and one-click descent into the Month view.
// Profile totals and heat intensities are computed from the same visible
// dataset as every other scale, so the numbers always reconcile.
import { $, escapeHtml } from '../../core/dom.js';
import { state } from '../../core/state.js';
import { dateKey, daysInMonth, heatLevel, monthLabel, weekdayLabels } from '../../core/date-time.js';
import { t } from '../../i18n/index.js';
import { eventsOnKey, eventsInRange, visibleEvents } from '../selectors.js';
import { requestCalendarRender } from './shared.js';

export function renderYear() {
  const year = state.cursor.getFullYear();
  const source = visibleEvents();
  const todayKey = dateKey(new Date());
  const selectedMonth = Number(state.selectedDate.slice(5, 7)) - 1;

  // Monthly totals: an event counts once for every month its range touches.
  const totals = Array.from({ length: 12 }, (_, month) =>
    eventsInRange(`${year}-${String(month + 1).padStart(2, '0')}-01`,
      `${year}-${String(month + 1).padStart(2, '0')}-${daysInMonth(year, month)}`, source).length);
  const peak = Math.max(...totals, 1);
  const peakMonth = totals.indexOf(Math.max(...totals));

  const profile = totals.map((total, month) => `
    <div class="ma-year-profile__month">
      <span class="ma-year-profile__total">${total}</span>
      <span class="ma-year-profile__bar ${month === peakMonth ? 'ma-year-profile__bar--peak' : ''} ${month === selectedMonth ? 'ma-year-profile__bar--selected' : ''}"
        style="height:${Math.max(6, total / peak * 68)}px"></span>
      <span class="ma-year-profile__name">${escapeHtml(monthLabel(month, { month: 'short' }))}</span>
    </div>`).join('');

  const weekdayHead = weekdayLabels({ weekday: 'narrow' }).map((label) => `<span>${escapeHtml(label)}</span>`).join('');

  const cards = Array.from({ length: 12 }, (_, month) => {
    const monthStart = `date-${month}`;
    let busyDays = 0;
    const cells = [];
    const lead = (new Date(year, month, 1).getDay() + 6) % 7;
    for (let i = 0; i < lead; i++) cells.push('<i class="ma-heatmap__day ma-heatmap__day--empty"></i>');
    for (let day = 1; day <= daysInMonth(year, month); day++) {
      const key = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const count = eventsOnKey(key, source).length;
      if (count > 1) busyDays += 1;
      cells.push(`<i class="ma-heatmap__day" data-level="${heatLevel(count)}"
        ${key === todayKey ? 'data-today="true"' : ''} ${key === state.selectedDate ? 'data-selected="true"' : ''}
        title="${escapeHtml(new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(new Date(key + 'T00:00:00')))} — ${count} ${t('common.events').toLowerCase()}"></i>`);
    }
    return `
      <button class="ma-year-month ${month === selectedMonth ? 'ma-year-month--selected' : ''}"
        data-month="${month}" aria-label="${escapeHtml(monthLabel(month))}, ${totals[month]} ${t('common.events').toLowerCase()}">
        <div class="ma-year-month__head"><b>${escapeHtml(monthLabel(month))}</b>
          <span class="ma-year-month__total">${totals[month]}</span></div>
        <div class="ma-heatmap-wd">${weekdayHead}</div>
        <div class="ma-heatmap">${cells.join('')}</div>
        <div class="ma-year-month__foot"><span>${busyDays} ${t('common.busyDays').toLowerCase()}</span><span>↗</span></div>
      </button>`;
  }).join('');

  $('#calendarContent').innerHTML = `
    <div class="ma-year-profile">${profile}</div>
    <div class="ma-year-grid">${cards}</div>
    <div class="ma-heat-legend">
      <b>${t('legend.eventsPerDay')}</b>
      <span><i class="ma-heat-legend__swatch" style="background:var(--ma-heat-0)"></i>0</span>
      <span><i class="ma-heat-legend__swatch" style="background:var(--ma-heat-1)"></i>1–2</span>
      <span><i class="ma-heat-legend__swatch" style="background:var(--ma-heat-2)"></i>3–4</span>
      <span><i class="ma-heat-legend__swatch" style="background:var(--ma-heat-3)"></i>5–6</span>
      <span><i class="ma-heat-legend__swatch" style="background:var(--ma-heat-4)"></i>7+</span>
      <span class="ma-legend--note">${t('legend.demoNote')}</span>
    </div>`;

  $('#calendarContent').querySelectorAll('.ma-year-month').forEach((button) => {
    button.addEventListener('click', () => {
      state.cursor = new Date(year, Number(button.dataset.month), 1);
      state.selectedDate = dateKey(state.cursor);
      state.view = 'month';
      requestCalendarRender();
    });
  });
}
