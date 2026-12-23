// The application's single Calendar Data Store instance (Phase 1.1 §P1).
//
// `store` is a LIVE binding: configureDataSource() rebuilds the store so
// the active dataset, the active provider and the store's data always
// agree. A rebuilt store starts empty — items, coverage and in-flight
// requests from a previous dataset are never carried over — and the
// PREVIOUS store is DISPOSED first (1.1.1.2 §P1): its in-flight request is
// aborted, its epoch invalidated (late answers are discarded even when the
// provider ignores AbortSignal) and its change listener dropped, so a
// replaced store can never mutate state or re-render the UI afterwards.
import { createCalendarDataStore } from './calendar-data-store.js';
import { getActiveProvider, setOnDatasetChange } from './data-source.js';

/** The demo bootstrap window: covers the fixtures plus surrounding years. */
export const BOOTSTRAP_RANGE = Object.freeze({ from: '2026-01-01', to: '2028-12-31' });

let itemsListener = null;

function buildStore() {
  const instance = createCalendarDataStore({ provider: getActiveProvider() });
  if (itemsListener) instance.setOnItemsChanged(itemsListener);
  return instance;
}

/** Live binding — importers always see the current store. */
export let store = buildStore();

/**
 * Register the application's re-render hook. Survives store rebuilds
 * (unlike setOnItemsChanged, which belongs to one store instance).
 */
export function setStoreItemsListener(listener) {
  itemsListener = listener;
  store.setOnItemsChanged(listener);
}

setOnDatasetChange(() => {
  const previous = store;
  store = buildStore();
  previous.dispose(); // end the previous lifecycle AFTER the new binding
  // is live, so the app never observes an "active store" gap.
});
