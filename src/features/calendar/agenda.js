// Vertical agenda for one calendar date — used by the mobile Day and Week
// presentations and by the Month view's selected-day strip.
// Chronological order is preserved and simultaneous events are grouped into
// clearly labelled conflict groups instead of compressed side-by-side cards.
import { sportStyleVars, sportMeta } from '../../data/sports-registry.js';
import { $, escapeHtml } from '../../core/dom.js';
import { state } from '../../core/state.js';
import { shortTime } from '../../core/date-time.js';
import { layoutLanes } from '../../core/overlaps.js';
import { t, sportLabel, localizedField } from '../../i18n/index.js';
import { allDayEventsOnKey, eventsOnKey, isFiltered, visibleEvents } from '../selectors.js';
import { bindEventButtons } from './shared.js';

function rowHtml(event) {
  return `
    <button class="ma-agenda-row" data-event="${event.id}" data-sport="${event.sport}" style="${sportStyleVars(sportMeta(event.sport))}" role="option">
      <span class="ma-agenda-row__time">${escapeHtml(shortTime(event))}</span>
      <span class="ma-agenda-row__body">
        <span class="ma-event__title">${escapeHtml(localizedField(event, 'title'))}</span>
        <span class="ma-agenda-row__sport">
          <i class="ma-event__sport-dot" data-sport="${event.sport}"></i>${escapeHtml(sportLabel(event.sport))}
          ${event.venue ? `· ${escapeHtml(event.venue)}` : ''}
        </span>
      </span>
    </button>`;
}

/**
 * A dashed group around a connected chain of overlapping events. The label
 * states the chain's actual maximum simultaneity (cluster.maxConcurrent),
 * not the number of events in the chain.
 */
function conflictGroupHtml(cluster) {
  const events = cluster.items.map((entry) => entry.item.event);
  const simultaneous = cluster.maxConcurrent;
  return `
    <div class="ma-conflict-group">
      <span class="ma-conflict-group__label" aria-label="${escapeHtml(t('agenda.concurrentA11y', { count: simultaneous }))}">
        ${escapeHtml(t('agenda.concurrent', { count: simultaneous }))}
      </span>
      ${events.map(rowHtml).join('')}
    </div>`;
}

/**
 * Render the agenda for a date key into a container.
 * All-day series render as chips above the timed list; timed events render
 * chronologically with dashed groups where instants overlap.
 */
export function renderDayAgenda(key, mount) {
  const source = visibleEvents();
  const allDay = allDayEventsOnKey(key, source);
  const timedEvents = eventsOnKey(key, source).filter((event) => event.kind === 'timed');

  const chips = allDay.map((event) => `
    <button class="ma-series-bar ma-series-bar--${event.sport}" data-sport="${event.sport}" style="${sportStyleVars(sportMeta(event.sport))}" data-event="${event.id}" role="option">
      <span class="ma-series-bar__title">${escapeHtml(localizedField(event, 'title'))}</span>
      <span class="ma-series-bar__range">${event.kind === 'tbc' ? escapeHtml(t('common.timeTbc')) : ''}</span>
    </button>`).join('');

  const clusterGroups = layoutLanes(timedEvents.map((event) => ({
    id: event.id, event, start: new Date(event.start).getTime(), end: new Date(event.end).getTime()
  })));

  const timedGroups = clusterGroups.map((cluster) =>
    cluster.items.length > 1
      ? conflictGroupHtml(cluster)
      : cluster.items[0] && rowHtml(cluster.items[0].item.event)).join('');

  const nothing = isFiltered()
    ? `<div class="ma-empty"><div class="ma-empty__glyph">Ø</div>
        <strong>${t('empty.filteredTitle')}</strong><p>${t('empty.filteredBody')}</p>
        <button class="ma-button" data-agenda-clear>${t('empty.clearFilters')}</button></div>`
    : `<div class="ma-empty"><div class="ma-empty__glyph">—</div>
        <strong>${t('empty.quietTitle')}</strong><p>${t('empty.quietBody')}</p></div>`;

  mount.innerHTML = `
    ${chips ? `<div class="ma-allday" style="border:0;background:none;padding:0 0 8px">${chips}</div>` : ''}
    ${timedGroups || (chips ? '' : nothing)}`;

  bindEventButtons(mount);
  const clear = mount.querySelector('[data-agenda-clear]');
  if (clear) clear.addEventListener('click', () => {
    state.sports.clear();
    document.dispatchEvent(new CustomEvent('ma:refresh'));
  });
}
