// Pure stroke logic: no DOM, so it can be unit-tested with Node.
//
// A stroke is { tool, color, size, zoom, points: [{x, y}, ...] }, where zoom is
// how far the view was zoomed in when it was drawn (1 = normal). Finger input is jittery,
// so lines are drawn as quadratic curves that pass through the midpoints
// between consecutive points, using each real point as a control point.

const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

export function createStroke({ tool = 'pen', color, size, zoom = 1 }) {
  return { tool, color, size, zoom, points: [] };
}

// Rounds a coordinate to a tenth of a screen pixel: plenty for any eye, and it
// keeps saved sketches small. Points are rounded as they are captured, so what
// is drawn is exactly what is saved. Zoomed in, a page unit is many screen
// pixels, so the rounding gets finer in step.
export function roundCoord(n, zoom = 1) {
  const decimals = 1 + Math.max(0, Math.ceil(Math.log10(zoom)));
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
}

// Adds a point unless it is closer than minDist to the previous one. The default
// is one screen pixel, which is a shorter distance on the page when zoomed in.
// Returns true if the point was added.
export function addPoint(stroke, point, minDist = 1 / (stroke.zoom || 1)) {
  const zoom = stroke.zoom || 1;
  const x = roundCoord(point.x, zoom);
  const y = roundCoord(point.y, zoom);
  const last = stroke.points[stroke.points.length - 1];
  if (last && Math.hypot(x - last.x, y - last.y) < minDist) {
    return false;
  }
  stroke.points.push({ x, y });
  return true;
}

// The full smoothed path for a stroke, as drawing commands.
export function pathCommands(points) {
  const n = points.length;
  if (n === 0) return [];
  if (n === 1) return [{ type: 'dot', x: points[0].x, y: points[0].y }];

  const first = mid(points[0], points[1]);
  const cmds = [
    { type: 'move', x: points[0].x, y: points[0].y },
    { type: 'line', x: first.x, y: first.y },
  ];
  for (let i = 1; i < n - 1; i++) {
    const end = mid(points[i], points[i + 1]);
    cmds.push({ type: 'quad', cx: points[i].x, cy: points[i].y, x: end.x, y: end.y });
  }
  cmds.push({ type: 'line', x: points[n - 1].x, y: points[n - 1].y });
  return cmds;
}

// The curve segment that ends at point `i` (i >= 1): the stretch between the
// midpoints around the previous point, bending toward that point. The first
// segment is a straight run from the first point to the first midpoint.
// Returns { from, cmd }.
export function segmentAt(points, i) {
  if (i === 1) {
    const end = mid(points[0], points[1]);
    return { from: { ...points[0] }, cmd: { type: 'line', x: end.x, y: end.y } };
  }
  const from = mid(points[i - 2], points[i - 1]);
  const end = mid(points[i - 1], points[i]);
  return {
    from,
    cmd: { type: 'quad', cx: points[i - 1].x, cy: points[i - 1].y, x: end.x, y: end.y },
  };
}

// The one new segment created by the most recent point, so the app can draw
// while the finger moves without redrawing the whole sketch.
// Returns { from, cmd } or null if there are fewer than two points.
export function latestSegment(points) {
  return points.length < 2 ? null : segmentAt(points, points.length - 1);
}

// Removes and returns the most recent finished stroke, or null if there is none.
export function undoStroke(strokes) {
  return strokes.pop() ?? null;
}
