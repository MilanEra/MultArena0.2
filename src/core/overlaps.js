// Overlap mathematics — the core differentiator of MultArena.
//
// Three distinct concepts live here (see PHIL.md "Overlap as a Core Differentiator"):
//   Event Overlap — competitions whose date ranges intersect (any scale).
//   Time Conflict — timed events whose absolute instants overlap.
//   Busy Day     — a day with several events regardless of any intersection
//                  (counted in the views, not here).
// Everything in this module is pure: no DOM, no state, no formatting.

/** True when [aStart, aEnd) and [bStart, bEnd) intersect. */
export const intervalsOverlap = (aStart, aEnd, bStart, bEnd) => aStart < bEnd && bStart < aEnd;

/**
 * Lay items out into non-overlapping horizontal lanes.
 * items: [{ id, start, end }] in comparable units (minutes, timestamps, fractions).
 * Returns clusters of laid-out items; within a cluster every item overlaps
 * at least one other item transitively (a connected chain), `laneCount` is
 * the cluster width to divide, and `maxConcurrent` is the largest number of
 * items that are simultaneously in progress — a chain A→B→C where A and C
 * never intersect yields maxConcurrent 2, not 3.
 */
export function layoutLanes(items) {
  const sorted = [...items].sort((a, b) =>
    a.start - b.start || a.end - b.end || String(a.id).localeCompare(String(b.id)));
  const clusters = [];
  for (const item of sorted) {
    let cluster = clusters.find((candidate) => candidate.clusterEnd > item.start);
    if (!cluster) {
      cluster = { clusterEnd: item.start, laneEnds: [], items: [] };
      clusters.push(cluster);
    }
    let lane = cluster.laneEnds.findIndex((end) => end <= item.start);
    if (lane === -1) lane = cluster.laneEnds.length;
    cluster.laneEnds[lane] = item.end;
    cluster.clusterEnd = Math.max(cluster.clusterEnd, item.end);
    cluster.items.push({ item, lane });
  }
  for (const cluster of clusters) {
    cluster.laneCount = cluster.laneEnds.length;
    for (const entry of cluster.items) entry.laneCount = cluster.laneCount;
    // Sweep line over the half-open intervals: ends are processed before
    // starts at the same instant, so touching intervals are not concurrent.
    const points = cluster.items.flatMap(({ item }) => [
      { at: item.start, delta: 1 }, { at: item.end, delta: -1 }
    ]).sort((a, b) => a.at - b.at || a.delta - b.delta);
    let active = 0;
    let max = 0;
    for (const point of points) {
      active += point.delta;
      if (active > max) max = active;
    }
    cluster.maxConcurrent = max;
  }
  return clusters;
}

/** Clusters where more than one event is ever in progress simultaneously. */
export const conflictClusters = (items) => layoutLanes(items).filter((cluster) => cluster.items.length > 1);

/**
 * Day-span geometry for a timed event inside one calendar date key.
 * `bounds(key)` must return the real interval of that local day as absolute
 * instants ({ startMs, endMs }) in the single scale zone — see dayBounds().
 *
 * The event occupies the day when its half-open instant interval [start, end)
 * intersects the day's interval. Positions are returned as fractions of the
 * local day (0–1), so DST days of 23 and 25 hours are positioned truthfully
 * and an event ending exactly at local midnight ends at the bottom of the
 * previous day without touching the next one.
 *
 * Returns null when the event does not touch the day or has a zero or
 * negative duration; never invents geometry for invalid intervals.
 */
export function daySpan(event, dayKey, bounds) {
  if (event.kind !== 'timed') return null;
  const startMs = new Date(event.start).getTime();
  const endMs = new Date(event.end).getTime();
  if (!(endMs > startMs)) return null; // zero and negative intervals are rejected
  const day = bounds(dayKey);
  if (!day || !(day.endMs > day.startMs)) return null;
  if (startMs >= day.endMs || endMs <= day.startMs) return null;
  const length = day.endMs - day.startMs;
  return {
    start: Math.max(0, (startMs - day.startMs) / length),
    end: Math.min(1, (endMs - day.startMs) / length),
    startsBefore: startMs < day.startMs,
    continuesAfter: endMs > day.endMs
  };
}

/** Event Overlap: other events whose date ranges intersect this event. */
export function overlappingRanges(event, events, startKeyOf, endKeyOf) {
  return events.filter((other) => other.id !== event.id &&
    startKeyOf(other) <= endKeyOf(event) && endKeyOf(other) >= startKeyOf(event));
}

/** Time Conflict: other timed events whose absolute instants intersect. */
export function conflictingTimes(event, events) {
  if (event.kind !== 'timed') return [];
  return events.filter((other) => other.id !== event.id && other.kind === 'timed' &&
    new Date(other.start) < new Date(event.end) && new Date(event.start) < new Date(other.end));
}
