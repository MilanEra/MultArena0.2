// Calendar Data Access Layer — the Provider Contract (Phase 1).
//
// A provider is the ONLY component that knows WHERE calendar data comes
// from. Everything above it (store, selectors, views) works with normalized
// CalendarItems and never imports a data source directly.
//
// Contract (all methods are async and return Promises):
//
//   loadCalendarRange(query, options) → Promise<CalendarItem[]>
//     query = {
//       dateRange:      { from: 'YYYY-MM-DD', to: 'YYYY-MM-DD' },  // inclusive
//       instantRange?:  { startAt: ISO-UTC, endAt: ISO-UTC },       // half-open [startAt, endAt)
//       displayTimeZone?: IANA zone id — context for bucketing when
//                         only dateRange is given. The provider must NOT
//                         reinterpret local days the client already fixed.
//       filters?:       { sportIds: [...] }
//     }
//     options = { signal?: AbortSignal }
//     Semantics (refined in 1.1.1 §P2 and 1.1.1.2 §P2):
//       • date / date_range items are selected by INCLUSIVE calendar overlap
//         with dateRange;
//       • instant items are selected by HALF-OPEN instant overlap with
//         instantRange when it is given, otherwise by their calendar keys
//         in displayTimeZone against dateRange;
//       • a query may carry BOTH ranges: each temporal kind then applies its
//         own condition (both are part of the store's scope identity);
//       • PURE INSTANT query (instantRange WITHOUT dateRange): ONLY timed
//         entities intersecting the window are returned — date/date_range
//         entities are NOT auto-included; a missing dateRange never means
//         "no filtering";
//       • a MALFORMED instantRange (unparseable or inverted bounds) matches
//         nothing (an empty page — never the whole dataset) and, in a
//         combined query, EXCLUDES timed entities entirely instead of
//         silently falling back to calendar selection (1.1.1.3 §P2) —
//         date/date_range entities are still selected by a valid
//         dateRange;
//       • touching instant boundaries (end == window.start or start ==
//         window.end) do NOT count as overlap;
//       • an empty result is a valid, successful response.
//
//   getCalendarItemById(id, options)     → Promise<CalendarItem | null>
//   getCompetitionById(id)               → Promise<Competition | null>
//   getEditionById(id)                   → Promise<CompetitionEdition | null>
//   getEditionsByCompetitionId(id)       → Promise<CompetitionEdition[]>
//   getParticipants(query)               → Promise<Participant[]>
//   search(query, options)               → Promise<CalendarItem[]>
//
// Errors: providers reject with Error (AbortError for cancelled loads).
// They never "succeed" with a stub payload when a real dataset is missing.
//
// Providers do NOT compute calendar geometry — dayBounds/hourMarks/daySpan/
// lanes/conflicts stay in the calendar engine, unchanged.

export const PROVIDER_METHODS = [
  'loadCalendarRange',
  'getCalendarItemById',
  'getCompetitionById',
  'getEditionById',
  'getEditionsByCompetitionId',
  'getParticipants',
  'search'
];

/**
 * Throws a descriptive error when a candidate provider does not implement
 * the contract. Used by the store and by the provider contract tests.
 */
export function assertProviderContract(provider, label = 'provider') {
  if (!provider || typeof provider !== 'object') {
    throw new Error(`${label}: a provider must be an object`);
  }
  const missing = PROVIDER_METHODS.filter((method) => typeof provider[method] !== 'function');
  if (missing.length) {
    throw new Error(`${label}: missing provider contract methods: ${missing.join(', ')}`);
  }
  return true;
}

/** True when an error came from an aborted request. */
export const isAbortError = (error) => error?.name === 'AbortError';
