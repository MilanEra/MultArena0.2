// Foundation Stabilization v1 — regression tests.
// Each test maps to one of the audited defects:
//   1. Midnight boundaries and half-open [start, end) intervals
//   2. Week all-day band range clamping and filtering
//   3. One calendar scale, one timezone
//   4. DST-correct day geometry (23/24/25-hour days)
//   5. Simultaneity vs connected overlap chains; busy ≠ conflict
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dayBounds, durationMinutes, eventEndKey, eventStartKey, hourMarks,
  keyInZone, scaleZone, zoneFor, venueZone
} from '../src/core/date-time.js';
import { state } from '../src/core/state.js';
import {
  conflictClusters, daySpan, layoutLanes
} from '../src/core/overlaps.js';
import { eventsOnKey } from '../src/features/selectors.js';
import { weekSeriesSpans } from '../src/features/calendar/week.js';
import { EVENTS } from '../src/data/events.js';
import { store } from '../src/data-access/store-instance.js';

// Store-backed selectors: bootstrap the demo dataset once so the default
// sources below serve the same 44 events the raw fixtures always did.
await store.bootstrap({ dateRange: { from: '2027-01-01', to: '2027-12-31' }, displayTimeZone: 'UTC' });

const utcBounds = (key) => dayBounds(key, 'UTC');
const madridBounds = (key) => dayBounds(key, 'Europe/Madrid');
const withTimezone = (mode, body) => {
  const previous = state.timezone;
  state.timezone = mode;
  try {
    return body();
  } finally {
    state.timezone = previous;
  }
};

// ---------------------------------------------------------------- Task 1 --

test('an event ending exactly at local midnight never occupies the next day', () => {
  withTimezone('utc', () => {
    // d46: 14 June 20:00 → 15 June 00:00 Europe/Paris = 18:00–22:00 UTC.
    const event = EVENTS.find((item) => item.id === 'd46');
    assert.equal(eventEndKey(event), '2027-06-14');
    assert.ok(eventsOnKey('2027-06-14').some((item) => item.id === 'd46'));
    assert.ok(!eventsOnKey('2027-06-15').some((item) => item.id === 'd46'),
      'the midnight-ending event must be absent from 15 June');

    // UTC scale: the Paris-midnight ending is simply 22:00 UTC on 14 June.
    const on14 = daySpan(event, '2027-06-14', utcBounds);
    assert.ok(Math.abs(on14.start - 18 / 24) < 1e-9);
    assert.ok(Math.abs(on14.end - 22 / 24) < 1e-9);
    assert.ok(!on14.continuesAfter);
    assert.equal(daySpan(event, '2027-06-15', utcBounds), null);
  });
});

test('an event starting exactly at local midnight belongs to that day only', () => {
  // d47: 17 June 00:00–02:00 Europe/Madrid. In the Madrid scale it occupies
  // exactly 17 June from the very top of the timeline.
  const event = EVENTS.find((item) => item.id === 'd47');
  const span = daySpan(event, '2027-06-17', madridBounds);
  assert.equal(span.start, 0);
  assert.ok(Math.abs(span.end - 2 / 24) < 1e-9);
  assert.ok(!span.startsBefore && !span.continuesAfter);
  assert.equal(daySpan(event, '2027-06-16', madridBounds), null);

  withTimezone('utc', () => {
    // Same instants on the UTC scale: 16 June 22:00 → 17 June 00:00.
    // Half-open end: 17 June is NOT occupied.
    assert.equal(eventStartKey(event), '2027-06-16');
    assert.equal(eventEndKey(event), '2027-06-16');
    assert.ok(eventsOnKey('2027-06-16').some((item) => item.id === 'd47'));
    assert.ok(!eventsOnKey('2027-06-17').some((item) => item.id === 'd47'));
  });
});

test('a normal multi-day event keeps both boundary days', () => {
  // d06 is a date-only series 11–27 June: date-only ends stay inclusive.
  assert.ok(eventsOnKey('2027-06-11').some((item) => item.id === 'd06'));
  assert.ok(eventsOnKey('2027-06-27').some((item) => item.id === 'd06'));
  assert.ok(!eventsOnKey('2027-06-10').some((item) => item.id === 'd06'));
  assert.ok(!eventsOnKey('2027-06-28').some((item) => item.id === 'd06'));
});

test('zero and negative intervals are rejected, not rendered', () => {
  assert.equal(daySpan({ id: 'z', kind: 'timed', start: '2027-06-15T10:00:00Z', end: '2027-06-15T10:00:00Z' },
    '2027-06-15', utcBounds), null);
  assert.equal(daySpan({ id: 'z', kind: 'timed', start: '2027-06-15T11:00:00Z', end: '2027-06-15T10:00:00Z' },
    '2027-06-15', utcBounds), null);
});

// ---------------------------------------------------------------- Task 2 --

test('a series that ended before the week is not shown in the all-day band', () => {
  const spans = weekSeriesSpans(
    [{ id: 'past', kind: 'multi', start: '2027-06-02', end: '2027-06-13' }],
    '2027-06-14', '2027-06-20');
  assert.equal(spans.length, 0);
});

test('a series that starts after the week is not shown in the all-day band', () => {
  const spans = weekSeriesSpans(
    [{ id: 'future', kind: 'multi', start: '2027-06-21', end: '2027-06-27' }],
    '2027-06-14', '2027-06-20');
  assert.equal(spans.length, 0);
});

test('a series crossing the week start begins on the first visible day', () => {
  const spans = weekSeriesSpans(
    [{ id: 'cross-start', kind: 'multi', start: '2027-06-11', end: '2027-06-16' }],
    '2027-06-14', '2027-06-20');
  assert.deepEqual([spans[0].start, spans[0].end], [0, 2]);
});

test('a series crossing the week end stops on the last visible day', () => {
  const spans = weekSeriesSpans(
    [{ id: 'cross-end', kind: 'multi', start: '2027-06-18', end: '2027-06-27' }],
    '2027-06-14', '2027-06-20');
  assert.deepEqual([spans[0].start, spans[0].end], [4, 6]);
});

test('a series exactly matching the week spans all seven days', () => {
  const spans = weekSeriesSpans(
    [{ id: 'exact', kind: 'multi', start: '2027-06-14', end: '2027-06-20' }],
    '2027-06-14', '2027-06-20');
  assert.deepEqual([spans[0].start, spans[0].end], [0, 6]);
});

test('inverted ranges are normalized to a single day inside the function', () => {
  const spans = weekSeriesSpans(
    [{ id: 'inverted', kind: 'multi', start: '2027-06-16', end: '2027-06-10' }],
    '2027-06-14', '2027-06-20');
  assert.deepEqual([spans[0].start, spans[0].end], [2, 2]);
});

test('adjacent non-overlapping series never overlap inside one lane', () => {
  const series = [
    { id: 'a', kind: 'multi', start: '2027-06-14', end: '2027-06-16' },
    { id: 'b', kind: 'multi', start: '2027-06-17', end: '2027-06-20' }
  ];
  const spans = weekSeriesSpans(series, '2027-06-14', '2027-06-20');
  const a = spans.find((span) => span.event.id === 'a');
  const b = spans.find((span) => span.event.id === 'b');
  assert.ok(a.end < b.start, 'day ranges are disjoint');

  // The lane layout invariant: items sharing a lane never overlap.
  const clusters = layoutLanes(spans);
  for (const cluster of clusters) {
    const byLane = new Map();
    for (const entry of cluster.items) {
      const items = byLane.get(entry.lane) || [];
      items.push(entry.item);
      byLane.set(entry.lane, items);
    }
    for (const items of byLane.values()) {
      for (let i = 0; i < items.length; i++) {
        for (let j = i + 1; j < items.length; j++) {
          assert.ok(items[i].end <= items[j].start || items[j].end <= items[i].start,
            'two series overlap inside the same lane');
        }
      }
    }
  }
});

// ---------------------------------------------------------------- Task 3 --

test('the calendar scale always uses one zone, even in event mode', () => {
  const event = {
    id: 'x', kind: 'timed',
    start: '2027-06-15T19:00:00-04:00', end: '2027-06-15T21:00:00-04:00',
    tz: 'America/New_York'
  };
  withTimezone('event', () => {
    // Positioning follows the shared scale zone — never the event's zone.
    assert.equal(zoneFor(event), scaleZone());
    assert.equal(zoneFor(event), Intl.DateTimeFormat().resolvedOptions().timeZone);
    // Venue time remains available as additional information only.
    assert.equal(venueZone(event), 'America/New_York');
    assert.equal(eventStartKey(event),
      keyInZone(event.start, Intl.DateTimeFormat().resolvedOptions().timeZone));
  });
  withTimezone('utc', () => {
    assert.equal(zoneFor(event), 'UTC');
    assert.equal(eventStartKey(event), '2027-06-15');
  });
});

test('one absolute instant reads correctly in UTC and Europe/Paris', () => {
  const iso = '2027-06-15T19:00:00-04:00'; // New York 19:00 = Paris next day 01:00
  assert.equal(keyInZone(iso, 'UTC'), '2027-06-15');
  assert.equal(keyInZone(iso, 'Europe/Paris'), '2027-06-16');
});

// ---------------------------------------------------------------- Task 4 --

test('a normal local day is 24 hours', () => {
  assert.equal(dayBounds('2027-06-15', 'Europe/Paris').lengthMs, 24 * 3600000);
  assert.equal(hourMarks('2027-06-15', 'Europe/Paris').length, 24);
});

test('the spring-forward day in Paris is 23 hours and skips 02:00', () => {
  const bounds = dayBounds('2027-03-28', 'Europe/Paris');
  assert.equal(bounds.lengthMs, 23 * 3600000);
  const marks = hourMarks('2027-03-28', 'Europe/Paris');
  assert.equal(marks.length, 23);
  assert.ok(!marks.some((mark) => mark.label.startsWith('02:00')), '02:00 does not exist that day');
  assert.ok(marks.some((mark) => mark.label.startsWith('03:00')));

  // d48 (03:30–05:00 CEST) keeps its real duration and true position.
  const event = EVENTS.find((item) => item.id === 'd48');
  assert.equal(durationMinutes(event), 90);
  const span = daySpan(event, '2027-03-28', (key) => dayBounds(key, 'Europe/Paris'));
  // 03:30 CEST is 2.5 elapsed hours after local midnight (00:00 CET).
  assert.ok(Math.abs(span.start - 2.5 / 23) < 1e-9);
  assert.ok(Math.abs(span.end - 4 / 23) < 1e-9);
});

test('the fall-back day in Paris is 25 hours and marks the repeated hour', () => {
  const bounds = dayBounds('2027-10-31', 'Europe/Paris');
  assert.equal(bounds.lengthMs, 25 * 3600000);
  const marks = hourMarks('2027-10-31', 'Europe/Paris');
  assert.equal(marks.length, 25);
  const twoOClock = marks.filter((mark) => mark.label.startsWith('02:00'));
  assert.equal(twoOClock.length, 2, 'the repeated hour appears twice');
  assert.match(twoOClock[1].label, /UTC[+-]/, 'the second occurrence carries its UTC offset');

  // An event crossing the repeated hour keeps its absolute duration:
  // 00:30 CEST → 02:30 CET is three real hours, not two wall hours.
  const crossing = { id: 'night', kind: 'timed', start: '2027-10-31T00:30:00+02:00', end: '2027-10-31T02:30:00+01:00' };
  assert.equal(durationMinutes(crossing), 180);
  const span = daySpan(crossing, '2027-10-31', (key) => dayBounds(key, 'Europe/Paris'));
  assert.ok(Math.abs(span.start - 0.5 / 25) < 1e-9);
  assert.ok(Math.abs(span.end - 3.5 / 25) < 1e-9);
});

test('an event around midnight is bucketed by instants, not wall guesses', () => {
  // d46 ends at local midnight in Paris: on the Paris scale the last occupied
  // day is 14 June; the UTC scale shows the very same boundary rule.
  const event = EVENTS.find((item) => item.id === 'd46');
  assert.equal(daySpan(event, '2027-06-15', (key) => dayBounds(key, 'Europe/Paris')), null);
  const on14 = daySpan(event, '2027-06-14', (key) => dayBounds(key, 'Europe/Paris'));
  assert.ok(Math.abs(on14.start - 20 / 24) < 1e-9);
  assert.equal(on14.end, 1);
});

// ------------------------------------------------- Task 4b / section 4-5 --

test('a connected chain A→B→C groups as one cluster but peaks at two concurrent', () => {
  const items = [
    { id: 'A', start: 14 * 60, end: 15 * 60 },
    { id: 'B', start: 14 * 60 + 45, end: 16 * 60 },
    { id: 'C', start: 15 * 60 + 45, end: 17 * 60 }
  ];
  const clusters = layoutLanes(items);
  assert.equal(clusters.length, 1, 'the chain is one connected group');
  assert.equal(clusters[0].items.length, 3);
  assert.equal(clusters[0].laneCount, 2, 'A and C never overlap, so two lanes suffice');
  assert.equal(clusters[0].maxConcurrent, 2, 'the actual maximum simultaneity is two');
  const [chain] = conflictClusters(items);
  assert.equal(chain.maxConcurrent, 2, 'the "N at the same time" label must show 2');
});

test('touching intervals are grouped but never counted as concurrent', () => {
  const items = [
    { id: 'A', start: 600, end: 660 },
    { id: 'B', start: 660, end: 720 }
  ];
  const clusters = layoutLanes(items);
  for (const cluster of clusters) {
    assert.ok(cluster.maxConcurrent <= 1, 'half-open intervals do not overlap at a shared edge');
  }
  assert.equal(conflictClusters(items).length, 0);
});

test('a busy day without time conflicts is not labelled a conflict', () => {
  // Two separate events on one day: a Busy Day, but no Time Conflict.
  const day = [
    { id: 'A', start: 10 * 60, end: 11 * 60 },
    { id: 'B', start: 14 * 60, end: 15 * 60 }
  ];
  const clusters = layoutLanes(day);
  assert.equal(clusters.length, 2);
  for (const cluster of clusters) assert.equal(cluster.maxConcurrent, 1);
  assert.equal(conflictClusters(day).length, 0);

  // And the demo dataset keeps the concepts apart: 21 June is busy (two
  // all-day series run that day) yet has no timed conflicts.
  withTimezone('utc', () => {
    const onDay = eventsOnKey('2027-06-21');
    assert.ok(onDay.length >= 2, 'the day is busy');
    const timedEvents = onDay.filter((event) => event.kind === 'timed');
    const clustersOnDay = layoutLanes(timedEvents.map((event) => ({
      id: event.id, start: new Date(event.start).getTime(), end: new Date(event.end).getTime()
    })));
    for (const cluster of clustersOnDay) assert.ok(cluster.maxConcurrent <= 1);
  });
});
