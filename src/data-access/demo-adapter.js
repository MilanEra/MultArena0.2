// Demo-only adapter: turns the fictional demo fixtures into CANONICAL
// CalendarItems and the derived demo Competition/Edition catalog.
//
// This is the ONLY module in src/ that binds the demo dataset into the
// data-access layer. The classification is based exclusively on the
// documented demo semantics (Foundation docs + dataset header):
//
//   • d01–d13 (kind 'multi')  — documented confirmed multi-day series →
//     CalendarItem with entityType 'competition_edition', plus a derived
//     Competition (persistent identity) and CompetitionEdition (this demo
//     period). The EDITION owns the canonical date range; the item's
//     temporalSpec is CONSTRUCTED FROM the edition record — there is no
//     second independent copy of the period (§P4.4).
//   • d50 (kind 'tbc')        — documented separate Match with a confirmed
//     date and TBC time → entityType 'match', temporalSpec date,
//     timeConfirmationStatus 'tbc'.
//   • d23 (kind 'timed')      — documented UNKNOWN entity — stays
//     entityType 'unknown'; NOT reclassified; its precise instant interval
//     (timed geometry) is preserved.
//   • every other timed fixture — the demo set does not document match vs
//     session for these records, so they stay entityType 'unknown'
//     (ambiguous), with a precise instant temporalSpec.
//
// CANONICAL records carry NO legacy display fields (kind/start/end) —
// those are derived per read by the Calendar View Projection
// (projection.js). The canonical fields keep the display contract data
// (title, sport, tier, venue, location, tz, description, translations).
import { EVENTS } from '../data/events.js';
import { toCalendarViewItem } from './projection.js';

/** The single Source entity describing the fictional demo dataset. */
export const DEMO_SOURCE = Object.freeze({
  id: 'demo',
  name: 'MultArena Demo Dataset',
  sourceType: 'manual',
  officialUrl: null,
  reliabilityTier: 'demo'
});

/**
 * The CompetitionEdition for a documented confirmed series — the single
 * owner of the period's canonical calendar bounds.
 */
export function seriesEdition(record) {
  return {
    id: `ed-${record.id}`,
    competitionId: `comp-${record.id}`,
    seasonLabel: record.start.slice(0, 4),
    startDate: record.start,
    endDate: record.end,
    calendarItemId: record.id,
    dataset: 'demo',
    sourceIds: [DEMO_SOURCE.id]
  };
}

function classify(record) {
  // Documented confirmed multi-day series (d01–d13). The temporalSpec is
  // built FROM the edition — the edition stays the single owner of the
  // period, the item's spec is derived from it.
  if (record.kind === 'multi') {
    const edition = seriesEdition(record);
    return {
      entityType: 'competition_edition',
      temporalSpec: { type: 'date_range', startDate: edition.startDate, endDate: edition.endDate },
      timeConfirmationStatus: 'confirmed',
      editionId: edition.id
    };
  }
  // Documented separate match with a confirmed date but no confirmed time.
  if (record.kind === 'tbc') {
    return {
      entityType: 'match',
      temporalSpec: { type: 'date', date: record.start },
      timeConfirmationStatus: 'tbc',
      editionId: null
    };
  }
  // Timed fixtures: precise intervals, entity classification NOT documented
  // (ambiguous between match and session) — d23 stays unknown too.
  return {
    entityType: 'unknown',
    temporalSpec: {
      type: 'instant',
      startAt: new Date(record.start).toISOString(),
      endAt: new Date(record.end).toISOString(),
      timeZoneId: record.tz
    },
    timeConfirmationStatus: 'confirmed',
    editionId: null
  };
}

/** Normalize one demo fixture record into a CANONICAL CalendarItem. */
export function normalizeDemoEvent(record) {
  const canonical = classify(record);
  return {
    id: record.id,
    entityType: canonical.entityType,
    temporalSpec: canonical.temporalSpec,
    timeConfirmationStatus: canonical.timeConfirmationStatus,
    eventStatus: 'scheduled',
    verificationStatus: 'unverified',
    dataset: 'demo',
    sourceIds: [DEMO_SOURCE.id],
    editionId: canonical.editionId,
    participantRefs: [],
    externalIds: [{ provider: 'demo', externalId: record.id, entityId: record.id }],
    // Display-contract data (carried over for the view projection):
    title: record.title,
    sport: record.sport,
    tier: record.tier,
    venue: record.venue,
    location: record.location,
    tz: record.tz,
    description: record.description,
    translations: record.translations
  };
}

let cachedItems = null;
/** All demo fixtures as canonical CalendarItems (stable order, memoized). */
export function buildDemoItems() {
  if (!cachedItems) cachedItems = EVENTS.map(normalizeDemoEvent);
  return cachedItems;
}

let cachedCatalog = null;
/**
 * Derived demo catalog: for every confirmed series a Competition (persistent
 * identity) and its single CompetitionEdition (this demo period). The
 * editions are built FIRST — the item specs derive from them (§P4.4).
 */
export function buildDemoCatalog() {
  if (cachedCatalog) return cachedCatalog;
  const seriesRecords = EVENTS.filter((record) => record.kind === 'multi');
  const editions = seriesRecords.map(seriesEdition);
  const competitions = seriesRecords.map((record) => ({
    id: `comp-${record.id}`,
    name: record.title,
    sport: record.sport,
    dataset: 'demo',
    sourceIds: [DEMO_SOURCE.id]
  }));
  cachedCatalog = Object.freeze({
    competitions: Object.freeze(competitions),
    editions: Object.freeze(editions),
    participants: Object.freeze([]),
    sources: Object.freeze([DEMO_SOURCE])
  });
  return cachedCatalog;
}

let cachedViewItems = null;
/** Demo items projected into the Calendar View Model (as the UI sees them). */
export function buildDemoViewItems() {
  if (!cachedViewItems) cachedViewItems = buildDemoItems().map(toCalendarViewItem);
  return cachedViewItems;
}
