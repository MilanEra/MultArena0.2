// Normalized calendar data model — canonical enums and item predicates.
//
// This module is the vocabulary of the data-access layer. It deliberately
// contains no I/O and no state: providers, the store, validation and the
// selectors all agree on THESE values.
//
// Key separation (Scalable Architecture Foundation v1, §P3):
//   • entityType            — WHAT the calendar entity is.
//   • temporalSpec          — HOW its time is given (never mixed into type).
//   • timeConfirmationStatus — whether the time information is confirmed.
//   • eventStatus           — the SPORTING status of the event.
//   • verificationStatus    — data provenance quality. Independent of both.

import { keyInZone } from '../core/date-time.js';

export const ENTITY_TYPES = [
  'competition_edition', // a concrete season/edition of a competition
  'match',
  'session',
  'other',
  'unknown' // classification not confirmed — never guessed
];

export const TEMPORAL_TYPES = ['instant', 'date', 'date_range', 'unknown'];

export const TIME_CONFIRMATION_STATUSES = ['confirmed', 'provisional', 'tbc', 'unknown'];

export const EVENT_STATUSES = [
  'scheduled', 'postponed', 'rescheduled', 'cancelled', 'completed', 'live', 'unknown'
];

export const VERIFICATION_STATUSES = ['unverified', 'verified', 'conflicting', 'stale'];

export const SOURCE_TYPES = ['official', 'provider', 'manual', 'other'];

// Universal participant roles (§P4) — not just home/away.
export const PARTICIPANT_ROLES = [
  'home', 'away', 'competitor', 'athlete', 'team', 'constructor', 'relay_member'
];

/** A CalendarItem is precisely timed when it carries an instant interval. */
export const isPreciselyTimedItem = (item) => item?.temporalSpec?.type === 'instant';

/** Instant interval of an item as [startAt, endAt) ISO strings, or null. */
export function instantRangeOf(item) {
  if (!isPreciselyTimedItem(item)) return null;
  const { startAt, endAt } = item.temporalSpec;
  return { startAt, endAt };
}

/**
 * Calendar date keys an item occupies in a zone, { startKey, endKey }.
 * • instant items — keys of their absolute instants in the zone;
 * • date / date_range — the plain calendar keys;
 * • unknown temporal — null (the item has no calendar position yet).
 */
export function itemCalendarKeys(item, zone) {
  const spec = item?.temporalSpec;
  if (!spec) return null;
  if (spec.type === 'instant') {
    return { startKey: keyInZone(spec.startAt, zone), endKey: keyInZone(spec.endAt, zone) };
  }
  if (spec.type === 'date') return { startKey: spec.date, endKey: spec.date };
  if (spec.type === 'date_range') return { startKey: spec.startDate, endKey: spec.endDate };
  return null;
}

/**
 * Calendar keys an item actually OCCUPIES in a zone — the range-query twin
 * of the engine's eventStartKey/eventEndKey: instant items use the
 * half-open end (endAt − 1 ms), so a match ending exactly at local
 * midnight never spills into the next day. Unknown temporal → null.
 */
export function occupiedCalendarKeys(item, zone) {
  const spec = item?.temporalSpec;
  if (!spec) return null;
  if (spec.type === 'instant') {
    return {
      startKey: keyInZone(spec.startAt, zone),
      endKey: keyInZone(new Date(Date.parse(spec.endAt) - 1), zone)
    };
  }
  return itemCalendarKeys(item, zone);
}
