// Independent diagnostic of Cuba's DST rules via plain Intl only.
// Deliberately does NOT import dayBounds/hourMarks or any calendar code:
// it must stay independent of the algorithm it diagnoses.
// Browser-safe: process is only touched behind a typeof guard.

/** Numeric UTC offset (minutes) of America/Havana at an ISO instant,
 *  derived directly from Intl local components. */
export function havanaOffsetMinutes(iso) {
  const instant = new Date(iso);

  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Havana',
      calendar: 'gregory',
      numberingSystem: 'latn',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23'
    })
      .formatToParts(instant)
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, part.value])
  );

  const localAsUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second)
  );

  return (localAsUtc - instant.getTime()) / 60000;
}

export const HAVANA_PROBES = [
  '2026-12-15T12:00:00Z',
  '2026-11-01T05:30:00Z',
  '2027-03-14T04:30:00Z'
];

/** Classify the runtime's Cuba rule. Exactly three states are produced. */
export function havanaCanary() {
  const offsets = HAVANA_PROBES.map(havanaOffsetMinutes);

  const isCurrentRule = offsets.every((offset) => offset === -240); // IANA 2026f: permanent UTC−4
  const isOldRule = offsets.every((offset) => offset === -300);     // pre-2026f: DST observed

  let status;
  if (isCurrentRule) {
    status = 'CONSISTENT_WITH_2026F';
  } else if (isOldRule) {
    status = 'OLD_CUBA_RULE_DETECTED';
  } else {
    status = 'UNKNOWN_OR_UNEXPECTED_RULE';
  }

  return {
    offsets,
    status,
    nodeTzdb:
      typeof process !== 'undefined' && process.versions?.tz
        ? process.versions.tz
        : 'unavailable'
  };
}

// Standalone run (node scripts/havana-canary.mjs) prints the diagnostic.
if (typeof process !== 'undefined' && process.argv?.[1]?.endsWith('havana-canary.mjs')) {
  console.log(havanaCanary());
}
