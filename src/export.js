// Working out what to save as a picture: pure math, no DOM, so it can be
// unit-tested. The picture is the area the sketch covers (plus a margin), not
// whatever happens to be on screen, so nothing is cut off.

import { BRUSH_MAX } from './brush.js';

// Half the widest the stroke's line can be, in page units. Strokes drawn while
// zoomed in were drawn thinner in page units (size is already divided by the
// zoom), but the brush's width range is in screen pixels, so it is divided here.
function strokeRadius(stroke) {
  const zoom = stroke.zoom || 1;
  return stroke.tool === 'brush' ? BRUSH_MAX / zoom / 2 : stroke.size / 2;
}

// { left, top, right, bottom } around all of a stroke's points and its line width.
export function strokeBounds(stroke) {
  const r = strokeRadius(stroke);
  const xs = stroke.points.map((p) => p.x);
  const ys = stroke.points.map((p) => p.y);
  return {
    left: Math.min(...xs) - r,
    top: Math.min(...ys) - r,
    right: Math.max(...xs) + r,
    bottom: Math.max(...ys) + r,
  };
}

// The box around every stroke, or null for an empty sketch.
export function sketchBounds(strokes) {
  const all = strokes.filter((s) => s.points.length > 0).map(strokeBounds);
  if (all.length === 0) return null;
  return {
    left: Math.min(...all.map((b) => b.left)),
    top: Math.min(...all.map((b) => b.top)),
    right: Math.max(...all.map((b) => b.right)),
    bottom: Math.max(...all.map((b) => b.bottom)),
  };
}

// Where to cut the picture and how sharp to make it: { x, y, width, height,
// scale }, in page units (scale = output pixels per page unit), or null if
// there is nothing to save. The scale matches the screen's pixel density, and
// goes higher if detail was drawn while zoomed in, but never past maxPixels on
// the longest side.
export function exportPlan(strokes, { dpr = 1, margin = 24, minSize = 240, maxPixels = 4096 } = {}) {
  const bounds = sketchBounds(strokes);
  if (!bounds) return null;

  const width = Math.max(bounds.right - bounds.left + 2 * margin, minSize);
  const height = Math.max(bounds.bottom - bounds.top + 2 * margin, minSize);
  const cx = (bounds.left + bounds.right) / 2;
  const cy = (bounds.top + bounds.bottom) / 2;

  const maxZoom = Math.max(1, ...strokes.map((s) => s.zoom || 1));
  const scale = Math.min(dpr * maxZoom, maxPixels / Math.max(width, height));
  return { x: cx - width / 2, y: cy - height / 2, width, height, scale };
}

// 'sketch-2026-12-02-090507.png'
export function exportFilename(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  const day = `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
  const time = `${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
  return `sketch-${day}-${time}.png`;
}
