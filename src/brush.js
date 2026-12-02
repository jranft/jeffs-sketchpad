// Brush stroke geometry: pure math, no DOM, so it can be unit-tested.
//
// A finger has no pressure, so the brush uses speed instead: slow movement
// lays down a fat line and fast movement a thin one, with a tapered start,
// like a loaded brush. Speed is measured as the distance between consecutive
// touch samples (they arrive at a steady rate, so distance tracks speed).

import { segmentAt } from './strokes.js';

export const BRUSH_MIN = 4; // thinnest line, in pixels (moving fast)
export const BRUSH_MAX = 16; // fattest line (moving slowly)
const FAST = 28; // sample spacing, in pixels, at which the brush is thinnest
const SMOOTHING = 0.2; // how quickly the width follows speed changes (0-1)
const TAPER_DISTANCE = 24; // the start grows to full width over this many pixels of travel

// One width per point.
export function brushWidths(points) {
  const widths = [];
  let speed = 0; // smoothed distance between samples
  let length = 0; // distance drawn so far
  for (let i = 0; i < points.length; i++) {
    if (i > 0) {
      const d = Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
      // The first movement sets the speed outright, so a fast stroke doesn't
      // start with a fat blob while the estimate catches up from zero.
      speed = i === 1 ? d : speed + (d - speed) * SMOOTHING;
      length += d;
    }
    const slowness = 1 - Math.min(1, speed / FAST); // 1 = crawling, 0 = fast
    const width = BRUSH_MIN + (BRUSH_MAX - BRUSH_MIN) * slowness;
    const taper = Math.min(1, 0.4 + (0.6 * length) / TAPER_DISTANCE);
    widths.push(width * taper);
  }
  return widths;
}

// The width of the curve segment that ends at point i (see segmentAt).
function widthOfSegment(widths, i) {
  return i === 1 ? (widths[0] + widths[1]) / 2 : widths[i - 1];
}

function segmentWithWidth(points, widths, i) {
  return { ...segmentAt(points, i), width: widthOfSegment(widths, i) };
}

// The one new segment made by the newest point, for drawing as the finger
// moves. Returns { from, cmd, width } or null for fewer than two points.
export function latestBrushSegment(points) {
  if (points.length < 2) return null;
  return segmentWithWidth(points, brushWidths(points), points.length - 1);
}

// The whole stroke as a chain of { from, cmd, width } segments: one per point
// after the first, plus a final straight bit to the last point so the line
// ends exactly where the finger lifted. A single tap has none (draw a dot).
export function brushSegments(points) {
  const n = points.length;
  if (n < 2) return [];
  const widths = brushWidths(points);
  const segments = [];
  for (let i = 1; i < n; i++) segments.push(segmentWithWidth(points, widths, i));
  const prev = points[n - 2];
  const last = points[n - 1];
  segments.push({
    from: { x: (prev.x + last.x) / 2, y: (prev.y + last.y) / 2 },
    cmd: { type: 'line', x: last.x, y: last.y },
    width: widths[n - 1],
  });
  return segments;
}
