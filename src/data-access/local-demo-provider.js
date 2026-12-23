// LocalDemoProvider — the Phase 1 provider over the fictional demo
// fixtures. Implements the full Provider Contract so the site keeps working
// without a backend; every method is async (microtask) and honours
// AbortSignal, exactly like the future ApiProvider will.
//
// This provider serves NORMALIZED CalendarItems (see demo-adapter.js) and
// never computes calendar geometry.
import { buildDemoCatalog, buildDemoItems, DEMO_SOURCE } from './demo-adapter.js';
import { occupiedCalendarKeys } from './model.js';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function throwIfAborted(signal) {
  if (signal?.aborted) {
    const error = new Error('Calendar data load was aborted');
    error.name = 'AbortError';
    throw error;
  }
}

function dateRangeOf(query) {
  const { from, to } = query?.dateRange || {};
  return from && to ? { from, to } : null;
}

function instantRangeOfQuery(query) {
  const { startAt, endAt } = query?.instantRange || {};
  return startAt && endAt ? { startAt, endAt } : null;
}

function matchesRange(item, query) {
  const dateRange = dateRangeOf(query);
  const instantRange = instantRangeOfQuery(query);
  if (!dateRange && !instantRange) return true;

  const spec = item.temporalSpec;
  if (spec.type === 'instant') {
    // Timed items are selected by absolute half-open intervals when the
    // client provided one; otherwise by their calendar keys in the display
    // timezone (the client fixed the day boundaries — never reinterpreted).
    if (instantRange) {
      return spec.startAt < instantRange.endAt && spec.endAt > instantRange.startAt;
    }
    if (!dateRange) return true;
    const keys = occupiedCalendarKeys(item, query.displayTimeZone || 'UTC');
    return keys.startKey <= dateRange.to && keys.endKey >= dateRange.from;
  }
  if (spec.type === 'unknown') return false; // no calendar position yet
  if (!dateRange) return true;
  const keys = occupiedCalendarKeys(item, 'UTC');
  return keys.startKey <= dateRange.to && keys.endKey >= dateRange.from;
}

/**
 * Create the LocalDemoProvider. The demo dataset is small and in-memory, so
 * "loading" resolves on the next tick — but through the same async contract
 * a remote provider will use.
 */
export function createLocalDemoProvider() {
  const items = buildDemoItems();
  const catalog = buildDemoCatalog();
  const byId = new Map(items.map((item) => [item.id, item]));
  const coverage = items.reduce((acc, item) => {
    const keys = occupiedCalendarKeys(item, 'UTC');
    return {
      from: !acc.from || keys.startKey < acc.from ? keys.startKey : acc.from,
      to: !acc.to || keys.endKey > acc.to ? keys.endKey : acc.to
    };
  }, { from: null, to: null });

  return {
    id: 'local-demo',
    dataset: 'demo',
    coverage,

    async loadCalendarRange(query = {}, { signal } = {}) {
      throwIfAborted(signal);
      await settle();
      throwIfAborted(signal);
      let result = items.filter((item) => matchesRange(item, query));
      const sportIds = query?.filters?.sportIds;
      if (sportIds?.length) result = result.filter((item) => sportIds.includes(item.sport));
      return result;
    },

    async getCalendarItemById(id, { signal } = {}) {
      throwIfAborted(signal);
      await settle();
      throwIfAborted(signal);
      return byId.get(id) ?? null;
    },

    async getCompetitionById(id) {
      await settle();
      return catalog.competitions.find((competition) => competition.id === id) ?? null;
    },

    async getEditionById(id) {
      await settle();
      return catalog.editions.find((edition) => edition.id === id) ?? null;
    },

    async getEditionsByCompetitionId(competitionId) {
      await settle();
      return catalog.editions.filter((edition) => edition.competitionId === competitionId);
    },

    async getParticipants() {
      await settle();
      return catalog.participants; // demo dataset has no participants
    },

    async search(query, { signal, limit = 8 } = {}) {
      throwIfAborted(signal);
      await settle();
      throwIfAborted(signal);
      const needle = String(query || '').trim().toLocaleLowerCase();
      if (needle.length < 2) return [];
      return items
        .filter((item) =>
          item.title.toLocaleLowerCase().includes(needle) ||
          item.venue.toLocaleLowerCase().includes(needle) ||
          item.location.toLocaleLowerCase().includes(needle))
        .slice(0, limit);
    },

    /** Demo provenance (not part of the load contract — diagnostics only). */
    get source() {
      return DEMO_SOURCE;
    }
  };
}
