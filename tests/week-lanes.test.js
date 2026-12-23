// P2 regression tests — week all-day band lane assignment.
// The stored spans stay inclusive (rendering); lane occupancy uses the
// half-open copies made by weekLaneSpans() so series SHARING a calendar
// date never share a lane, while adjacent series without a shared date may.
import test from 'node:test';
import assert from 'node:assert/strict';
import { intervalsOverlap, layoutLanes } from '../src/core/overlaps.js';
import { weekLaneSpans, weekSeriesSpans } from '../src/features/calendar/week.js';

const WEEK_START = '2027-06-14';
const WEEK_END = '2027-06-20';
const series = (id, start, end) => ({ id, kind: 'multi', start, end: end || start });

/** Lane map for spans produced by weekSeriesSpans + weekLaneSpans. */
function lanesOf(events) {
  const spans = weekSeriesSpans(events, WEEK_START, WEEK_END);
  const clusters = layoutLanes(weekLaneSpans(spans));
  const lanes = new Map();
  for (const cluster of clusters) {
    for (const entry of cluster.items) lanes.set(entry.item.event.id, entry.lane);
  }
  return { spans, lanes };
}

test('Test A — two series sharing one calendar date get different lanes', () => {
  const { spans, lanes } = lanesOf([
    series('A', '2027-06-14', '2027-06-16'),
    series('B', '2027-06-16', '2027-06-18')
  ]);
  assert.notEqual(lanes.get('A'), lanes.get('B'), '16 June belongs to both bars');
  // Visual geometry stays inclusive: A covers 14–16 (columns 1–3),
  // B covers 16–18 (columns 3–5) — no bar gains an extra day.
  const a = spans.find((span) => span.event.id === 'A');
  const b = spans.find((span) => span.event.id === 'B');
  assert.deepEqual([a.start, a.end], [0, 2]);
  assert.deepEqual([b.start, b.end], [2, 4]);
});

test('weekLaneSpans returns copies — the stored spans stay inclusive', () => {
  const spans = weekSeriesSpans([series('A', '2027-06-14', '2027-06-16')], WEEK_START, WEEK_END);
  const laneSpans = weekLaneSpans(spans);
  assert.equal(laneSpans[0].end, spans[0].end + 1);
  assert.equal(spans[0].end, 2, 'original span untouched — grid-column keeps its width');
  assert.notEqual(laneSpans[0], spans[0]);
});

test('Test B — adjacent ranges without a shared date may share a lane', () => {
  const { lanes } = lanesOf([
    series('A', '2027-06-14', '2027-06-15'),
    series('B', '2027-06-16', '2027-06-17')
  ]);
  assert.equal(lanes.get('A'), lanes.get('B'));
});

test('Test C — a single-day series occupies exactly one column', () => {
  const { spans, lanes } = lanesOf([series('A', '2027-06-16', '2027-06-16')]);
  const [span] = spans;
  assert.equal(span.start, span.end, 'one inclusive day');
  assert.equal(weekLaneSpans(spans)[0].end - weekLaneSpans(spans)[0].start, 1,
    'half-open occupancy of exactly one slot');
  assert.equal(lanes.get('A'), 0);
});

test('Test D — nested ranges get different lanes and keep both widths', () => {
  const { spans, lanes } = lanesOf([
    series('A', '2027-06-14', '2027-06-20'),
    series('B', '2027-06-16', '2027-06-18')
  ]);
  assert.notEqual(lanes.get('A'), lanes.get('B'));
  const a = spans.find((span) => span.event.id === 'A');
  const b = spans.find((span) => span.event.id === 'B');
  assert.deepEqual([a.start, a.end], [0, 6]);
  assert.deepEqual([b.start, b.end], [2, 4]);
});

test('Test E — identical and edge-sharing ranges never collapse into one lane', () => {
  const identical = lanesOf([series('A', '2027-06-16', '2027-06-18'), series('B', '2027-06-16', '2027-06-18')]);
  assert.notEqual(identical.lanes.get('A'), identical.lanes.get('B'), 'identical ranges');

  const sameStart = lanesOf([series('A', '2027-06-16', '2027-06-18'), series('B', '2027-06-16', '2027-06-19')]);
  assert.notEqual(sameStart.lanes.get('A'), sameStart.lanes.get('B'), 'common start');

  const sameEnd = lanesOf([series('A', '2027-06-15', '2027-06-18'), series('B', '2027-06-16', '2027-06-18')]);
  assert.notEqual(sameEnd.lanes.get('A'), sameEnd.lanes.get('B'), 'common end');

  // Stable deterministic order: the earlier series keeps lane 0.
  assert.equal(identical.lanes.get('A'), 0);
});

test('same-lane series never overlap — the general invariant', () => {
  const events = [
    series('A', '2027-06-14', '2027-06-16'),
    series('B', '2027-06-16', '2027-06-18'),
    series('C', '2027-06-17', '2027-06-20'),
    series('D', '2027-06-14', '2027-06-20')
  ];
  const spans = weekSeriesSpans(events, WEEK_START, WEEK_END);
  const clusters = layoutLanes(weekLaneSpans(spans));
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
          assert.ok(!intervalsOverlap(items[i].start, items[i].end, items[j].start, items[j].end),
            'two series overlap inside one lane');
        }
      }
    }
  }
});

// ------------------------------------------------ mandatory regressions --

test('regression: layoutLanes intervals stay half-open — touching is not overlapping', () => {
  assert.equal(intervalsOverlap(60, 120, 120, 180), false);
  assert.equal(intervalsOverlap(60, 120, 119, 180), true);
});

test('regression: the A–B–C chain still peaks at two concurrent events', () => {
  const items = [
    { id: 'A', start: 14 * 60, end: 15 * 60 },
    { id: 'B', start: 14 * 60 + 45, end: 16 * 60 },
    { id: 'C', start: 15 * 60 + 45, end: 17 * 60 }
  ];
  const [chain] = layoutLanes(items);
  assert.equal(chain.items.length, 3);
  assert.equal(chain.maxConcurrent, 2);
});

test('regression: d46, which ends at local midnight, stays off the next day', () => {
  // (Full midnight coverage lives in tests/stabilization.test.js; this pins
  // the invariant next to the lane tests, where it was originally found.)
  const spans = weekSeriesSpans([
    { id: 'd46-like', kind: 'multi', start: '2027-06-14', end: '2027-06-14' }
  ], WEEK_START, WEEK_END);
  assert.deepEqual([spans[0].start, spans[0].end], [0, 0], 'a single inclusive day');
});
