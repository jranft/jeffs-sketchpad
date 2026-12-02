import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createStroke,
  addPoint,
  pathCommands,
  latestSegment,
  segmentAt,
  undoStroke,
  roundCoord,
} from '../src/strokes.js';

const p = (x, y) => ({ x, y });

test('createStroke starts with no points and keeps tool, color, size and zoom', () => {
  const s = createStroke({ tool: 'sharpie', color: '#000', size: 12 });
  assert.deepEqual(s, { tool: 'sharpie', color: '#000', size: 12, zoom: 1, points: [] });
});

test('createStroke defaults to the pen tool', () => {
  assert.equal(createStroke({ color: '#000', size: 4 }).tool, 'pen');
});

test('addPoint adds the first point', () => {
  const s = createStroke({ color: '#000', size: 4 });
  assert.equal(addPoint(s, p(10, 10)), true);
  assert.deepEqual(s.points, [p(10, 10)]);
});

test('addPoint ignores points closer than the minimum distance', () => {
  const s = createStroke({ color: '#000', size: 4 });
  addPoint(s, p(10, 10));
  assert.equal(addPoint(s, p(10.4, 10.3), 1), false);
  assert.equal(s.points.length, 1);
  assert.equal(addPoint(s, p(12, 10), 1), true);
  assert.equal(s.points.length, 2);
});

test('a single point draws as a dot', () => {
  assert.deepEqual(pathCommands([p(5, 5)]), [{ type: 'dot', x: 5, y: 5 }]);
});

test('no points draws nothing', () => {
  assert.deepEqual(pathCommands([]), []);
});

test('two points draw a straight line (via the midpoint)', () => {
  assert.deepEqual(pathCommands([p(0, 0), p(10, 0)]), [
    { type: 'move', x: 0, y: 0 },
    { type: 'line', x: 5, y: 0 },
    { type: 'line', x: 10, y: 0 },
  ]);
});

test('three points curve through the midpoints', () => {
  assert.deepEqual(pathCommands([p(0, 0), p(10, 0), p(10, 10)]), [
    { type: 'move', x: 0, y: 0 },
    { type: 'line', x: 5, y: 0 },
    { type: 'quad', cx: 10, cy: 0, x: 10, y: 5 },
    { type: 'line', x: 10, y: 10 },
  ]);
});

test('latestSegment is null until there are two points', () => {
  assert.equal(latestSegment([]), null);
  assert.equal(latestSegment([p(0, 0)]), null);
});

test('drawing segment by segment matches the full path (minus the final tail)', () => {
  // While the finger moves we draw up to the latest midpoint; when it lifts the
  // whole stroke is redrawn, which adds the last straight bit to the end point.
  const pts = [p(0, 0), p(10, 0), p(10, 10), p(20, 12), p(30, 5)];
  const built = [];
  for (let n = 2; n <= pts.length; n++) {
    const { from, cmd } = latestSegment(pts.slice(0, n));
    if (n === 2) built.push({ type: 'move', x: from.x, y: from.y });
    built.push(cmd);
  }
  assert.deepEqual(built, pathCommands(pts).slice(0, -1));
});

test('undoStroke removes and returns the most recent stroke', () => {
  const a = createStroke({ color: '#000', size: 4 });
  const b = createStroke({ color: '#f00', size: 8 });
  const strokes = [a, b];
  assert.equal(undoStroke(strokes), b);
  assert.deepEqual(strokes, [a]);
  assert.equal(undoStroke(strokes), a);
  assert.deepEqual(strokes, []);
});

test('undoStroke on an empty sketch does nothing', () => {
  const strokes = [];
  assert.equal(undoStroke(strokes), null);
  assert.deepEqual(strokes, []);
});

test('segmentAt(points, i) is the segment that ends at point i', () => {
  const pts = [p(0, 0), p(10, 0), p(10, 10), p(20, 12), p(30, 5)];
  for (let i = 1; i < pts.length; i++) {
    assert.deepEqual(segmentAt(pts, i), latestSegment(pts.slice(0, i + 1)));
  }
});

test('roundCoord keeps a tenth of a pixel, and more precision when zoomed in', () => {
  assert.equal(roundCoord(12.3456, 1), 12.3);
  assert.equal(roundCoord(12.3456, 0.5), 12.3); // zoomed out: never coarser than a tenth
  assert.equal(roundCoord(12.3456, 10), 12.35); // 10x zoom: a hundredth of a page unit
  assert.equal(roundCoord(12.3456, 100), 12.346); // 100x: a thousandth
});

test('addPoint stores rounded coordinates, so what is drawn is exactly what is saved', () => {
  const s = createStroke({ color: '#000', size: 4 });
  addPoint(s, p(10.123, 20.987), 0);
  assert.deepEqual(s.points, [p(10.1, 21)]);
  const z = createStroke({ color: '#000', size: 4, zoom: 10 });
  addPoint(z, p(10.1234, 20.9876), 0);
  assert.deepEqual(z.points, [p(10.12, 20.99)]);
});

test('the default "too close" distance is one screen pixel, which is less on the page when zoomed in', () => {
  const zoomed = createStroke({ color: '#000', size: 0.5, zoom: 10 });
  addPoint(zoomed, p(10, 10), 0);
  assert.equal(addPoint(zoomed, p(10.05, 10), undefined), false); // 0.5 screen px away: ignored
  assert.equal(addPoint(zoomed, p(10.2, 10), undefined), true); // 2 screen px away: kept
  const normal = createStroke({ color: '#000', size: 4 });
  addPoint(normal, p(10, 10), 0);
  assert.equal(addPoint(normal, p(10.5, 10), undefined), false);
  assert.equal(addPoint(normal, p(12, 10), undefined), true);
});
