// Date, time and timezone helpers.
// All display-zone conversion goes through Intl with an explicit IANA zone
// so daylight-saving transitions are handled by the platform, never by
// fixed offsets. Date-only ("all-day") events stay plain YYYY-MM-DD keys
// and never pass through timezone conversion.
//
// Calendar-scale contract (stabilized):
//   • One scale zone: state.timezone 'utc' → UTC, otherwise the user's
//     local zone. The former per-event "event" mode no longer positions
//     events on the shared scale; venue time is extra information only.
//   • Timed events occupy the half-open instant interval [start, end).
//     An event ending exactly at local midnight therefore occupies the
//     previous day only — never the next one.
//   • Local days are real intervals (23, 24 or 25 hours on DST days);
//     geometry is computed from absolute instants against dayBounds().
import { state } from './state.js';
import { getIntlLocale, t } from '../i18n/index.js';

const pad = (value) => String(value).padStart(2, '0');

export const dateKey = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

export const parseDateKey = (key) => {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(year, month - 1, day);
};

export const addDays = (date, amount) => {
  const next = new Date(date);
  next.setDate(next.getDate() + amount);
  return next;
};

export const startOfWeek = (date) => {
  const start = new Date(date);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  return start;
};

export const weekDates = (date) => {
  const start = startOfWeek(date);
  return Array.from({ length: 7 }, (_, index) => addDays(start, index));
};

export const getWeekDates = () => weekDates(state.cursor);

/** Monday-first 6×7 matrix of Dates covering the cursor month. */
export function monthMatrix(date) {
  const first = new Date(date.getFullYear(), date.getMonth(), 1);
  const gridStart = addDays(first, -((first.getDay() + 6) % 7));
  return Array.from({ length: 42 }, (_, index) => addDays(gridStart, index));
}

export const daysInMonth = (year, month) => new Date(year, month + 1, 0).getDate();

/**
 * Precisely timed events carry an absolute instant interval. Normalized
 * CalendarItems (data-access layer) are recognized through their
 * temporalSpec; legacy demo records through `kind`. Both paths have
 * identical semantics — the spec is canonical, `kind` is a display mirror.
 */
export const timed = (event) => event.temporalSpec
  ? event.temporalSpec.type === 'instant'
  : event.kind === 'timed';

/** Events with a known date but no confirmed start time. */
export const timeTbc = (event) => event.timeConfirmationStatus
  ? event.timeConfirmationStatus === 'tbc' && !timed(event)
  : event.kind === 'tbc';

// The user's local zone, resolved once per session: this is called for
// every event-key computation (see eventStartKey/eventEndKey), and an
// Intl.DateTimeFormat construction per call dominated render time.
let cachedLocalZone = null;
const localZone = () => cachedLocalZone ??= Intl.DateTimeFormat().resolvedOptions().timeZone;

// Small formatter caches: dayBounds/hourMarks and the month grid call the
// zone helpers for every visible day, and formatter construction dominates
// the cost. Cache key is the zone (locale/options are fixed per helper).
const offsetFormatters = new Map();
const keyFormatters = new Map();
const markFormatters = new Map();

/**
 * The single zone the whole calendar scale is rendered in: axes, bucketing
 * and event geometry all use this zone. The "event" mode never positions
 * events on the scale — venue time is additional detail information.
 */
export const scaleZone = () => state.timezone === 'utc' ? 'UTC' : localZone();

/** Zone used by every calendar-scale computation (kept name for call sites). */
export function zoneFor() {
  return scaleZone();
}

/** The venue's own zone — display-only, never used for scale geometry. */
export const venueZone = (event) => event.tz || localZone();

/** The zone the calendar itself is rendered in (for axes and bucketing). */
export const displayZone = () => scaleZone();

/** Calendar date key of an instant, in a specific IANA zone (DST-safe). */
export function keyInZone(value, zone) {
  let formatter = keyFormatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit'
    });
    keyFormatters.set(zone, formatter);
  }
  const values = Object.fromEntries(formatter.formatToParts(new Date(value)).map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

/**
 * UTC offset of an instant in a zone, in milliseconds.
 * Works through Intl only — no offset tables, no fixed offsets.
 */
export function zoneOffsetMs(value, zone) {
  let formatter = offsetFormatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: zone, timeZoneName: 'shortOffset'
    });
    offsetFormatters.set(zone, formatter);
  }
  const name = formatter.formatToParts(new Date(value)).find((part) => part.type === 'timeZoneName')?.value || 'GMT';
  const match = name.match(/GMT([+-])(\d{1,2})(?::(\d{2}))?/);
  if (!match) return 0;
  const sign = match[1] === '-' ? -1 : 1;
  return sign * (Number(match[2]) * 60 + Number(match[3] || 0)) * 60000;
}

/**
 * Gregorian key arithmetic — pure calendar math, independent of any
 * timezone. Unlike Date/setDate stepping, it can represent dates a zone
 * skipped entirely (Pacific/Apia 2011-12-30), which local Date objects
 * normalize away.
 */
export const addDaysKey = (key, amount) => {
  const [year, month, day] = key.split('-').map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day + amount));
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`;
};

/** Calendar key of the day after `key` (plain Gregorian arithmetic). */
export const nextDateKey = (key) => addDaysKey(key, 1);

/** Gregorian weekday (0=Sunday) of a date key — never zone-dependent. */
export const utcWeekday = (key) => new Date(key + 'T00:00:00Z').getUTCDay();

/** Monday-first 7 keys of the week containing `anchorKey`. */
export const weekKeysOf = (anchorKey) => {
  const monday = addDaysKey(anchorKey, -((utcWeekday(anchorKey) + 6) % 7));
  return Array.from({ length: 7 }, (_, index) => addDaysKey(monday, index));
};

/** Monday-first 42 keys covering the month, Gregorian-continuous. */
export const monthGridKeys = (year, month) => {
  const first = `${year}-${pad(month + 1)}-01`;
  const start = addDaysKey(first, -((utcWeekday(first) + 6) % 7));
  return Array.from({ length: 42 }, (_, index) => addDaysKey(start, index));
};

/**
 * Earliest instant whose local date in `zone` is `key`, or null when that
 * local date does not exist at all (e.g. Pacific/Apia 2011-12-30).
 *
 * Candidate instants are derived from every UTC offset in effect around the
 * requested date — each local midnight maps back to `utcMidnight - offset`,
 * and a skipped midnight starts exactly at the transition instant, which is
 * `utcMidnight - offsetBefore`. Every candidate is then CONFIRMED by actually
 * formatting the instant in the zone and checking its year/month/day: an
 * arithmetically plausible instant is never trusted on its own. The earliest
 * confirmed instant wins, which selects the FIRST occurrence of a repeated
 * local midnight and rejects candidates that still belong to the previous
 * local date (e.g. America/Santiago 2027-09-05 must start at 04:00Z).
 */
function dayStartMs(key, zone) {
  const [year, month, day] = key.split('-').map(Number);
  const utcMidnight = Date.UTC(year, month - 1, day);
  const offsets = new Set();
  const probe = (ms) => offsets.add(zoneOffsetMs(ms, zone));
  // ±36 h safely covers the previous and next local day for any offset (±14 h).
  probe(utcMidnight - 36 * 3600000);
  probe(utcMidnight - 12 * 3600000);
  probe(utcMidnight);
  probe(utcMidnight + 12 * 3600000);
  probe(utcMidnight + 36 * 3600000);
  // Refine with offsets observed at each candidate and its immediate
  // neighbours, so a transition hidden exactly at a boundary is never missed.
  for (let pass = 0; pass < 3; pass++) {
    for (const offset of [...offsets]) {
      const candidate = utcMidnight - offset;
      probe(candidate - 1);
      probe(candidate);
      probe(candidate + 1);
    }
  }
  let start = null;
  for (const offset of offsets) {
    const candidate = utcMidnight - offset;
    if (keyInZone(candidate, zone) === key && (start === null || candidate < start)) start = candidate;
  }
  return start;
}

/**
 * Start of the first existing local date at or after `key` in `zone`
 * (scans forward at most a week), or null. Backs the Z1 zero boundary: a
 * fully skipped local date collapses onto the transition instant, which is
 * exactly where the next existing local date begins.
 */
function firstExistingStart(key, zone) {
  let current = key;
  for (let index = 0; index < 8; index++) {
    const start = dayStartMs(current, zone);
    if (start !== null) return start;
    current = nextDateKey(current);
  }
  return null;
}

/**
 * Real interval of one local calendar day in a zone, as absolute instants.
 * Handles DST days of 23, 24 and 25 hours and larger political shifts
 * (Lord Howe ±30 min, Troll ±2 h), zones whose midnight is skipped, and
 * fully skipped dates (policy Z1): a date that never existed in the zone
 * returns a ZERO-length interval at the transition instant — never a
 * fictitious day borrowed from the previous or next local date.
 */
export function dayBounds(key, zone) {
  const start = dayStartMs(key, zone);
  if (start === null) {
    // Z1: the local date does not exist. Zero interval at the boundary
    // where the calendar jumped over it (e.g. 2011-12-30T10:00:00.000Z).
    const boundary = firstExistingStart(key, zone);
    const [year, month, day] = key.split('-').map(Number);
    const fallback = Date.UTC(year, month - 1, day, 12);
    const ms = boundary === null ? fallback : boundary;
    return { startMs: ms, endMs: ms, lengthMs: 0 };
  }
  let end = dayStartMs(nextDateKey(key), zone);
  if (end === null) {
    // The NEXT local date is the one that does not exist: this day ends
    // where the first later existing date begins (the transition instant).
    end = firstExistingStart(nextDateKey(key), zone);
  }
  if (end === null || end < start) end = start;
  return { startMs: start, endMs: end, lengthMs: end - start };
}

/**
 * True when the local calendar date exists in the zone. A cheap offset
 * pre-filter (a ≥ 24 h offset shift inside one UTC day — a dateline jump)
 * keeps normal days at two Intl calls; only flagged days run the full search.
 */
export function localDateExists(key, zone) {
  const [year, month, day] = key.split('-').map(Number);
  const midnight = Date.UTC(year, month - 1, day);
  const jump = Math.abs(zoneOffsetMs(midnight, zone) - zoneOffsetMs(midnight + 86400000, zone));
  return jump < 86400000 || dayStartMs(key, zone) !== null;
}

/**
 * True hour marks of one local day: one mark per elapsed hour, labelled
 * with the local wall time at that instant. On the autumn transition the
 * repeated hour appears twice and the second occurrence carries its UTC
 * offset so the two identical wall readings stay distinguishable. On the
 * spring transition the skipped hour simply does not exist.
 */
export function hourMarks(key, zone) {
  const { startMs, endMs, lengthMs } = dayBounds(key, zone);
  if (lengthMs <= 0) return []; // Z1: a skipped date has no hours at all
  let formatter = markFormatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone, hour: '2-digit', minute: '2-digit',
      hour12: false, timeZoneName: 'shortOffset'
    });
    markFormatters.set(zone, formatter);
  }
  const marks = [];
  let previousLabel = null;
  for (let hour = 0; ; hour++) {
    const ms = startMs + hour * 3600000;
    if (ms >= endMs) break;
    const parts = formatter.formatToParts(new Date(ms));
    const get = (type) => parts.find((part) => part.type === type)?.value || '';
    let label = `${get('hour')}:${get('minute')}`;
    if (label === previousLabel) label += ` ${get('timeZoneName').replace('GMT', 'UTC')}`;
    marks.push({ fraction: hour * 3600000 / lengthMs, label, ms });
    previousLabel = `${get('hour')}:${get('minute')}`;
  }
  return marks;
}

const instantStartOf = (event) => event.temporalSpec?.startAt ?? event.start;
const instantEndOf = (event) => event.temporalSpec?.endAt ?? event.end;

/** Inclusive calendar start key of a date-only item (spec or legacy). */
const dateStartKeyOf = (event) => {
  const spec = event.temporalSpec;
  if (!spec) return event.start ?? null;
  if (spec.type === 'date') return spec.date;
  if (spec.type === 'date_range') return spec.startDate;
  return null; // unknown temporal — no calendar position yet
};

/** Inclusive calendar end key of a date-only item (spec or legacy). */
const dateEndKeyOf = (event) => {
  const spec = event.temporalSpec;
  if (!spec) return event.end ?? null;
  if (spec.type === 'date') return spec.date;
  if (spec.type === 'date_range') return spec.endDate;
  return null;
};

export const eventStartKey = (event) => timed(event)
  ? keyInZone(instantStartOf(event), zoneFor(event))
  : dateStartKeyOf(event);

/**
 * The LAST calendar day a timed event actually occupies. Timed events use
 * the half-open interval [start, end): an event ending exactly at local
 * midnight returns the previous day, so it never bleeds into the next one.
 * Date-only events keep their inclusive stored end key.
 */
export const eventEndKey = (event) => timed(event)
  ? keyInZone(new Date(new Date(instantEndOf(event)).getTime() - 1), zoneFor(event))
  : dateEndKeyOf(event);

/** Wall-clock minutes since midnight of an instant in a zone. */
export function minutesOfDay(value, zone) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, hour: '2-digit', minute: '2-digit', hour12: false
  }).formatToParts(new Date(value));
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return Number(values.hour) * 60 + Number(values.minute);
}

/** Absolute duration in minutes (timezone-independent, DST-safe). */
export const durationMinutes = (event) =>
  timed(event) ? Math.round((new Date(event.end) - new Date(event.start)) / 60000) : 0;

export function durationLabel(minutes) {
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (hours && mins) return `${hours}${t('common.hourShort')} ${mins}${t('common.minuteShort')}`;
  if (hours) return `${hours}${t('common.hourShort')}`;
  return `${mins}${t('common.minuteShort')}`;
}

export function eventTime(event, property = 'start', zone = zoneFor(event)) {
  if (!timed(event)) return t(timeTbc(event) ? 'common.timeTbc' : 'common.allDay');
  return new Intl.DateTimeFormat(getIntlLocale(), {
    timeZone: zone, hour: '2-digit', minute: '2-digit', hour12: false
  }).format(new Date(event[property]));
}

/** Venue-local time — additional information, never scale geometry. */
export function venueTime(event, property = 'start') {
  return eventTime(event, property, venueZone(event));
}

/**
 * Gregorian label of a date key. A key IS a calendar date, so it is parsed
 * and formatted in UTC — identical output for every real zone and still
 * correct for dates the selected timezone skipped entirely.
 */
export function dateLabel(key, options = { weekday: 'long', month: 'long', day: 'numeric' }) {
  return new Intl.DateTimeFormat(getIntlLocale(), { ...options, timeZone: 'UTC' })
    .format(new Date(key + 'T00:00:00Z'));
}

export function monthLabel(monthIndex, options = { month: 'long' }) {
  return new Intl.DateTimeFormat(getIntlLocale(), options).format(new Date(2027, monthIndex, 1));
}

export const weekdayLabels = (options = { weekday: 'short' }) => {
  const monday = new Date(2027, 0, 4);
  return Array.from({ length: 7 }, (_, index) =>
    new Intl.DateTimeFormat(getIntlLocale(), options).format(addDays(monday, index)));
};

export function eventSort(first, second) {
  if (timed(first) !== timed(second)) return timed(first) ? 1 : -1;
  return eventStartKey(first).localeCompare(eventStartKey(second)) ||
    (timed(first) ? first.start.localeCompare(second.start) : first.title.localeCompare(second.title));
}

export const shortTime = (event) => timed(event) ? eventTime(event) : t(timeTbc(event) ? 'common.timeTbc' : 'common.allDay');

export function spanLabel(event) {
  const start = eventStartKey(event);
  const end = eventEndKey(event);
  return start === end
    ? dateLabel(start, { month: 'short', day: 'numeric', year: 'numeric' })
    : `${dateLabel(start, { month: 'short', day: 'numeric' })} – ${dateLabel(end, { month: 'short', day: 'numeric', year: 'numeric' })}`;
}

/** Five-level heat ramp used by the Year overview. */
export const heatLevel = (count) => (count <= 0 ? 0 : count <= 2 ? 1 : count <= 4 ? 2 : count <= 6 ? 3 : 4);
