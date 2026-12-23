// Canonical → Calendar View Projection (Phase 1.1 §P4).
//
// ONE central, pure, deterministic module that turns a canonical
// CalendarItem (see DATA_MODEL_V1.md) into the shape the existing calendar
// engine and the Day / Week / Month / Year / Agenda views consume.
//
// Rules:
//   • the canonical model stays the single source of truth — the projection
//     is DERIVED and never persisted as a second source;
//   • the input is never mutated; a new object is returned;
//   • `kind` / `start` / `end` are DERIVED from temporalSpec +
//     timeConfirmationStatus — they are view geometry, NOT an entity type;
//   • no hidden timezone conversions: instant items keep their absolute UTC
//     instants verbatim, date items keep their calendar keys verbatim;
//   • no fictive times for date-only data;
//   • invalid input throws a descriptive error — no silent skips, no NaN.

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

const isValidDateKey = (key) => {
  if (!DATE_KEY.test(String(key || ''))) return false;
  const [year, month, day] = key.split('-').map(Number);
  // Rollover (e.g. 2027-06-31) must not pass as a real calendar date.
  const utc = new Date(Date.UTC(year, month - 1, day));
  return utc.getUTCFullYear() === year && utc.getUTCMonth() === month - 1 && utc.getUTCDate() === day;
};

const isValidInstant = (value) => ISO_INSTANT.test(String(value || '')) && !Number.isNaN(Date.parse(value));

/**
 * Validate a temporal specification at the projection boundary.
 * Returns null when valid; a string reason when not.
 */
export function temporalSpecProblem(spec) {
  if (!spec || typeof spec !== 'object') return 'temporalSpec is missing';
  switch (spec.type) {
    case 'instant':
      if (!isValidInstant(spec.startAt) || !isValidInstant(spec.endAt)) {
        return 'instant spec requires valid absolute UTC startAt/endAt instants';
      }
      if (!(Date.parse(spec.endAt) > Date.parse(spec.startAt))) {
        return 'instant spec must have endAt after startAt (half-open [startAt, endAt))';
      }
      if ('date' in spec || 'startDate' in spec) {
        return 'instant spec must not carry calendar date fields (mixed temporal data)';
      }
      return null;
    case 'date':
      if ('startAt' in spec || 'endAt' in spec) {
        return 'date spec must not carry artificial UTC instants (mixed temporal data)';
      }
      return isValidDateKey(spec.date) ? null : 'date spec requires a valid YYYY-MM-DD date';
    case 'date_range':
      if ('startAt' in spec || 'endAt' in spec) {
        return 'date_range spec must not carry artificial UTC instants (mixed temporal data)';
      }
      if (!isValidDateKey(spec.startDate) || !isValidDateKey(spec.endDate)) {
        return 'date_range spec requires valid YYYY-MM-DD bounds';
      }
      if (spec.startDate > spec.endDate) return 'date_range spec must have startDate before endDate';
      return null;
    case 'unknown':
      return null; // valid canonical state — but has no calendar projection yet
    default:
      return `unknown temporalSpec.type: ${spec.type}`;
  }
}

/** Error thrown when a canonical record cannot be projected. */
export class ProjectionError extends Error {
  constructor(id, reason) {
    super(`Calendar View Projection failed for ${id ?? '(no id)'}: ${reason}`);
    this.name = 'ProjectionError';
    this.itemId = id ?? null;
  }
}

/**
 * Project a canonical CalendarItem into a Calendar View Model — the derived
 * object the calendar engine renders. Canonical fields are carried over;
 * `kind` / `start` / `end` are derived from the temporal specification.
 *
 * Geometry derivation (§6.3):
 *   instant                  → kind 'timed' (precise interval)
 *   date + tbc               → kind 'tbc'  (known date, unconfirmed time)
 *   date + confirmed         → kind 'multi' (all-day, single calendar day)
 *   date_range               → kind 'multi' (multi-day window)
 *   unknown                  → no calendar position: start/end null, kind 'tbc'
 *
 * entityType is NEVER derived from geometry: Event Overlap depends on the
 * confirmed entity type (competition_edition), not on the temporal form.
 */
export function toCalendarViewItem(canonicalItem) {
  if (!canonicalItem || typeof canonicalItem !== 'object') {
    throw new ProjectionError(null, 'record is not an object');
  }
  const spec = canonicalItem.temporalSpec;
  const problem = temporalSpecProblem(spec);
  if (problem) throw new ProjectionError(canonicalItem.id, problem);
  if (!canonicalItem.id) throw new ProjectionError(null, 'record has no id');

  const view = { ...canonicalItem };

  switch (spec.type) {
    case 'instant':
      // Absolute instants verbatim — the engine parses them; no zone shifts.
      view.kind = 'timed';
      view.start = spec.startAt;
      view.end = spec.endAt;
      break;
    case 'date':
      view.kind = canonicalItem.timeConfirmationStatus === 'tbc' ? 'tbc' : 'multi';
      view.start = spec.date;
      view.end = spec.date;
      break;
    case 'date_range':
      view.kind = 'multi';
      view.start = spec.startDate;
      view.end = spec.endDate;
      break;
    default: // 'unknown' — no calendar position yet; kept out of day buckets
      view.kind = 'tbc';
      view.start = null;
      view.end = null;
      break;
  }
  return view;
}

/**
 * Project a list, collecting failures instead of throwing — for store reads
 * that must keep rendering. Returns { items, rejected } where rejected
 * describes every record that could not be projected (never silently).
 */
export function projectAll(canonicalItems) {
  const items = [];
  const rejected = [];
  for (const item of canonicalItems || []) {
    try {
      items.push(toCalendarViewItem(item));
    } catch (error) {
      rejected.push({ id: error.itemId ?? item?.id ?? null, code: 'projection', message: error.message });
    }
  }
  return { items, rejected };
}
