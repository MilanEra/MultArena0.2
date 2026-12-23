// Search: combobox over demo events, football clubs and competitions.
// Pure search logic lives in src/data/catalog.js; this module owns the
// dropdown UI, keyboard navigation and result activation.
import { $, escapeHtml } from '../core/dom.js';
import { searchReference } from '../data/catalog.js';
import { store } from '../data-access/store-instance.js';
import { spanLabel } from '../core/date-time.js';
import { t, sportLabel, localizedField } from '../i18n/index.js';
import { sportStyleVars } from '../data/sports-registry.js';
import { openCatalogRecord, openEvent } from './overlays.js';

let activeIndex = -1;
let flatResults = [];

function optionHtml(result) {
  if (result.type === 'event') {
    return `
      <button class="ma-search-result" role="option" id="sr-${result.index}" data-type="event" data-id="${result.record.id}">
        <i class="ma-search-result__dot" data-sport="${result.record.sport}" style="${sportStyleVars(result.record.sport)}"></i>
        ${escapeHtml(localizedField(result.record, 'title'))}
        <span class="ma-search-result__meta">${escapeHtml(result.meta)}</span>
      </button>`;
  }
  return `
    <button class="ma-search-result" role="option" id="sr-${result.index}" data-type="${result.type}" data-id="${result.record.id}">
      <i class="ma-search-result__dot" data-sport="football" style="${sportStyleVars('football')}"></i>
      ${escapeHtml(result.record.name)}
      <span class="ma-search-result__meta">${escapeHtml(result.meta)}</span>
    </button>`;
}

// Async search with a stale-response guard: calendar items come from the
// data provider (store.search), reference data from the loaded football
// catalog. The user may keep typing — an outdated result is discarded.
let searchSeq = 0;

async function renderResults(query) {
  const box = $('#searchResults');
  const seq = ++searchSeq;
  let events = [];
  let reference = { clubs: [], competitions: [] };
  try {
    [events, reference] = await Promise.all([
      store.search(query, { limit: 8 }),
      Promise.resolve(searchReference(query))
    ]);
  } catch (error) {
    console.error('Calendar search failed', error);
  }
  if (seq !== searchSeq) return;
  const { clubs, competitions } = reference;
  flatResults = [
    ...events.map((record) => ({ type: 'event', record, meta: spanLabel(record) })),
    ...clubs.map((record) => ({ type: 'club', record, meta: t('catalog.clubShort') })),
    ...competitions.map((record) => ({ type: 'competition', record, meta: t('catalog.competitionShort') }))
  ].map((entry, index) => ({ ...entry, index }));
  activeIndex = flatResults.length ? 0 : -1;

  if (query.trim().length < 2) {
    box.hidden = true;
    $('#globalSearch').setAttribute('aria-expanded', 'false');
    return;
  }

  const groups = [];
  if (events.length) groups.push({ label: t('search.groupEvents'), items: flatResults.filter((r) => r.type === 'event') });
  if (clubs.length) groups.push({ label: t('search.groupClubs'), items: flatResults.filter((r) => r.type === 'club') });
  if (competitions.length) groups.push({ label: t('search.groupCompetitions'), items: flatResults.filter((r) => r.type === 'competition') });

  box.innerHTML = groups.length
    ? groups.map((group) => `
        <div class="ma-search-results__group-label" role="presentation">${escapeHtml(group.label)}</div>
        ${group.items.map(optionHtml).join('')}`).join('')
    : `<div class="ma-search-empty">${t('search.noResults')}</div>`;
  box.hidden = false;
  $('#globalSearch').setAttribute('aria-expanded', 'true');
  if (activeIndex >= 0) $('#globalSearch').setAttribute('aria-activedescendant', `sr-${activeIndex}`);
}

function setActive(index) {
  const box = $('#searchResults');
  activeIndex = index;
  box.querySelectorAll('.ma-search-result').forEach((element) =>
    element.toggleAttribute('data-active', element.id === `sr-${activeIndex}`));
  box.querySelector(`#sr-${activeIndex}`)?.scrollIntoView({ block: 'nearest' });
  if (activeIndex >= 0) $('#globalSearch').setAttribute('aria-activedescendant', `sr-${activeIndex}`);
}

function activate(result) {
  closeResults();
  $('#globalSearch').value = '';
  if (result.type === 'event') openEvent(result.record.id);
  else openCatalogRecord(result.type, result.record.id);
}

function closeResults() {
  $('#searchResults').hidden = true;
  $('#globalSearch').setAttribute('aria-expanded', 'false');
  $('#globalSearch').removeAttribute('aria-activedescendant');
  activeIndex = -1;
}

export function initSearch() {
  const input = $('#globalSearch');
  const box = $('#searchResults');
  let debounce;

  input.addEventListener('input', () => {
    window.clearTimeout(debounce);
    debounce = window.setTimeout(() => renderResults(input.value), 120);
  });

  input.addEventListener('keydown', (event) => {
    if (box.hidden || !flatResults.length) {
      if (event.key === 'Escape') input.blur();
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive(Math.min(activeIndex + 1, flatResults.length - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive(Math.max(activeIndex - 1, 0));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (activeIndex >= 0) activate(flatResults[activeIndex]);
    } else if (event.key === 'Escape') {
      closeResults();
    }
  });

  box.addEventListener('mousedown', (event) => event.preventDefault());
  box.addEventListener('click', (event) => {
    const button = event.target.closest('.ma-search-result');
    if (!button) return;
    const result = flatResults.find((entry) => entry.index === Number(button.id.slice(3)));
    if (result) activate(result);
  });

  document.addEventListener('click', (event) => {
    if (!event.target.closest('.ma-search') && !event.target.closest('#searchResults')) closeResults();
  });

  input.addEventListener('blur', () => window.setTimeout(() => {
    if (!box.contains(document.activeElement)) closeResults();
  }, 120));
}
