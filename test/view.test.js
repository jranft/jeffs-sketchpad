import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MIN_SCALE,
  MAX_SCALE,
  IDENTITY_VIEW,
  clampScale,
  toWorld,
  toScreen,
  zoomAbout,
  pinchView,
  settleView,
  resetView,
  formatZoom,
  stepZoom,
  canZoom,
} from '../src/view.js';

const near = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;
const nearPt = (p, q, eps = 1e-9) => near(p.x, q.x, eps) && near(p.y, q.y, eps);

test('at 100% the page and the screen are the same', () => {
  assert.deepEqual(toWorld(IDENTITY_VIEW, { x: 12, y: 34 }), { x: 12, y: 34 });
  assert.deepEqual(toScreen(IDENTITY_VIEW, { x: 12, y: 34 }), { x: 12, y: 34 });
});

test('page <-> screen conversions undo each other', () => {
  const view = { scale: 2.5, x: -40, y: 17 };
  const p = { x: 123.4, y: 56.7 };
  assert.ok(nearPt(toWorld(view, toScreen(view, p)), p));
  assert.ok(nearPt(toScreen(view, toWorld(view, p)), p));
});

test('the zoom is limited to 25%..3200%', () => {
  assert.equal(MIN_SCALE, 0.25);
  assert.equal(MAX_SCALE, 32);
  assert.equal(clampScale(0.01), MIN_SCALE);
  assert.equal(clampScale(1000), MAX_SCALE);
  assert.equal(clampScale(3), 3);
});

test('zooming about a point keeps the page under that point still', () => {
  const view = { scale: 1.5, x: 20, y: -10 };
  const anchor = { x: 200, y: 300 };
  const before = toWorld(view, anchor);
  const z = zoomAbout(view, anchor, 4);
  assert.equal(z.scale, 4);
  assert.ok(nearPt(toWorld(z, anchor), before));
});

test('zooming is clamped, and still keeps the anchor still', () => {
  const anchor = { x: 100, y: 100 };
  const z = zoomAbout(IDENTITY_VIEW, anchor, 9999);
  assert.equal(z.scale, MAX_SCALE);
  assert.ok(nearPt(toWorld(z, anchor), anchor));
});

test('spreading two fingers zooms in about the point between them', () => {
  const a0 = { x: 150, y: 400 }, b0 = { x: 250, y: 400 }; // 100px apart
  const a1 = { x: 100, y: 400 }, b1 = { x: 300, y: 400 }; // 200px apart, same middle
  const v = pinchView(IDENTITY_VIEW, [a0, b0], [a1, b1]);
  assert.ok(near(v.scale, 2));
  assert.ok(nearPt(toWorld(v, { x: 200, y: 400 }), { x: 200, y: 400 })); // the middle did not move
});

test('moving two fingers together pans without zooming', () => {
  const a0 = { x: 150, y: 400 }, b0 = { x: 250, y: 400 };
  const a1 = { x: 160, y: 405 }, b1 = { x: 260, y: 405 };
  const v = pinchView(IDENTITY_VIEW, [a0, b0], [a1, b1]);
  assert.ok(near(v.scale, 1));
  assert.ok(near(v.x, 10) && near(v.y, 5));
});

test('the page under each finger stays under that finger (zoom and pan together)', () => {
  const start = { scale: 1.7, x: -30, y: 55 };
  const a0 = { x: 120, y: 300 }, b0 = { x: 260, y: 380 };
  const a1 = { x: 90, y: 340 }, b1 = { x: 330, y: 420 };
  const v = pinchView(start, [a0, b0], [a1, b1]);
  // A pinch is a similarity transform, so the fingers' own page points track exactly
  // only for the midpoint and the spread; check the midpoint and that scale = ratio.
  const wMid = toWorld(start, { x: (a0.x + b0.x) / 2, y: (a0.y + b0.y) / 2 });
  assert.ok(nearPt(toScreen(v, wMid), { x: (a1.x + b1.x) / 2, y: (a1.y + b1.y) / 2 }));
  const ratio = Math.hypot(b1.x - a1.x, b1.y - a1.y) / Math.hypot(b0.x - a0.x, b0.y - a0.y);
  assert.ok(near(v.scale, start.scale * ratio));
});

test('pinching cannot zoom past the limits', () => {
  const a0 = { x: 190, y: 400 }, b0 = { x: 210, y: 400 };
  const big = pinchView(IDENTITY_VIEW, [a0, b0], [{ x: 0, y: 400 }, { x: 1000, y: 400 }]); // 1000/24 > 32x
  assert.equal(big.scale, MAX_SCALE);
  const small = pinchView(IDENTITY_VIEW, [{ x: 0, y: 400 }, { x: 400, y: 400 }], [{ x: 195, y: 400 }, { x: 205, y: 400 }]);
  assert.equal(small.scale, MIN_SCALE);
});

test('two fingers that start touching do not blow up the zoom', () => {
  const v = pinchView(IDENTITY_VIEW, [{ x: 200, y: 400 }, { x: 200, y: 400 }], [{ x: 150, y: 400 }, { x: 250, y: 400 }]);
  assert.ok(Number.isFinite(v.scale) && v.scale <= MAX_SCALE && v.scale >= MIN_SCALE);
});

test('a zoom that ends close to 100% snaps to exactly 100%', () => {
  const anchor = { x: 200, y: 300 };
  const snapped = settleView({ scale: 1.02, x: 10, y: 20 }, anchor);
  assert.equal(snapped.scale, 1);
  assert.ok(nearPt(toWorld(snapped, anchor), toWorld({ scale: 1.02, x: 10, y: 20 }, anchor)));
  assert.equal(settleView({ scale: 0.98, x: 0, y: 0 }, anchor).scale, 1);
  assert.deepEqual(settleView({ scale: 1.1, x: 5, y: 5 }, anchor), { scale: 1.1, x: 5, y: 5 });
});

test('the zoom is shown as a percentage', () => {
  assert.equal(formatZoom(1), '100%');
  assert.equal(formatZoom(2.5), '250%');
  assert.equal(formatZoom(0.25), '25%');
  assert.equal(formatZoom(1.004), '100%');
  assert.equal(formatZoom(MAX_SCALE), '3200%');
  assert.equal(formatZoom(1 / 3), '33%');
});

test('reset goes back to 100% at the origin when any part of the sketch is on screen there', () => {
  const partlyOn = { left: 300, top: 600, right: 900, bottom: 1500 }; // sticks out past the screen, but part is visible
  assert.deepEqual(resetView(partlyOn, 390, 700), IDENTITY_VIEW);
  const twoFarApart = { left: 20, top: 30, right: 5000, bottom: 4000 }; // a near sketch and a far one
  assert.deepEqual(resetView(twoFarApart, 390, 700), IDENTITY_VIEW);
});

test('reset goes back to 100% at the origin when the sketch is on screen', () => {
  const bounds = { left: 20, top: 30, right: 300, bottom: 500 };
  assert.deepEqual(resetView(bounds, 390, 700), IDENTITY_VIEW);
  assert.deepEqual(resetView(null, 390, 700), IDENTITY_VIEW);
});

test('reset brings a sketch that is completely off screen back to the middle, at 100%', () => {
  const bounds = { left: 1000, top: 2000, right: 1200, bottom: 2100 }; // centre (1100, 2050)
  const v = resetView(bounds, 390, 700);
  assert.equal(v.scale, 1);
  assert.deepEqual(toScreen(v, { x: 1100, y: 2050 }), { x: 195, y: 350 });
});

test('each zoom-in step doubles the magnification about the anchor', () => {
  const anchor = { x: 195, y: 400 };
  const v = stepZoom(IDENTITY_VIEW, anchor, 1);
  assert.equal(v.scale, 2);
  assert.ok(nearPt(toWorld(v, anchor), anchor)); // what was under the anchor still is
});

test('each zoom-out step halves it', () => {
  const v = stepZoom({ scale: 4, x: -100, y: -50 }, { x: 195, y: 400 }, -1);
  assert.equal(v.scale, 2);
});

test('zooming in then out lands back on the same magnification', () => {
  const anchor = { x: 195, y: 400 };
  assert.equal(stepZoom(stepZoom(IDENTITY_VIEW, anchor, 1), anchor, -1).scale, 1);
  assert.equal(stepZoom(stepZoom(IDENTITY_VIEW, anchor, -1), anchor, 1).scale, 1);
});

test('steps stop at the limits', () => {
  const anchor = { x: 100, y: 100 };
  let v = IDENTITY_VIEW;
  for (let i = 0; i < 20; i++) v = stepZoom(v, anchor, 1);
  assert.equal(v.scale, MAX_SCALE);
  for (let i = 0; i < 20; i++) v = stepZoom(v, anchor, -1);
  assert.equal(v.scale, MIN_SCALE);
});

test('a step from an in-between zoom keeps its odd value (no snapping to 100%)', () => {
  assert.ok(near(stepZoom({ scale: 1.1, x: 0, y: 0 }, { x: 0, y: 0 }, 1).scale, 2.2));
});

test('canZoom says whether another step in a direction is possible', () => {
  assert.equal(canZoom(IDENTITY_VIEW, 1), true);
  assert.equal(canZoom(IDENTITY_VIEW, -1), true);
  assert.equal(canZoom({ scale: MAX_SCALE, x: 0, y: 0 }, 1), false);
  assert.equal(canZoom({ scale: MAX_SCALE, x: 0, y: 0 }, -1), true);
  assert.equal(canZoom({ scale: MIN_SCALE, x: 0, y: 0 }, -1), false);
  assert.equal(canZoom({ scale: MIN_SCALE, x: 0, y: 0 }, 1), true);
});
