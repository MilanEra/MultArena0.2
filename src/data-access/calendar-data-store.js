// Calendar Data Store (Phase 1.1: data lifecycle).
//
// The stateful holder between providers and the synchronous selectors:
//   • CANONICAL items only in the Map, keyed by stable id — the canonical
//     model stays the single source of truth; reads return the DERIVED
//     Calendar View Model via the projection module;
//   • UPSERT, not insert-only: newer versions of an already-loaded record
//     replace it (same id, no duplicates); stale versions never win;
//   • SCOPE-AWARE coverage: a loaded range is only reused for queries with
//     the same effective scope (absolute instant bounds, or calendar dates
//     + display timezone, + provider-side filters) — the same dates in a
//     different timezone are a different query;
//   • race protection: a superseded (late) response can never overwrite a
//     newer request's state; in-flight requests for the same scope are
//     shared (one provider call);
//   • records with ERROR-level validation issues never enter the main data
//     silently — they are rejected into a queryable diagnostic state;
//   • failed / aborted / partial (pagination-incomplete) loads never mark
//     a range as covered; errors keep previously loaded data;
//   • invalidation + forced refresh without losing previous valid data.
//
// It is NOT a UI-state container and NOT a distributed cache.
//
// Lifecycle end (1.1.1.2 §P1): dispose() is the FINAL shutdown of a store
// instance — distinct from clear() (a data reset after which the store
// keeps working). A disposed store aborts its in-flight request, bumps its
// epoch (late answers are discarded even when the provider ignores
// AbortSignal), drops its change listener and refuses further requests;
// the async by-id resolution shares the same epoch guard. store-instance.js
// disposes the previous store whenever the effective source changes.
import { addDaysKey } from '../core/date-time.js';
import { assertProviderContract, isAbortError } from './provider-contract.js';
import { projectAll, toCalendarViewItem } from './projection.js';
import { validateCalendarItem } from './validation.js';

const validInstant = (value) => typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : null;

/** Stable serialization of provider-side filters (scope identity part). */
function canonicalFilters(filters) {
  const keys = Object.keys(filters || {}).sort();
  if (!keys.length) return '';
  return keys.map((key) => {
    const value = filters[key];
    return `${key}=${Array.isArray(value) ? [...value].sort().join(',') : value}`;
  }).join(';');
}

/**
 * The effective query scope (§P2, refined 1.1.1 §P2). Two ideas are kept
 * apart:
 *
 *   • FAMILY — what makes two loads comparable: the display timezone, the
 *     provider-side filters AND the range kinds present in the query. A
 *     combined query (dateRange + instantRange) forms its OWN family: the
 *     provider answers it with BOTH date-keyed and instant-keyed records,
 *     so its coverage may not be mixed with a calendar-only or
 *     instant-only family, and its identity includes BOTH ranges.
 *   • SCOPE KEY — the exact query identity (family + all present bounds),
 *     used to share an in-flight request for the same load.
 *
 * The APP never sends provider-side filters (client-side filtering, Option
 * A in DATA_ACCESS_CONTRACT.md) — the scope model is still filter-aware so
 * a filtered query can never wrongly cover an unfiltered one.
 */
function scopeOf(query = {}) {
  const filterKey = canonicalFilters(query.filters);
  const { from, to } = query.dateRange || {};
  const { startAt, endAt } = query.instantRange || {};
  const zone = query.displayTimeZone || 'UTC';
  const hasInstant = Boolean(startAt && endAt);
  const hasDates = Boolean(from && to);
  if (hasInstant && hasDates) {
    // Combined query: both ranges are part of the identity — two queries
    // that share one range but differ in the other are DIFFERENT scopes.
    const family = `combined|${zone}|${filterKey}`;
    return {
      kind: 'combined', family,
      key: `${family}|${from}|${to}|${startAt}|${endAt}`,
      start: from, end: to,
      intervals: [
        { kind: 'calendar', start: from, end: to, zone },
        { kind: 'instant', start: startAt, end: endAt }
      ]
    };
  }
  if (hasInstant) {
    const family = `instant|${filterKey}`;
    return {
      kind: 'instant', family,
      key: `${family}|${startAt}|${endAt}`,
      start: startAt, end: endAt,
      intervals: [{ kind: 'instant', start: startAt, end: endAt }]
    };
  }
  if (hasDates) {
    const family = `cal|${zone}|${filterKey}`;
    return {
      kind: 'calendar', family,
      key: `${family}|${from}|${to}`,
      start: from, end: to,
      intervals: [{ kind: 'calendar', start: from, end: to, zone }]
    };
  }
  return { kind: 'unbounded', family: `unbounded|${filterKey}`, key: `unbounded|${filterKey}`, start: null, end: null };
}

/**
 * Coverage contract (§P2.4): a range counts as loaded ONLY after a
 * successful, non-aborted, non-superseded, COMPLETE load. Pagination is
 * honored by design: providers may answer with an array (complete) or
 * `{ items, hasMore }` — a response with hasMore never marks coverage, so
 * the first page can never be mistaken for a full load.
 */
function normalizeLoadResponse(response) {
  if (Array.isArray(response)) return { items: response, complete: true };
  if (response && Array.isArray(response.items)) {
    return { items: response.items, complete: response.hasMore !== true };
  }
  throw new TypeError('Provider returned an unloadable calendar response');
}

/** Merge [start, end] into the sorted, adjacency-merged interval list. */
function addInterval(intervals, start, end, adjacentGap) {
  const merged = [...intervals, { start, end }].sort((a, b) => a.start.localeCompare(b.start));
  const result = [];
  for (const range of merged) {
    const last = result[result.length - 1];
    if (last && range.start <= adjacentGap(last.end)) {
      result[result.length - 1] = { start: last.start, end: last.end >= range.end ? last.end : range.end };
    } else result.push({ ...range });
  }
  return result;
}

const covers = (intervals, start, end) =>
  intervals.some((range) => range.start <= start && range.end >= end);

/**
 * Upsert outcome per record: 'added' | 'updated' | 'unchanged' | 'stale' |
 * 'rejected'. Freshness policy (§P3.2), applied on canonical records:
 *   • both versioned (`updatedAt` ISO)   → newer wins; equal revision keeps
 *     the stored record (content changes without bumping updatedAt are a
 *     provider contract violation — reported, not applied);
 *   • incoming versioned, stored not     → incoming wins;
 *   • stored versioned, incoming not     → stored wins (unversioned = older);
 *   • neither versioned                  → deterministic last-write-wins.
 * `updatedAt` is the SUPPLIER-side change time (canonical);
 * `_fetchedAt` (underscore-prefixed, store-internal) is the arrival time —
 * three different clocks are never confused.
 */
export function createCalendarDataStore({ provider, logger = console, validateOnLoad = true } = {}) {
  assertProviderContract(provider, 'calendar data provider');

  let disposed = false;                  // final lifecycle shutdown (§P1)
  const canonicalById = new Map();       // id → canonical CalendarItem
  const coveredScopes = new Map();       // familyKey → { calendar: [], instant: [] }
  const rejectedRecords = [];            // diagnostic state (§P6.1)
  // Projection cache keyed by CANONICAL OBJECT IDENTITY: an upsert stores a
  // NEW object for a changed record, so the cache invalidates itself —
  // reads in render loops never re-derive the same view model.
  const projectionCache = new WeakMap();

  const projectCached = (canonical) => {
    let view = projectionCache.get(canonical);
    if (!view) {
      view = toCalendarViewItem(canonical);
      projectionCache.set(canonical, view);
    }
    return view;
  };
  let status = 'idle';                    // idle|loading|loaded|empty|error|partial
  let lastError = null;
  let bootstrapped = false;
  let changeListener = null;
  // Two INDEPENDENT epochs (1.1.1.3 §P1):
  //   requestSeq  — the RANGE request sequence: competition between range
  //                loads (ensureRange/refresh) only; a newer load
  //                supersedes an older one's state effects.
  //   lifecycleEpoch — the STORE lifecycle generation: bumped by clear()
  //                (operations of the previous state must not land) and by
  //                dispose() (final end — nothing may land afterwards). It
  //                guards by-ID resolutions, which are INDEPENDENT of range
  //                request competition: a plain ensureRange() must NOT
  //                invalidate a pending resolveCalendarItemById(), and a
  //                by-ID resolution must not disturb an in-flight range load.
  let requestSeq = 0;
  let lifecycleEpoch = 0;
  let activeRequest = null;              // { scopeKey, seq, controller, promise }
  const stats = {
    providerCalls: 0, batches: 0, added: 0, updated: 0, unchanged: 0,
    stale: 0, rejected: 0, superseded: 0, aborted: 0, errors: 0,
    validationIssues: []
  };

  const isNewer = (incoming, stored) => {
    const inAt = validInstant(incoming.updatedAt);
    const stAt = validInstant(stored.updatedAt);
    if (inAt && stAt) return inAt > stAt;
    if (inAt) return true;
    if (stAt) return false;
    return true; // both unversioned → deterministic last-write-wins
  };

  const sameCanonical = (a, b) => {
    const strip = (item) => JSON.stringify(item, (key, value) => key.startsWith('_') ? undefined : value);
    return strip(a) === strip(b);
  };

  function upsert(item) {
    if (validateOnLoad) {
      const issues = validateCalendarItem(item);
      const errors = issues.filter((entry) => entry.severity === 'error');
      if (errors.length) {
        // Records violating integrity never enter the main data silently —
        // they are rejected into a diagnostic state and reported loudly.
        errors.forEach((entry) => recordDiagnostic({ id: item.id, code: entry.code, message: entry.message }));
        stats.rejected += 1;
        logger.error('[calendar-data-store] rejected record:',
          `${item.id}: ${errors.map((entry) => entry.code).join(', ')}`);
        return 'rejected';
      }
    }
    const stored = canonicalById.get(item.id);
    if (!stored) {
      canonicalById.set(item.id, { ...item, _fetchedAt: new Date().toISOString() });
      stats.added += 1;
      return 'added';
    }
    if (sameCanonical(stored, item)) {
      stats.unchanged += 1;
      return 'unchanged'; // idempotent reload — no duplicate, no churn
    }
    if (!isNewer(item, stored)) {
      stats.stale += 1;
      if (validInstant(item.updatedAt)) {
        logger.warn('[calendar-data-store] stale record ignored:',
          `${item.id} (updatedAt ${item.updatedAt} ≤ stored ${stored.updatedAt ?? 'unversioned'})`);
      }
      return 'stale';
    }
    canonicalById.set(item.id, { ...item, _fetchedAt: new Date().toISOString() });
    stats.updated += 1;
    return 'updated';
  }

  function ingest(items) {
    let added = 0;
    let updated = 0;
    const issues = [];
    for (const item of items || []) {
      const outcome = upsert(item);
      if (outcome === 'added') added += 1;
      if (outcome === 'updated') updated += 1;
      if (validateOnLoad && outcome !== 'rejected') {
        issues.push(...validateCalendarItem(canonicalById.get(item.id) ?? item));
      }
    }
    stats.validationIssues = issues;
    return { added, updated };
  }

  // Batch read: cached per-record projections with the same diagnostics.
  function projectAllCached(canonicals) {
    const items = [];
    const rejected = [];
    for (const canonical of canonicals) {
      try {
        items.push(projectCached(canonical));
      } catch (error) {
        rejected.push({ id: error.itemId ?? canonical?.id ?? null, code: 'projection', message: error.message });
      }
    }
    return { items, rejected };
  }

  // Diagnostics are bounded: the same record/problem is recorded once.
  const diagnosticKeys = new Set();
  function recordDiagnostic(entry) {
    const key = `${entry.id}|${entry.code}`;
    if (diagnosticKeys.has(key)) return;
    diagnosticKeys.add(key);
    rejectedRecords.push(entry);
  }

  /**
   * Abort and discard the in-flight RANGE request: bump the range request
   * sequence so its late response can never mutate the store, abort its
   * controller when the provider supports it, and drop the reference.
   * This touches ONLY the range epoch — by-ID resolutions are independent
   * of range request competition (1.1.1.3 §P1).
   */
  function abortActiveRequest() {
    if (!activeRequest) return;
    requestSeq += 1; // any in-flight range seq is now stale
    activeRequest.controller?.abort();
    activeRequest = null;
    stats.superseded += 1;
  }

  function isScopeCovered(scope) {
    if (scope.kind === 'unbounded') return false;
    const families = coveredScopes.get(scope.family) || { calendar: [], instant: [] };
    return scope.intervals.every(({ kind, start, end }) =>
      covers(kind === 'calendar' ? families.calendar : families.instant, start, end));
  }

  /** Record coverage per (family, interval kind). */
  function markCovered(scope) {
    const families = coveredScopes.get(scope.family) || { calendar: [], instant: [] };
    for (const interval of scope.intervals) {
      const list = interval.kind === 'calendar' ? families.calendar : families.instant;
      const adjacentGap = interval.kind === 'calendar'
        ? (end) => addDaysKey(end, 1)
        : (end) => end; // instant windows: containment only, no merging
      const next = addInterval(list, interval.start, interval.end, adjacentGap);
      if (interval.kind === 'calendar') families.calendar = next;
      else families.instant = next;
    }
    coveredScopes.set(scope.family, families);
  }

  async function ensureRange(query = {}, options = {}) {
    if (disposed) {
      return { status: 'idle', added: 0, updated: 0, fromCache: false, disposed: true };
    }
    const scope = scopeOf(query);
    if (!options.force && isScopeCovered(scope)) {
      return { status, added: 0, updated: 0, fromCache: true };
    }

    // Reuse an in-flight request for the same scope key (identical query).
    // A FORCED refresh never reuses it — freshness must come from a NEW
    // provider call, and the older in-flight answer is discarded so it can
    // never overwrite the fresh result (§P5).
    if (!options.force && activeRequest && activeRequest.scopeKey === scope.key) {
      return activeRequest.promise;
    }

    // Any new request supersedes any in-flight one (different scope, or a
    // forced refresh): abort it and discard its late result — it can never
    // overwrite this request's state.
    abortActiveRequest();

    const seq = ++requestSeq;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    status = 'loading';

    const promise = (async () => {
      stats.providerCalls += 1;
      stats.batches += 1;
      try {
        const response = await provider.loadCalendarRange(query, { signal: controller?.signal });
        if (seq !== requestSeq) {
          // A newer request superseded this one — a late response must
          // never be applied (the June answer cannot touch August).
          return { status, added: 0, updated: 0, fromCache: false, superseded: true };
        }
        const { items, complete } = normalizeLoadResponse(response);
        const { added, updated } = ingest(items);
        if (complete) {
          markCovered(scope);
          status = items.length ? 'loaded' : 'empty';
          lastError = null;
        } else {
          // Pagination incomplete — data ingested, but the range is NOT
          // covered; the first page is never a full load.
          status = 'partial';
        }
        if ((added > 0 || updated > 0) && typeof changeListener === 'function') changeListener();
        return { status, added, updated, fromCache: false, complete };
      } catch (error) {
        if (isAbortError(error)) {
          stats.aborted += 1;
          return { status, added: 0, updated: 0, fromCache: false, aborted: true };
        }
        if (seq !== requestSeq) {
          return { status, added: 0, updated: 0, fromCache: false, superseded: true };
        }
        // Errors never remove previously loaded data and never mark a
        // range as loaded — the range simply stays "not covered".
        status = 'error';
        lastError = error;
        stats.errors += 1;
        return { status, added: 0, updated: 0, fromCache: false, error };
      } finally {
        if (activeRequest?.promise === promise) activeRequest = null;
      }
    })();

    activeRequest = { scopeKey: scope.key, seq, controller, promise };
    return promise;
  }

  return {
    /** Initial load of the dataset window (idempotent while covered). */
    async bootstrap(query) {
      const result = await ensureRange(query);
      bootstrapped = true;
      return result;
    },

    ensureRange,

    /** Drop coverage for a scope's family (items are kept — soft invalidation). */
    invalidate(query = {}) {
      coveredScopes.delete(scopeOf(query).family);
    },

    /**
     * FORCED reload (1.1.1 §P5): invalidate coverage, then a NEW provider
     * call — an identical request still in flight is NEVER reused (its
     // promise cannot prove freshness) and is aborted/discarded instead, so
     // the older answer can never overwrite the fresh result. A failed
     // refresh keeps the previous valid data and leaves the scope
     // invalidated. ensureRange() keeps the softer contract: covered → no
     // call; identical in-flight → shared promise.
     */
    async refresh(query = {}, options = {}) {
      this.invalidate(query);
      return ensureRange(query, { ...options, force: true });
    },

    /**
     * Full lifecycle reset (1.1.1 §P3): items, coverage, diagnostics AND the
     * active request — the epoch is bumped so a request still in flight
     * resolves as aborted/ignored and can never re-add data or restore
     * coverage into the cleared store. Its promise settles (never rejects
     * unhandled, never hangs) and the store is immediately ready for new
     * requests. A provider that ignores AbortSignal is covered by the same
     * epoch guard: the late response is discarded regardless.
     */
    clear() {
      // Lifecycle generation bump (1.1.1.3 §P1): invalidates operations of
      // the PREVIOUS store state — including an in-flight by-ID resolution
      // (even when no range request is active, which the old guard missed)
      // — so a late answer cannot land in the cleared store.
      lifecycleEpoch += 1;
      abortActiveRequest();
      canonicalById.clear();
      coveredScopes.clear();
      diagnosticKeys.clear();
      rejectedRecords.length = 0;
      status = 'idle';
      lastError = null;
      bootstrapped = false;
    },

    /**
     * FINAL lifecycle shutdown (1.1.1.2 §P1) — the counterpart of clear():
     * clear() resets the data and the store KEEPS WORKING; dispose() ends
     * the store's lifecycle for good. Idempotent: repeated calls (and calls
     * after an already-settled lifecycle) are safe no-ops. It aborts the
     * in-flight request, bumps the epoch so any late answer — loadCalendar-
     * Range AND getCalendarItemById — is discarded even when the provider
     * ignores AbortSignal, and drops the change listener so a disposed
     * store can never re-render the UI. Later ensureRange/refresh calls
     * settle as { disposed: true }; by-id resolution settles as null. The
     * store-instance rebuild never inherits state from a disposed store.
     */
    dispose() {
      if (disposed) return; // idempotent
      disposed = true;
      lifecycleEpoch += 1; // final generation — nothing started before may land
      abortActiveRequest();
      canonicalById.clear();
      coveredScopes.clear();
      diagnosticKeys.clear();
      rejectedRecords.length = 0;
      status = 'idle';
      lastError = null;
      changeListener = null;
      bootstrapped = false;
    },

    /** True after dispose() — used by lifecycle tests and diagnostics. */
    isDisposed() {
      return disposed;
    },

    /** Synchronous reads — projected Calendar View Models, stable order. */
    getItems() {
      const { items, rejected } = projectAllCached([...canonicalById.values()]);
      for (const entry of rejected) {
        recordDiagnostic(entry);
        logger.error('[calendar-data-store] unprojectable record:', entry.message);
      }
      return items;
    },

    getItemById(id) {
      const canonical = canonicalById.get(id);
      if (!canonical) return null;
      try {
        return projectCached(canonical);
      } catch (error) {
        recordDiagnostic({ id, code: 'projection', message: error.message });
        logger.error('[calendar-data-store] unprojectable record:', error.message);
        return null;
      }
    },

    /**
     * Unified async resolution by ID (§P5): store first (no provider call
     * when loaded), provider fallback for events outside loaded ranges.
     * Returns the PROJECTED item, or null when the provider has no such
     * entity (Not Found). Provider errors propagate — they are never
     * reported as "not found". The resolved record is validated and stored
     * (canonical; no coverage claim), so deep links and search results
     * open through exactly one mechanism.
     */
    async resolveCalendarItemById(id, { signal } = {}) {
      if (disposed) return null;
      const cached = canonicalById.get(id);
      if (cached) return projectCached(cached);
      // LIFECYCLE epoch guard (1.1.1.3 §P1): only a clear()/dispose()/
      // replacement ends this resolution's validity. A concurrent RANGE
      // request (ensureRange/refresh) bumps requestSeq — NOT this guard —
      // so a calendar load can no longer null out an unrelated by-ID open.
      const epoch = lifecycleEpoch;
      const canonical = await provider.getCalendarItemById(id, { signal });
      if (disposed || epoch !== lifecycleEpoch) {
        // The store was cleared/disposed/replaced mid-resolution: the
        // answer is discarded — never ingested, never re-rendered.
        return null;
      }
      if (!canonical) return null;
      const outcome = upsert(canonical);
      if (outcome === 'rejected') {
        throw new Error(`Calendar item ${id} was rejected by validation (see getRejectedRecords())`);
      }
      if (typeof changeListener === 'function' && (outcome === 'added' || outcome === 'updated')) changeListener();
      return projectCached(canonicalById.get(id));
    },

    /** Coverage check for a query scope. */
    isRangeLoaded(query = {}) {
      return isScopeCovered(scopeOf(query));
    },

    isBootstrapped() {
      return bootstrapped;
    },

    getState() {
      return {
        status, lastError, itemCount: canonicalById.size,
        coveredScopes: [...coveredScopes.entries()].map(([family, { calendar, instant }]) => ({
          family, calendar, instant
        }))
      };
    },

    getStats() {
      return { ...stats, itemCount: canonicalById.size, inFlight: activeRequest ? 1 : 0 };
    },

    getValidationReport() {
      return stats.validationIssues;
    },

    /** Diagnostic state for records rejected by validation or projection. */
    getRejectedRecords() {
      return [...rejectedRecords];
    },

    /** Search passthrough — transient, never cached, projected for the UI. */
    async search(query, options) {
      const response = await provider.search(query, options);
      const { items, rejected } = projectAll(Array.isArray(response) ? response : []);  // transient — no cache
      for (const entry of rejected) logger.error('[calendar-data-store] unprojectable search record:', entry.message);
      return items;
    },

    /** The application's re-render hook — fires when the data changes. */
    setOnItemsChanged(listener) {
      changeListener = listener;
    },

    /** Direct provider entity lookups (catalog data, not calendar items). */
    async getCompetitionById(id) {
      return provider.getCompetitionById(id);
    },

    async getEditionById(id) {
      return provider.getEditionById(id);
    },

    async getEditionsByCompetitionId(competitionId) {
      return provider.getEditionsByCompetitionId(competitionId);
    },

    async getParticipants(query) {
      return provider.getParticipants(query);
    }
  };
}
