// Global event hover (spec §3.3–3.5): hovering ANY fragment of an event
// highlights ALL its visible fragments across the current render (a
// multi-week series shows up in every week it occupies). Identification
// rides the existing `data-event="<id>"` attribute — no new identity
// mechanism, no title-matching.
//
// Timing (spec §3.4): activation needs a 160 ms dwell so sweeping the
// cursor across many events never queues stale activations; deactivation
// is immediate once the cursor has left every fragment of the event.
// Moving BETWEEN fragments of the SAME event cancels nothing — no blink.
//
// Highlighting is purely visual (class swap: outline + slightly stronger
// surface) — geometry (position/size) never changes, so no layout shift.
// Keyboard focus gets the same treatment through :focus-visible styling;
// `prefers-reduced-motion` disables the emphasis transition.

export const HOVER_ACTIVATE_MS = 160;

let activateTimer = null;
let activeId = null;

/** All fragments of one event currently in the DOM (any view scale). */
function fragmentsOf(id) {
  return document.querySelectorAll(`[data-event="${CSS.escape(id)}"]`);
}

/** Apply/remove the highlight class on every fragment at once. */
function setHighlighted(id, on) {
  fragmentsOf(id).forEach((element) => element.classList.toggle('ma-hovered', on));
}

function clearTimer() {
  if (activateTimer !== null) {
    clearTimeout(activateTimer);
    activateTimer = null;
  }
}

/** Leave the current event: remove highlight immediately. */
function deactivate() {
  clearTimer();
  if (activeId !== null) {
    setHighlighted(activeId, false);
    activeId = null;
  }
}

/** Enter a fragment of (possibly new) event id. */
function activate(id) {
  if (id === activeId) return; // same event — moving between its segments
  deactivate();
  clearTimer();
  activateTimer = setTimeout(() => {
    activateTimer = null;
    activeId = id;
    setHighlighted(id, true);
  }, HOVER_ACTIVATE_MS);
}

/** One delegated pair of listeners for the whole calendar area. */
export function initEventHover(root = document.getElementById('calendarContent')) {
  if (!root || root.dataset.hoverBound) return; // never bind twice across re-renders
  root.dataset.hoverBound = '1';

  root.addEventListener('pointerover', (event) => {
    const fragment = event.target.closest('[data-event]');
    if (!fragment || fragment.contains(event.relatedTarget)) return;
    activate(fragment.dataset.event);
  });
  root.addEventListener('pointerout', (event) => {
    const fragment = event.target.closest('[data-event]');
    if (!fragment) return;
    // Ignore moves INSIDE the same fragment (children) — only leaving the
    // fragment itself counts; leaving to another fragment of the SAME event
    // is handled by pointerover → activate(same id) = no-op (no blink).
    if (fragment.contains(event.relatedTarget)) return;
    if (fragment.dataset.event === activeId) {
      // Cursor left a highlighted fragment: is it still inside another one?
      const next = event.relatedTarget?.closest?.('[data-event]');
      if (!next || next.dataset.event !== activeId) deactivate();
    } else {
      clearTimer(); // left a not-yet-activated fragment: cancel its timer
    }
  });
}
