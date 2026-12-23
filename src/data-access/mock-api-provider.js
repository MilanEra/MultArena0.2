// Mock async provider — a TEST/DEV utility that behaves like the future
// ApiProvider: configurable latency, failures and abort support, with call
// counters. It is NOT wired into the application and must never be
// configured as a "real" dataset (see data-source.js) — it exists to prove
// the Provider Contract and the Calendar Data Store work with genuinely
// asynchronous data, without inventing a fake production API.
import { occupiedCalendarKeys } from './model.js';

function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      const error = new Error('Calendar data load was aborted');
      error.name = 'AbortError';
      reject(error);
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      const error = new Error('Calendar data load was aborted');
      error.name = 'AbortError';
      reject(error);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * @param {object} config
 * @param {Array}   config.items        normalized CalendarItems to serve
 * @param {number}  config.latencyMs    artificial response delay
 * @param {object}  config.collections  { competitions, editions, participants }
 * @param {Function} config.failOn     (query, method) => Error | null —
 *                                      inject failures for specific requests
 */
export function createMockApiProvider({
  items = [],
  latencyMs = 30,
  collections = { competitions: [], editions: [], participants: [] },
  failOn = () => null
} = {}) {
  const calls = { loadCalendarRange: 0, getCalendarItemById: 0, search: 0, aborted: 0 };
  const byId = new Map(items.map((item) => [item.id, item]));

  const guard = async (method, query, signal) => {
    const failure = failOn(method, query);
    if (failure) throw failure;
    await delay(latencyMs, signal);
  };

  return {
    id: 'mock-api',
    dataset: 'mock',
    calls,

    async loadCalendarRange(query = {}, { signal } = {}) {
      calls.loadCalendarRange += 1;
      try {
        await guard('loadCalendarRange', query, signal);
      } catch (error) {
        if (error.name === 'AbortError') calls.aborted += 1;
        throw error;
      }
      const { from, to } = query.dateRange || {};
      const instant = query.instantRange || {};
      const zone = query.displayTimeZone || 'UTC';
      const sportIds = query?.filters?.sportIds;
      // Contract semantics (1.1.1 §P2, refined 1.1.1.2 §P2): each temporal
      // kind is selected by ITS OWN range — date/date_range items by
      // INCLUSIVE calendar overlap with dateRange, instant items by
      // HALF-OPEN [startAt, endAt) overlap with instantRange.
      //
      // Pure instant query (instantRange WITHOUT dateRange): ONLY timed
      // entities intersecting the instant window are returned — a missing
      // dateRange never means "no filtering": date/date_range entities are
      // excluded (they have no precise instant interval to test), and the
      // response is bounded by the query window.
      //
      // Three instantRange states (1.1.1.3 §P2) — a MALFORMED window is
      // NOT the same as an absent one:
      //   ABSENT    → timed entities use the calendar fallback below;
      //   VALID     → timed entities by half-open instant intersection;
      //   MALFORMED (unparseable or inverted bounds) → timed entities are
      //   EXCLUDED — a broken filter never silently degrades to calendar
      //   fallback. date/date_range entities are still selected by a valid
      //   dateRange; the query is never an unbounded load.
      const instantStart = Date.parse(instant.startAt || '');
      const instantEnd = Date.parse(instant.endAt || '');
      const instantProvided = Boolean(instant.startAt || instant.endAt);
      const hasInstant = !Number.isNaN(instantStart) && !Number.isNaN(instantEnd)
        && instantEnd > instantStart;
      const instantMalformed = instantProvided && !hasInstant;
      const hasDates = Boolean(from && to);

      function applyCommon(item) {
        return !sportIds?.length || sportIds.includes(item.sport);
      }

      // A malformed instantRange (unparseable or inverted bounds) is not an
      // unbounded query either: it matches nothing precise — an empty page,
      // never the whole dataset.
      if (!hasDates && !hasInstant) return [];

      return items.filter((item) => {
        if (!applyCommon(item)) return false;
        const spec = item.temporalSpec;
        if (!spec) return false;
        if (spec.type === 'instant') {
          if (hasInstant) {
            // Half-open intersection [startAt, endAt) ∩ [query.start,
            // query.end): touching boundaries do NOT count as overlap.
            // Both sides parse to epoch millis — never mix ISO strings
            // with parsed numbers.
            const startMs = Date.parse(spec.startAt);
            const endMs = Date.parse(spec.endAt);
            return Number.isFinite(startMs) && Number.isFinite(endMs)
              && startMs < instantEnd && endMs > instantStart;
          }
          // A malformed window must not silently disable the precise
          // filter: timed entities are excluded even under a valid
          // dateRange (1.1.1.3 §P2 case C).
          if (instantMalformed) return false;
          if (!hasDates) return false; // nothing to select by
          // No instant window: fall back to the item's calendar keys in
          // the display timezone (the client fixed the day boundaries).
          const keys = occupiedCalendarKeys(item, zone);
          return keys && keys.startKey <= to && keys.endKey >= from;
        }
        // date / date_range entities: inclusive calendar overlap — only
        // when the query actually carries a dateRange.
        if (!hasDates) return false;
        const keys = occupiedCalendarKeys(item, 'UTC');
        return keys && keys.startKey <= to && keys.endKey >= from;
      });
    },

    async getCalendarItemById(id, { signal } = {}) {
      calls.getCalendarItemById += 1;
      await guard('getCalendarItemById', id, signal);
      return byId.get(id) ?? null;
    },

    async getCompetitionById(id) {
      await guard('getCompetitionById', id, null);
      return collections.competitions.find((entry) => entry.id === id) ?? null;
    },

    async getEditionById(id) {
      await guard('getEditionById', id, null);
      return collections.editions.find((entry) => entry.id === id) ?? null;
    },

    async getEditionsByCompetitionId(competitionId) {
      await guard('getEditionsByCompetitionId', competitionId, null);
      return collections.editions.filter((entry) => entry.competitionId === competitionId);
    },

    async getParticipants() {
      await guard('getParticipants', null, null);
      return collections.participants;
    },

    async search(query, { signal, limit = 8 } = {}) {
      calls.search += 1;
      await guard('search', query, signal);
      const needle = String(query || '').trim().toLocaleLowerCase();
      if (needle.length < 2) return [];
      return items.filter((item) => item.title?.toLocaleLowerCase().includes(needle)).slice(0, limit);
    }
  };
}
