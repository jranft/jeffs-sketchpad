import { test } from 'node:test';
import assert from 'node:assert/strict';
import { strokeBounds, sketchBounds, exportPlan, exportFilename } from '../src/export.js';

const stroke = (tool, size, points, zoom = 1) => ({ tool, color: '#000000', size, zoom, points });
const pts = (...xy) => xy.map(([x, y]) => ({ x, y }));

test('a pen stroke is bounded by its points plus half its width', () => {
  const b = strokeBounds(stroke('pen', 4, pts([10, 10], [50, 30])));
  assert.deepEqual(b, { left: 8, top: 8, right: 52, bottom: 32 });
});

test('a wide brush stroke is bounded by half its width', () => {
  const b = strokeBounds(stroke('brush', 28, pts([100, 100], [140, 100])));
  assert.deepEqual(b, { left: 86, top: 86, right: 154, bottom: 114 });
});

test('a stroke drawn while zoomed in is thinner in page units', () => {
  // The pen's size is already divided by the zoom when the stroke is made.
  const b = strokeBounds(stroke('pen', 4 / 2, pts([100, 100], [140, 100]), 2));
  assert.deepEqual(b, { left: 99, top: 99, right: 141, bottom: 101 });
});

test('sketchBounds joins every stroke, and is null for an empty sketch', () => {
  assert.equal(sketchBounds([]), null);
  const b = sketchBounds([
    stroke('pen', 2, pts([0, 0], [10, 10])),
    stroke('pen', 2, pts([100, 50], [120, 200])),
  ]);
  assert.deepEqual(b, { left: -1, top: -1, right: 121, bottom: 201 });
});

test('there is no export plan for an empty sketch', () => {
  assert.equal(exportPlan([], { dpr: 2 }), null);
});

test('the export area is the sketch plus a margin, at the screen pixel density', () => {
  const plan = exportPlan([stroke('pen', 2, pts([100, 100], [400, 300]))], { dpr: 2, margin: 24, minSize: 10 });
  assert.deepEqual(plan, { x: 75, y: 75, width: 350, height: 250, scale: 2 });
});

test('a tiny sketch still exports a reasonably sized picture, centered on it', () => {
  const plan = exportPlan([stroke('pen', 2, pts([100, 100]))], { dpr: 1, margin: 24, minSize: 240 });
  assert.equal(plan.width, 240);
  assert.equal(plan.height, 240);
  assert.equal(plan.x + plan.width / 2, 100);
  assert.equal(plan.y + plan.height / 2, 100);
});

test('detail drawn while zoomed in is exported at a higher resolution', () => {
  const strokes = [stroke('pen', 1, pts([0, 0], [100, 100]), 4)];
  const plan = exportPlan(strokes, { dpr: 2, margin: 0, minSize: 10 });
  assert.equal(plan.scale, 8); // 2 (screen density) x 4 (zoom)
});

test('the export never gets bigger than the pixel limit', () => {
  const strokes = [stroke('pen', 1, pts([0, 0], [2000, 1000]), 16)];
  const plan = exportPlan(strokes, { dpr: 3, margin: 0, minSize: 10, maxPixels: 4096 });
  assert.ok(plan.width * plan.scale <= 4096 + 1e-6 && plan.height * plan.scale <= 4096 + 1e-6);
  assert.ok(plan.scale > 1, 'still sharper than 1x here');
});

test('a huge sketch is scaled down to fit the limit', () => {
  const plan = exportPlan([stroke('pen', 2, pts([0, 0], [10000, 100]))], { dpr: 2, margin: 0, minSize: 10, maxPixels: 4096 });
  assert.ok(plan.scale < 1);
  assert.ok(plan.width * plan.scale <= 4096 + 1e-6);
});

test('the filename carries the date and time', () => {
  assert.equal(exportFilename(new Date(2026, 11, 2, 9, 5, 7)), 'sketch-2026-12-02-090507.png');
});
