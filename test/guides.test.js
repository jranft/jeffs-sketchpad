import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_GUIDE_LAYOUT,
  clipRay,
  onePointGuides,
  twoPointGuides,
  handlePosition,
  isNearHandle,
  moveVanishingPoint,
} from '../src/guides.js';

const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;
const W = 400;
const H = 800;

test('default layout: horizon 40% down; one point centered; two points at 15% and 85%', () => {
  assert.deepEqual(DEFAULT_GUIDE_LAYOUT, { y: 0.4, x: { one: 0.5, a: 0.15, b: 0.85 } });
});

test('clipRay runs from an inside point to the rectangle edge', () => {
  const seg = clipRay({ x: 100, y: 100 }, { x: 1, y: 0 }, W, H);
  assert.deepEqual(seg, { x1: 100, y1: 100, x2: W, y2: 100 });
});

test('clipRay returns null when the ray points away from the rectangle', () => {
  assert.equal(clipRay({ x: -50, y: 100 }, { x: -1, y: 0 }, W, H), null);
});

test('clipRay starts at the entry point when the origin is outside', () => {
  const seg = clipRay({ x: -100, y: 100 }, { x: 1, y: 0 }, W, H);
  assert.deepEqual(seg, { x1: 0, y1: 100, x2: W, y2: 100 });
});

test('the horizon spans the full width at the vanishing point height', () => {
  const g = onePointGuides({ width: W, height: H, vanishing: { x: 150, y: 300 } });
  assert.deepEqual(g.horizon, { x1: 0, y1: 300, x2: W, y2: 300 });
});

test('15 degree steps give 22 rays (the two horizontal ones are the horizon)', () => {
  const g = onePointGuides({ width: W, height: H, vanishing: { x: 200, y: 320 } });
  assert.equal(g.rays.length, 22);
});

test('a smaller step gives more rays', () => {
  const g = onePointGuides({ width: W, height: H, vanishing: { x: 200, y: 300 }, stepDegrees: 10 });
  assert.equal(g.rays.length, 34); // 36 minus the two horizontal
});

test('every ray starts at the vanishing point and ends on the screen edge', () => {
  const vp = { x: 200, y: 320 };
  const g = onePointGuides({ width: W, height: H, vanishing: vp });
  for (const r of g.rays) {
    assert.ok(near(r.x1, vp.x) && near(r.y1, vp.y), 'ray must start at the vanishing point');
    const onEdge = near(r.x2, 0) || near(r.x2, W) || near(r.y2, 0) || near(r.y2, H);
    assert.ok(onEdge, `ray end (${r.x2}, ${r.y2}) is not on an edge`);
  }
});

test('there are straight up and straight down rays through the vanishing point', () => {
  const vp = { x: 150, y: 300 };
  const g = onePointGuides({ width: W, height: H, vanishing: vp });
  assert.ok(g.rays.some((r) => near(r.x2, 150) && near(r.y2, 0)), 'missing straight-up ray');
  assert.ok(g.rays.some((r) => near(r.x2, 150) && near(r.y2, H)), 'missing straight-down ray');
});

test('rays are all different directions', () => {
  const g = onePointGuides({ width: W, height: H, vanishing: { x: 200, y: 320 } });
  const dirs = new Set(g.rays.map((r) => `${Math.atan2(r.y2 - r.y1, r.x2 - r.x1).toFixed(6)}`));
  assert.equal(dirs.size, g.rays.length);
});

test('a vanishing point off-screen keeps only rays that cross the screen, clipped to it', () => {
  const g = onePointGuides({ width: W, height: H, vanishing: { x: 700, y: 300 } });
  assert.ok(g.rays.length > 0 && g.rays.length < 22);
  for (const r of g.rays) {
    for (const [x, y] of [[r.x1, r.y1], [r.x2, r.y2]]) {
      assert.ok(x >= -1e-6 && x <= W + 1e-6 && y >= -1e-6 && y <= H + 1e-6, 'point outside screen');
    }
  }
});

// ---- Dragging the vanishing point ----

const reach = { left: 0, top: 0, right: 400, bottom: 800 };

test('handle sits on the vanishing point when it is comfortably on screen', () => {
  assert.deepEqual(handlePosition({ x: 200, y: 300 }, reach), { x: 200, y: 300, pinned: false });
});

test('handle is pinned to the left edge when the point is off to the left', () => {
  assert.deepEqual(handlePosition({ x: -300, y: 300 }, reach, 16), { x: 16, y: 300, pinned: true });
});

test('handle is pinned inside the corner when the point is off past a corner', () => {
  assert.deepEqual(handlePosition({ x: 900, y: 2000 }, reach, 16), { x: 384, y: 784, pinned: true });
});

test('handle stays above the toolbar when the point is behind it', () => {
  const shortReach = { left: 0, top: 0, right: 400, bottom: 680 };
  assert.deepEqual(handlePosition({ x: 200, y: 750 }, shortReach, 16), { x: 200, y: 664, pinned: true });
});

test('isNearHandle is true within the touch radius and false outside it', () => {
  const handle = { x: 200, y: 300 };
  assert.equal(isNearHandle({ x: 210, y: 310 }, handle), true); // ~14px away
  assert.equal(isNearHandle({ x: 224, y: 300 }, handle), true); // exactly 24px
  assert.equal(isNearHandle({ x: 230, y: 300 }, handle), false); // 30px away
});

test('moveVanishingPoint moves by how far the finger moved, with no jump', () => {
  // Finger grabbed 20px right of the point; the point must not snap to the finger.
  const vp = moveVanishingPoint({ x: 200, y: 300 }, { x: 220, y: 310 }, { x: 250, y: 290 }, 400, 800);
  assert.deepEqual(vp, { x: 230, y: 280 });
});

test('moveVanishingPoint can take the point off screen, but not unboundedly far', () => {
  const off = moveVanishingPoint({ x: 200, y: 300 }, { x: 200, y: 300 }, { x: -100, y: 300 }, 400, 800);
  assert.deepEqual(off, { x: -100, y: 300 });
  const far = moveVanishingPoint({ x: 200, y: 300 }, { x: 0, y: 0 }, { x: 99999, y: -99999 }, 400, 800);
  assert.deepEqual(far, { x: 1200, y: -1600 }); // 3x width right, 2x height above
});

// ---- Two-point perspective ----

const twoPts = [{ x: 60, y: 320 }, { x: 340, y: 320 }];

test('two-point guides share one horizon at the vanishing points height', () => {
  const g = twoPointGuides({ width: W, height: H, vanishing: twoPts });
  assert.deepEqual(g.horizon, { x1: 0, y1: 320, x2: W, y2: 320 });
});

test('two-point guides have a fan of 22 rays for each vanishing point', () => {
  const g = twoPointGuides({ width: W, height: H, vanishing: twoPts });
  assert.equal(g.fans.length, 2);
  for (const fan of g.fans) assert.equal(fan.rays.length, 22);
});

test('each fan starts at its own vanishing point', () => {
  const g = twoPointGuides({ width: W, height: H, vanishing: twoPts });
  g.fans.forEach((fan, i) => {
    assert.deepEqual(fan.vanishing, twoPts[i]);
    for (const r of fan.rays) assert.ok(near(r.x1, twoPts[i].x) && near(r.y1, twoPts[i].y));
  });
});

test('a pinned handle can be dragged with extra gain to reach far off-screen', () => {
  // Handle pinned at x=16; the point is at x=0. 100px of finger travel at 4x gain = 400px.
  const vp = moveVanishingPoint({ x: 0, y: 300 }, { x: 16, y: 300 }, { x: 116, y: 300 }, 400, 800, 4);
  assert.deepEqual(vp, { x: 400, y: 300 });
});

test('gain can be set per axis, so only the pinned direction is amplified', () => {
  const vp = moveVanishingPoint({ x: 0, y: 300 }, { x: 16, y: 300 }, { x: 56, y: 330 }, 400, 800, { x: 4, y: 1 });
  assert.deepEqual(vp, { x: 160, y: 330 });
});
