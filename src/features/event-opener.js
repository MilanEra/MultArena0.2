// Event opener state machine (Phase 1.1 §P5) — a pure, DOM-free seam that
// owns the ASYNC resolution flow of opening a calendar event:
//
//   1. local store lookup (synchronous — instant for already-loaded items);
//   2. provider resolution through the unified store mechanism
//      (store.resolveCalendarItemById) for events outside loaded ranges;
//   3. Not Found and Provider Error are distinct outcomes;
//   4. a stale resolution (the user opened something else while an earlier
//      request was in flight) never overwrites the newer choice.
//
// overlays.js instantiates this with the real DOM renderers; tests
// instantiate it with spies. This is the ONLY place that decides how an
// event id becomes an open panel — no competing search algorithms.
export function createEventOpener({
  findItem,                 // (id) => view item | null  — synchronous store read
  resolveItem,             // async (id) => view item | null — provider fallback
  renderItem,              // (viewItem) => void — render the event panel body
  show,                    // () => void — reveal the panel
  renderNotFound,          // (id) => void
  renderLoadError,         // (error) => void
  logger = console
}) {
  let openSeq = 0;

  async function open(id) {
    const seq = ++openSeq;
    const cached = findItem(id);
    if (cached) {
      renderItem(cached);
      show();
      return;
    }
    try {
      const item = await resolveItem(id);
      if (seq !== openSeq) return; // superseded — an newer open won
      if (!item) {
        renderNotFound(id);
        show();
        return;
      }
      renderItem(item);
      show();
    } catch (error) {
      if (seq !== openSeq) return;
      // A provider error is an error — it must never be shown as Not Found.
      logger.error('[event-opener] resolution failed:', error);
      renderLoadError(error);
      show();
    }
  }

  /** Invalidate in-flight resolutions (e.g. panel closed deliberately). */
  function cancelPending() {
    openSeq += 1;
  }

  return { open, cancelPending };
}
