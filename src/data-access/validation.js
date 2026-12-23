// Data validation for normalized calendar records (§P8).
// Intentionally dependency-free: plain module functions, no framework.
//
// Severities:
//   error   — integrity violation (bad id, broken reference, invalid range…)
//   warning — incomplete or ambiguous information (e.g. a match without
//             participants, an unclassified entity)
//   info    — an acceptable, notable state
// Nothing is hidden silently: callers receive every issue, and the store
// logs errors to the console when a batch fails validation.

import { isRegisteredSport } from '../data/sports-registry.js';
import {
  ENTITY_TYPES, EVENT_STATUSES, SOURCE_TYPES, TEMPORAL_TYPES,
  TIME_CONFIRMATION_STATUSES, VERIFICATION_STATUSES
} from './model.js';

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

const isValidDateKey = (key) => {
  if (!DATE_KEY.test(String(key || ''))) return false;
  const [year, month, day] = key.split('-').map(Number);
  // Rollover (e.g. 2027-06-31) must not pass as a real calendar date.
  const utc = new Date(Date.UTC(year, month - 1, day));
  return utc.getUTCFullYear() === year && utc.getUTCMonth() === month - 1 && utc.getUTCDate() === day;
};

const isValidInstant = (value) => ISO_INSTANT.test(String(value || '')) &&
  !Number.isNaN(Date.parse(value));

function isValidZone(zone) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

const issue = (severity, code, message, itemId) => ({ severity, code, message, itemId });

/** Validate one normalized CalendarItem. Returns an array of issues. */
export function validateCalendarItem(item, context = {}) {
  const problems = [];
  const push = (severity, code, message) => problems.push(issue(severity, code, message, item?.id));

  if (!item || typeof item !== 'object') return [issue('error', 'item.missing', 'Item is not an object', null)];

  if (!item.id || typeof item.id !== 'string') push('error', 'item.id', 'Missing or empty id');

  if (!ENTITY_TYPES.includes(item.entityType)) {
    push('error', 'item.entityType', `entityType must be one of: ${ENTITY_TYPES.join(', ')}`);
  } else if (item.entityType === 'unknown') {
    push('info', 'item.entityType.unknown', 'Entity type not confirmed — conservatively unclassified');
  }

  if (!VERIFICATION_STATUSES.includes(item.verificationStatus)) {
    push('error', 'item.verificationStatus', `verificationStatus must be one of: ${VERIFICATION_STATUSES.join(', ')}`);
  }
  if (!EVENT_STATUSES.includes(item.eventStatus)) {
    push('error', 'item.eventStatus', `eventStatus must be one of: ${EVENT_STATUSES.join(', ')}`);
  }
  if (!TIME_CONFIRMATION_STATUSES.includes(item.timeConfirmationStatus)) {
    push('error', 'item.timeConfirmationStatus',
      `timeConfirmationStatus must be one of: ${TIME_CONFIRMATION_STATUSES.join(', ')}`);
  }

  const spec = item.temporalSpec;
  if (!spec || !TEMPORAL_TYPES.includes(spec.type)) {
    push('error', 'item.temporalSpec.type', `temporalSpec.type must be one of: ${TEMPORAL_TYPES.join(', ')}`);
    return problems;
  }

  if (spec.type === 'instant') {
    if (!isValidInstant(spec.startAt) || !isValidInstant(spec.endAt)) {
      push('error', 'item.temporalSpec.instant', 'instant spec requires valid UTC startAt/endAt instants');
    } else if (!(Date.parse(spec.endAt) > Date.parse(spec.startAt))) {
      push('error', 'item.temporalSpec.instant.order', 'endAt must be later than startAt (half-open [startAt, endAt))');
    }
    if (spec.timeZoneId && !isValidZone(spec.timeZoneId)) {
      push('error', 'item.temporalSpec.timeZoneId', `Unknown IANA timezone id: ${spec.timeZoneId}`);
    }
    if ('date' in spec || 'startDate' in spec) {
      push('error', 'item.temporalSpec.mixing', 'instant spec must not carry calendar date fields');
    }
  } else if (spec.type === 'date') {
    if (!isValidDateKey(spec.date)) {
      push('error', 'item.temporalSpec.date', 'date spec requires a valid YYYY-MM-DD date');
    }
    if ('startAt' in spec || 'endAt' in spec) {
      push('error', 'item.temporalSpec.artificialInstant',
        'date-only spec must not carry artificial UTC instants');
    }
  } else if (spec.type === 'date_range') {
    if (!isValidDateKey(spec.startDate) || !isValidDateKey(spec.endDate)) {
      push('error', 'item.temporalSpec.date_range', 'date_range spec requires valid YYYY-MM-DD bounds');
    } else if (spec.startDate > spec.endDate) {
      push('error', 'item.temporalSpec.date_range.order', 'startDate must not be after endDate');
    }
    if ('startAt' in spec || 'endAt' in spec) {
      push('error', 'item.temporalSpec.artificialInstant',
        'date_range spec must not carry artificial UTC instants');
    }
  } else if (spec.type === 'unknown') {
    if ('date' in spec || 'startDate' in spec || 'startAt' in spec) {
      push('error', 'item.temporalSpec.unknown', 'unknown temporal spec must be empty');
    }
  }

  // Registered-ness comes from the Sports Registry (single source); in Node
  // the registry seeds from the same shipped data/sports.json, in the
  // browser it resolves before the store bootstraps (v1.1 §P1).
  if (!isRegisteredSport(item.sport)) push('error', 'item.sport', `Unknown sport: ${item.sport}`);

  // Cross-entity references — checkable only when the caller supplied the
  // corresponding collection as context (an item validated standalone is
  // not penalized for references the validator cannot see).
  if (item.editionId != null && context.editions?.length) {
    const edition = context.editions.find((entry) => entry.id === item.editionId);
    if (!edition) {
      push('error', 'item.editionId', `Unknown CompetitionEdition id: ${item.editionId}`);
    } else if (item.entityType === 'competition_edition' && item.temporalSpec?.type === 'date_range') {
      // The Edition owns the canonical period (§P4.4): a diverging copy on
      // the item is an integrity error, detected at the collection boundary.
      if (item.temporalSpec.startDate !== edition.startDate ||
        item.temporalSpec.endDate !== edition.endDate) {
        push('error', 'item.editionRange.mismatch',
          `Edition period (${edition.startDate}..${edition.endDate}) differs from the item temporalSpec`);
      }
    }
  }
  if (context.participants?.length) {
    for (const ref of item.participantRefs || []) {
      if (!context.participants.some((participant) => participant.id === ref.participantId)) {
        push('error', 'item.participantRefs', `Unknown participant: ${ref.participantId}`);
      }
    }
  }
  if (item.entityType === 'match' && !(item.participantRefs || []).length) {
    push('warning', 'item.match.participants', 'Match without participants — incomplete information');
  }

  const sources = context.sources || [];
  for (const sourceId of item.sourceIds || []) {
    if (sources.length && !sources.some((source) => source.id === sourceId)) {
      push('error', 'item.sourceIds', `Unknown source: ${sourceId}`);
    }
  }

  for (const external of item.externalIds || []) {
    if (!external.provider || !external.externalId) {
      push('error', 'item.externalIds', 'External id requires provider and externalId');
    }
    if (external.entityId && external.entityId !== item.id) {
      push('warning', 'item.externalIds.entityId', 'External id points at a different canonical id');
    }
  }

  return problems;
}

/**
 * Validate a whole normalized collection: items plus the catalogs they
 * reference. Returns { ok, issues, errors, warnings, infos }.
 */
export function validateCollection({ items = [], competitions = [], editions = [],
  participants = [], sources = [] } = {}) {
  const issues = [];
  const seenItemIds = new Set();
  const seenEditionIds = new Set();
  const seenCompetitionIds = new Set();
  const seenSourceIds = new Set();
  const seenExternalIds = new Set();

  for (const source of sources) {
    if (!source.id) issues.push(issue('error', 'source.id', 'Source without id', null));
    else if (seenSourceIds.has(source.id)) issues.push(issue('error', 'source.id.duplicate', `Duplicate source id: ${source.id}`, null));
    else seenSourceIds.add(source.id);
    if (!SOURCE_TYPES.includes(source.sourceType)) {
      issues.push(issue('error', 'source.type', `Invalid sourceType: ${source.sourceType}`, source.id));
    }
  }

  for (const competition of competitions) {
    if (!competition.id) issues.push(issue('error', 'competition.id', 'Competition without id', null));
    else if (seenCompetitionIds.has(competition.id)) {
      issues.push(issue('error', 'competition.id.duplicate', `Duplicate competition id: ${competition.id}`, null));
    } else seenCompetitionIds.add(competition.id);
  }

  for (const edition of editions) {
    if (!edition.id) issues.push(issue('error', 'edition.id', 'Edition without id', null));
    else if (seenEditionIds.has(edition.id)) {
      issues.push(issue('error', 'edition.id.duplicate', `Duplicate edition id: ${edition.id}`, null));
    } else seenEditionIds.add(edition.id);
    if (edition.competitionId && !competitions.some((entry) => entry.id === edition.competitionId)) {
      issues.push(issue('error', 'edition.competitionId',
        `Edition ${edition.id} references unknown competition ${edition.competitionId}`, edition.id));
    }
    if (edition.startDate && edition.endDate && edition.startDate > edition.endDate) {
      issues.push(issue('error', 'edition.range', `Edition ${edition.id} ends before it starts`, edition.id));
    }
  }

  for (const item of items) {
    if (item?.id && seenItemIds.has(item.id)) {
      issues.push(issue('error', 'item.id.duplicate', `Duplicate item id: ${item.id}`, item.id));
    } else if (item?.id) seenItemIds.add(item.id);
    issues.push(...validateCalendarItem(item, { editions, participants, sources }));
    for (const external of item?.externalIds || []) {
      const key = `${external.provider}+${external.externalId}`;
      if (seenExternalIds.has(key)) {
        issues.push(issue('error', 'externalId.duplicate',
          `Duplicate provider+externalId: ${key} (item ${item.id})`, item.id));
      } else seenExternalIds.add(key);
    }
  }

  const errors = issues.filter((entry) => entry.severity === 'error');
  const warnings = issues.filter((entry) => entry.severity === 'warning');
  const infos = issues.filter((entry) => entry.severity === 'info');
  return { ok: errors.length === 0, issues, errors, warnings, infos };
}
