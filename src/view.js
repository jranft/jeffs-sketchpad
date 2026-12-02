// Zoom and pan: pure math, no DOM, so it can be unit-tested.
//
// Strokes live on the "page" (world coordinates). The view says how the page is
// laid onto the screen: screen = page * scale + (x, y). At 100% with no offset
// the page and the screen are the same, which is how every sketch starts.

export const MIN_SCALE = 0.25; // 25%
export const MAX_SCALE = 32; // 3200%
export const IDENTITY_VIEW = { scale: 1, x: 0, y: 0 };

const SNAP = 0.03; // a zoom that ends this close to 100% snaps to exactly 100%
const MIN_SPAN = 24; // fingers closer than this (px) count as this far apart, so a pinch that starts touching cannot explode

export const clampScale = (s) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, s));

export const toWorld = (view, p) => ({ x: (p.x - view.x) / view.scale, y: (p.y - view.y) / view.scale });
export const toScreen = (view, p) => ({ x: p.x * view.scale + view.x, y: p.y * view.scale + view.y });

// A new view at `newScale` (limited to the allowed range) in which the page
// point that was under `anchor` (a screen point) is still under it.
export function zoomAbout(view, anchor, newScale) {
  const scale = clampScale(newScale);
  const w = toWorld(view, anchor);
  return { scale, x: anchor.x - w.x * scale, y: anchor.y - w.y * scale };
}

// The view for a two-finger gesture. `startPts` are where the fingers landed
// and `pts` where they are now (both [a, b], screen points); `startView` is the
// view when they landed. The zoom follows how far apart the fingers are, and
// the page point that was between the fingers stays between them, so the same
// gesture zooms and pans at once.
export function pinchView(startView, startPts, pts) {
  const [a0, b0] = startPts;
  const [a1, b1] = pts;
  const d0 = Math.max(Math.hypot(b0.x - a0.x, b0.y - a0.y), MIN_SPAN);
  const d1 = Math.hypot(b1.x - a1.x, b1.y - a1.y);
  const scale = clampScale((startView.scale * d1) / d0);
  const world = toWorld(startView, { x: (a0.x + b0.x) / 2, y: (a0.y + b0.y) / 2 });
  const mid = { x: (a1.x + b1.x) / 2, y: (a1.y + b1.y) / 2 };
  return { scale, x: mid.x - world.x * scale, y: mid.y - world.y * scale };
}

const ZOOM_STEP = 2; // each press of the zoom buttons doubles or halves the magnification

// One press of a zoom button: `direction` is +1 (in) or -1 (out). The page point
// under `anchor` stays put.
export function stepZoom(view, anchor, direction) {
  return zoomAbout(view, anchor, view.scale * ZOOM_STEP ** direction);
}

// Is there room to zoom further in that direction?
export function canZoom(view, direction) {
  return direction > 0 ? view.scale < MAX_SCALE : view.scale > MIN_SCALE;
}

// When a gesture ends almost at 100%, make it exactly 100%.
export function settleView(view, anchor) {
  return Math.abs(view.scale - 1) < SNAP ? zoomAbout(view, anchor, 1) : view;
}

// Where "reset" goes: 100% at the origin, the way every sketch starts, as long as
// any part of the sketch can be seen there. Only if the sketch is entirely off
// screen (panned far away) does it go to 100% with the sketch centred instead.
// `bounds` is { left, top, right, bottom } of the sketch, or null if it is empty.
export function resetView(bounds, width, height) {
  if (!bounds) return IDENTITY_VIEW;
  const someOnScreen = bounds.right > 0 && bounds.bottom > 0 && bounds.left < width && bounds.top < height;
  if (someOnScreen) return IDENTITY_VIEW;
  const cx = (bounds.left + bounds.right) / 2;
  const cy = (bounds.top + bounds.bottom) / 2;
  return { scale: 1, x: width / 2 - cx, y: height / 2 - cy };
}

// '250%'
export const formatZoom = (scale) => `${Math.round(scale * 100)}%`;
