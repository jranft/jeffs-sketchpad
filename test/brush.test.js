import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BRUSH_MIN,
  BRUSH_MAX,
  brushWidths,
  brushSegments,
  latestBrushSegment,
} from '../src/brush.js';

// A horizontal run of n points, `gap` pixels apart.
const run = (n, gap, y = 0) => Array.from({ length: n }, (_, i) => ({ x: i * gap, y }));
const near = (a, b) => Math.abs(a - b) < 1e-9;

test('there is one width per point, all positive and no wider than the max', () => {
  const w = brushWidths(run(20, 5));
  assert.equal(w.length, 20);
  for (const v of w) assert.ok(v > 0 && v <= BRUSH_MAX, `width ${v}`);
});

test('moving slowly gives a thicker line than moving fast', () => {
  const slow = brushWidths(run(14, 2));
  const fast = brushWidths(run(14, 30));
  assert.ok(slow[13] > fast[13] + 5, `slow ${slow[13]} vs fast ${fast[13]}`);
  assert.ok(slow[13] > BRUSH_MAX - 2, 'slow should be nearly the max width');
  assert.ok(fast[13] < BRUSH_MIN + 2, 'fast should be nearly the min width');
});

test('the stroke starts with a taper that grows to full width', () => {
  const w = brushWidths(run(12, 2));
  assert.ok(w[0] < w[6], `start ${w[0]} should be thinner than ${w[6]}`);
});

test('the width changes smoothly, even if the finger suddenly speeds up', () => {
  const pts = [...run(10, 2), ...Array.from({ length: 10 }, (_, i) => ({ x: 18 + (i + 1) * 40, y: 0 }))];
  const w = brushWidths(pts);
  for (let i = 1; i < w.length; i++) assert.ok(Math.abs(w[i] - w[i - 1]) <= 4, `jump at ${i}: ${w[i - 1]} -> ${w[i]}`);
});

test('the same points always give the same widths', () => {
  const pts = run(15, 7);
  assert.deepEqual(brushWidths(pts), brushWidths(pts));
});

test('a stroke is drawn as one segment per point after the first, and chains end to end', () => {
  const pts = [{ x: 0, y: 0 }, { x: 10, y: 5 }, { x: 22, y: 4 }, { x: 31, y: 12 }, { x: 40, y: 10 }];
  const segs = brushSegments(pts);
  assert.equal(segs.length, pts.length); // n-1 curve segments + the tail to the last point
  assert.deepEqual(segs[0].from, pts[0]);
  for (let i = 1; i < segs.length; i++) {
    assert.ok(near(segs[i].from.x, segs[i - 1].cmd.x) && near(segs[i].from.y, segs[i - 1].cmd.y), `gap before segment ${i}`);
  }
  const last = segs[segs.length - 1].cmd;
  assert.ok(near(last.x, 40) && near(last.y, 10), 'must end exactly at the last point');
  for (const s of segs) assert.ok(s.width > 0 && s.width <= BRUSH_MAX);
});

test('the live segment for the newest point matches the full stroke', () => {
  const pts = [{ x: 0, y: 0 }, { x: 10, y: 5 }, { x: 22, y: 4 }, { x: 31, y: 12 }];
  assert.deepEqual(latestBrushSegment(pts), brushSegments(pts)[pts.length - 2]);
});

test('one point (a tap) has no segments; the app draws a dot instead', () => {
  assert.deepEqual(brushSegments([{ x: 3, y: 3 }]), []);
  assert.equal(latestBrushSegment([{ x: 3, y: 3 }]), null);
});

test('the start taper depends on distance drawn, not on how many samples arrived', () => {
  // Same 10px of travel, sampled sparsely (2 points) vs densely (11 points).
  const sparse = brushWidths(run(3, 5)); // 0, 5, 10
  const dense = brushWidths(run(11, 1)); // 0, 1, ... 10
  assert.ok(Math.abs(sparse[2] - dense[10]) < 2.5, `sparse ${sparse[2]} vs dense ${dense[10]}`);
  // And after a long run the dense stroke is fully grown.
  const longDense = brushWidths(run(60, 1));
  assert.ok(longDense[59] > BRUSH_MAX - 1.5);
});

test('a fast stroke starts thin, not with a fat blob', () => {
  const w = brushWidths(run(10, 30));
  // The first samples are already moving fast, so none should be near full width.
  for (let i = 0; i < 4; i++) assert.ok(w[i] < BRUSH_MAX * 0.6, `width ${w[i].toFixed(1)} at point ${i}`);
});
