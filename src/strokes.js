// Pure stroke logic: no DOM, so it can be unit-tested with Node.
//
// A stroke is { tool, color, size, points: [{x, y}, ...] }. Finger input is jittery,
// so lines are drawn as quadratic curves that pass through the midpoints
// between consecutive points, using each real point as a control point.

const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

export function createStroke({ tool = 'pen', color, size }) {
  return { tool, color, size, points: [] };
}

// Adds a point unless it is closer than minDist to the previous one.
// Returns true if the point was added.
export function addPoint(stroke, point, minDist = 1) {
  const last = stroke.points[stroke.points.length - 1];
  if (last && Math.hypot(point.x - last.x, point.y - last.y) < minDist) {
    return false;
  }
  stroke.points.push({ x: point.x, y: point.y });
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

// The one new curve segment created by the most recent point, so the app can
// draw while the finger moves without redrawing the whole sketch.
// Returns { from, cmd } or null if there are fewer than two points.
export function latestSegment(points) {
  const n = points.length;
  if (n < 2) return null;
  if (n === 2) {
    const end = mid(points[0], points[1]);
    return { from: { ...points[0] }, cmd: { type: 'line', x: end.x, y: end.y } };
  }
  const from = mid(points[n - 3], points[n - 2]);
  const end = mid(points[n - 2], points[n - 1]);
  return {
    from,
    cmd: { type: 'quad', cx: points[n - 2].x, cy: points[n - 2].y, x: end.x, y: end.y },
  };
}

// The final straight bit from the last midpoint to the last point, drawn when
// the finger lifts so the line ends exactly where the finger did.
export function tailSegment(points) {
  const n = points.length;
  if (n < 2) return null;
  return {
    from: mid(points[n - 2], points[n - 1]),
    cmd: { type: 'line', x: points[n - 1].x, y: points[n - 1].y },
  };
}

// Removes and returns the most recent finished stroke, or null if there is none.
export function undoStroke(strokes) {
  return strokes.pop() ?? null;
}
