// Perspective guide geometry: pure math, no DOM, so it can be unit-tested.
//
// One-point perspective has a horizon line (eye level) and a single vanishing
// point on it. Lines that run away from the viewer all converge there, so the
// guides are a fan of rays out of that point. All coordinates are in screen
// pixels, with y increasing downward.

// Eye level a bit above the middle, so there is more ground than sky.
export function defaultVanishingPoint(width, height) {
  return { x: width / 2, y: height * 0.4 };
}

// Clips the ray `origin + t * dir` (t >= 0) to the rectangle [0,width] x [0,height].
// Returns { x1, y1, x2, y2 } or null if the ray never crosses the rectangle.
// Works whether the origin is inside or outside the rectangle.
export function clipRay(origin, dir, width, height) {
  let tMin = 0;
  let tMax = Infinity;
  for (const [o, d, size] of [
    [origin.x, dir.x, width],
    [origin.y, dir.y, height],
  ]) {
    if (d === 0) {
      if (o < 0 || o > size) return null; // parallel to this edge pair and outside it
    } else {
      const t1 = (0 - o) / d;
      const t2 = (size - o) / d;
      tMin = Math.max(tMin, Math.min(t1, t2));
      tMax = Math.min(tMax, Math.max(t1, t2));
    }
  }
  if (tMin >= tMax) return null;
  return {
    x1: origin.x + dir.x * tMin,
    y1: origin.y + dir.y * tMin,
    x2: origin.x + dir.x * tMax,
    y2: origin.y + dir.y * tMax,
  };
}

// Rounds away floating-point dust so 90 degrees is exactly vertical.
const tidy = (n) => Math.round(n * 1e12) / 1e12;

// The guides for one-point perspective: the horizon plus rays every
// `stepDegrees` around the vanishing point. The two horizontal rays are left
// out because the horizon already covers them.
export function onePointGuides({ width, height, vanishing, stepDegrees = 15 }) {
  const horizon = { x1: 0, y1: vanishing.y, x2: width, y2: vanishing.y };
  const rays = [];
  for (let deg = 0; deg < 360; deg += stepDegrees) {
    if (deg % 180 === 0) continue;
    const rad = (deg * Math.PI) / 180;
    const dir = { x: tidy(Math.cos(rad)), y: tidy(-Math.sin(rad)) };
    const seg = clipRay(vanishing, dir, width, height);
    if (seg) rays.push(seg);
  }
  return { horizon, rays, vanishing };
}

// ---- Dragging the vanishing point ----

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

// Where to draw (and hit-test) the grab handle. Normally that is the vanishing
// point itself. If the point is off screen, or behind the toolbar, the handle
// is pinned to the nearest spot inside `reach` so there is always something to
// grab. `reach` is the part of the screen a finger can get to:
// { left, top, right, bottom }. `inset` keeps the handle off the very edge.
export function handlePosition(vp, reach, inset = 16) {
  const x = clamp(vp.x, reach.left + inset, reach.right - inset);
  const y = clamp(vp.y, reach.top + inset, reach.bottom - inset);
  return { x, y, pinned: x !== vp.x || y !== vp.y };
}

// True if a touch is close enough to the handle to grab it (a 48px target).
export function isNearHandle(point, handle, radius = 24) {
  return Math.hypot(point.x - handle.x, point.y - handle.y) <= radius;
}

// The vanishing point after the finger has moved from `startPointer` to
// `pointer`. It moves by the same distance as the finger, so it never jumps
// to the fingertip. The point may leave the screen, but only so far: up to
// 2 screen widths (or heights) beyond any edge, which keeps the math sane and
// the point recoverable.
export function moveVanishingPoint(startVp, startPointer, pointer, width, height) {
  return {
    x: clamp(startVp.x + (pointer.x - startPointer.x), -2 * width, 3 * width),
    y: clamp(startVp.y + (pointer.y - startPointer.y), -2 * height, 3 * height),
  };
}
