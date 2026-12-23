// Sport filter chips, now built from the Sports Registry
// (src/data/sports-registry.js ← data/sports.json): the featured row is
// dynamic, non-featured sports open inside the "More" group, and labels
// come from the registry (i18n `sports.<key>` stays a fallback for the
// built-ins). The Clear action lives inside a fixed-width heading so its
// appearance never shifts the chip row (see PRAVKI.md #03).
import { state } from '../core/state.js';
import { $, escapeHtml } from '../core/dom.js';
import { t } from '../i18n/index.js';
import { allItems } from './selectors.js';
import {
  featuredSports, nonFeaturedSports, sportLabel, sportMeta, sportStyleVars
} from '../data/sports-registry.js';

/** More-group open state persists across re-renders within the session. */
let moreOpen = false;
let outsideClickListener = null;
let keydownListener = null;

/** Close the More dropdown IN PLACE (no full re-render): removes the list,
 *  syncs the control's aria state and returns focus to the More button.
 *  The control is looked up in the LIVE DOM — a re-render may have replaced
 *  the original node, so a stored reference would be detached. */
function closeMore(returnFocus = true) {
  moreOpen = false;
  const group = document.querySelector('.ma-more');
  if (!group) return;
  group.classList.remove('ma-more--open');
  group.querySelector('.ma-more__list')?.remove();
  const control = group.querySelector('[data-sport="__more"]');
  control?.setAttribute('aria-expanded', 'false');
  group.querySelector('.ma-more__chevron')?.style.removeProperty('transform');
  if (returnFocus) control?.focus();
}

/** Global keyboard + outside-click handling for the More group (§7.3):
 *  Escape closes and returns focus; clicking/tapping outside closes on
 *  touch too (the same click listener covers mouse and touch). */
function ensureGlobalListeners() {
  if (outsideClickListener) return;
  outsideClickListener = (event) => {
    const group = document.querySelector('.ma-more');
    if (!moreOpen || !group) return;
    if (!event.target.isConnected) return; // stale target from a re-render
    if (event.target.closest('.ma-more')) return; // control/list itself
    closeMore(false); // pointer left the group — close without focus jump
  };
  document.addEventListener('click', outsideClickListener);
  keydownListener = (event) => {
    if (event.key !== 'Escape' || !moreOpen) return;
    event.stopPropagation();
    closeMore(true); // focus back to the More control
  };
  document.addEventListener('keydown', keydownListener);
}



export function renderSportFilters(renderApp) {
  const container = $('#sportChips');
  const allActive = state.sports.size === 0;
  const featured = featuredSports();
  const others = nonFeaturedSports();
  const activeOther = others.find((sport) => state.sports.has(sport.id));
  const items = allItems();
  const countFor = (key) => items.filter((event) => event.sport === key).length;

  // Each chip carries the sport's LOCAL vars (§4.3): selected-state colors
  // come from the registry entry — nothing leaks to neighbor chips.
  const chip = (key, label, count, active, sportKey) => `
    <button class="ma-chip ${active && sportKey ? `ma-chip--${sportKey}` : ''} ${active ? 'ma-chip--active' : ''}" data-sport="${key}"
      style="${sportKey ? sportStyleVars(sportKey) : ''}"
      aria-pressed="${active}">
      ${sportKey ? `<i class="ma-chip__icon">${escapeHtml(sportMeta(sportKey)?.icon || '')}</i>` : ''}<span>${escapeHtml(label)}</span><span class="ma-chip__count">${count}</span>
    </button>`;

  // All sports — the default state, now with the SAME selected look as any
  // active sport chip (spec §5.1). Default = no sport selected = all events.
  const allChip = `<button class="ma-chip ${allActive ? 'ma-chip--active' : ''}" data-sport="all"
      aria-pressed="${allActive}">
      <span>${escapeHtml(t('sports.all'))}</span><span class="ma-chip__count">${items.length}</span>
    </button>`;

  const featuredChips = featured.map((sport) =>
    chip(sport.id, sportLabel(sport.id), countFor(sport.id), state.sports.has(sport.id), sport.id)).join('');

  // More — a disclosure group for non-featured sports, not a filter itself.
  // It signals an active selection inside it (spec §5.3) and its list is
  // built dynamically from the registry, ordered by `order`.
  const moreChip = `
    <div class="ma-more ${moreOpen ? 'ma-more--open' : ''} ${activeOther ? 'ma-more--has-active' : ''}">
      <button class="ma-chip ${activeOther ? 'ma-chip--active' : ''}" data-sport="__more"
        aria-expanded="${moreOpen}" aria-haspopup="true" aria-pressed="${Boolean(activeOther)}">
        <span>${escapeHtml(t('filters.more'))}</span>${activeOther ? `<i class="ma-chip__icon">${escapeHtml(activeOther.icon)}</i>` : '<i class="ma-more__chevron" aria-hidden="true">▾</i>'}
      </button>
      ${moreOpen ? `<div class="ma-more__list" role="group" aria-label="${escapeHtml(t('filters.moreHint'))}">${others.map((sport) => `
        <button class="ma-chip ma-chip--more ${state.sports.has(sport.id) ? 'ma-chip--active' : ''}" data-sport="${sport.id}"
          style="${sportStyleVars(sport)}" role="menuitemradio" aria-checked="${state.sports.has(sport.id)}">
          <i class="ma-chip__icon">${escapeHtml(sport.icon)}</i><span>${escapeHtml(sportLabel(sport.id))}</span><span class="ma-chip__count">${countFor(sport.id)}</span>
        </button>`).join('')}</div>` : ''}
    </div>`;

  container.innerHTML = allChip + featuredChips + (others.length ? moreChip : '');

  $('#clearFilters').hidden = !state.sports.size;

  ensureGlobalListeners();
  container.querySelectorAll('[data-sport]').forEach((button) => {
    button.addEventListener('click', () => {
      const key = button.dataset.sport;
      if (key === '__more') {
        moreOpen = !moreOpen; // toggle the disclosure group
        renderApp();
        if (moreOpen) {
          // Focus the first More item so keyboard users land inside the
          // list immediately (§7.3); pointer users can ignore it.
          document.querySelector('.ma-more__list .ma-chip')?.focus();
        }
        return;
      }
      const wasFocused = document.activeElement?.dataset?.sport === key;
      if (key === 'all') state.sports.clear();
      else if (state.sports.has(key)) state.sports.delete(key);
      else state.sports.add(key);
      renderApp();
      if (wasFocused) {
        // Re-render replaces the node: restore focus to the same sport
        // chip (its selection state is now visible — §7.3).
        container.querySelector(`[data-sport="${CSS.escape(key)}"]`)?.focus();
      }
    });
  });

  $('#clearFilters').onclick = () => {
    state.sports.clear();
    renderApp();
  };
}
