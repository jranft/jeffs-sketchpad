import {
  createStroke,
  addPoint,
  pathCommands,
  latestSegment,
  tailSegment,
  undoStroke,
} from './strokes.js';
import { COLORS, DEFAULT_COLOR } from './palette.js';
import {
  defaultVanishingPoint,
  onePointGuides,
  handlePosition,
  isNearHandle,
  moveVanishingPoint,
} from './guides.js';

const canvas = document.getElementById('canvas');
const guidesCanvas = document.getElementById('guides');
const undoButton = document.getElementById('undo');
const guidesButton = document.getElementById('guides-toggle');
const swatchBar = document.getElementById('swatches');
const ctx = canvas.getContext('2d');
const gctx = guidesCanvas.getContext('2d');

// Perspective guides sit on their own layer, so they are never part of the
// sketch. The vanishing point is remembered as a fraction of the screen size
// (null = the default spot), so rotating the phone keeps it in the same place.
let guidesOn = false;
let vanishingFraction = null; // { x, y }
let guideDrag = null; // set while a finger is dragging the vanishing point

// The pen used for the next stroke. createStroke copies these values, so
// changing the color never recolors strokes that are already drawn.
// Brush size picker comes in a later sprint.
const pen = { color: DEFAULT_COLOR, size: 4 };

const strokes = []; // finished strokes; the source of truth for redrawing
let current = null; // stroke being drawn right now
let activePointerId = null; // only follow one finger at a time

function applyStyle(stroke) {
  ctx.strokeStyle = stroke.color;
  ctx.fillStyle = stroke.color;
  ctx.lineWidth = stroke.size;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
}

function drawDot(stroke, x, y) {
  applyStyle(stroke);
  ctx.beginPath();
  ctx.arc(x, y, stroke.size / 2, 0, Math.PI * 2);
  ctx.fill();
}

function drawSegment(stroke, { from, cmd }) {
  applyStyle(stroke);
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  if (cmd.type === 'quad') ctx.quadraticCurveTo(cmd.cx, cmd.cy, cmd.x, cmd.y);
  else ctx.lineTo(cmd.x, cmd.y);
  ctx.stroke();
}

function drawStroke(stroke) {
  applyStyle(stroke);
  ctx.beginPath();
  for (const c of pathCommands(stroke.points)) {
    if (c.type === 'dot') return drawDot(stroke, c.x, c.y);
    if (c.type === 'move') ctx.moveTo(c.x, c.y);
    else if (c.type === 'line') ctx.lineTo(c.x, c.y);
    else ctx.quadraticCurveTo(c.cx, c.cy, c.x, c.y);
  }
  ctx.stroke();
}

function redraw() {
  ctx.clearRect(0, 0, canvas.clientWidth, canvas.clientHeight);
  for (const s of strokes) drawStroke(s);
  if (current) drawStroke(current);
}

const GUIDE_COLOR = '30, 136, 229'; // blue, so it never looks like a pen color

function currentVanishingPoint(w, h) {
  return vanishingFraction
    ? { x: vanishingFraction.x * w, y: vanishingFraction.y * h }
    : defaultVanishingPoint(w, h);
}

// The part of the screen a finger can reach: everything above the toolbar
// (all of it when the toolbar is hidden).
function fingerReach(w, h) {
  const hidden = dock.classList.contains('hidden');
  return { left: 0, top: 0, right: w, bottom: hidden ? h : Math.min(h, dock.getBoundingClientRect().top) };
}

function drawGuides() {
  const w = guidesCanvas.clientWidth;
  const h = guidesCanvas.clientHeight;
  gctx.clearRect(0, 0, w, h);
  if (!guidesOn) return;

  const vp = currentVanishingPoint(w, h);
  const { horizon, rays } = onePointGuides({ width: w, height: h, vanishing: vp });

  gctx.lineCap = 'round';
  gctx.strokeStyle = `rgba(${GUIDE_COLOR}, 0.35)`;
  gctx.lineWidth = 1;
  gctx.beginPath();
  for (const r of rays) {
    gctx.moveTo(r.x1, r.y1);
    gctx.lineTo(r.x2, r.y2);
  }
  gctx.stroke();

  // The horizon is a little stronger than the rays.
  gctx.strokeStyle = `rgba(${GUIDE_COLOR}, 0.7)`;
  gctx.lineWidth = 1.5;
  gctx.beginPath();
  gctx.moveTo(horizon.x1, horizon.y1);
  gctx.lineTo(horizon.x2, horizon.y2);
  gctx.stroke();

  // The handle you grab to move the vanishing point. A hollow ring when the
  // point is on screen; a solid dot pinned to the edge when it is not, so it
  // can always be grabbed back. It swells while being dragged.
  const handle = handlePosition(vp, fingerReach(w, h));
  gctx.lineWidth = 1.5;
  gctx.beginPath();
  gctx.arc(handle.x, handle.y, guideDrag ? 12 : 8, 0, Math.PI * 2);
  gctx.fillStyle = `rgba(${GUIDE_COLOR}, ${handle.pinned ? 0.85 : guideDrag ? 0.25 : 0.12})`;
  gctx.fill();
  gctx.stroke();
}

// Size each canvas from the space it actually has, scaled for Retina screens.
function sizeCanvas(c, context) {
  const dpr = window.devicePixelRatio || 1;
  c.width = Math.round(c.clientWidth * dpr);
  c.height = Math.round(c.clientHeight * dpr);
  context.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function resize() {
  sizeCanvas(canvas, ctx);
  sizeCanvas(guidesCanvas, gctx);
  redraw();
  drawGuides();
}

function pointFrom(e) {
  const rect = canvas.getBoundingClientRect();
  return { x: e.clientX - rect.left, y: e.clientY - rect.top };
}

canvas.addEventListener('pointerdown', (e) => {
  if (activePointerId !== null) return;
  // With a mouse, only the left button draws (right-click would open a menu).
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  activePointerId = e.pointerId;
  canvas.setPointerCapture(e.pointerId);

  // A touch on the guides' handle moves the vanishing point instead of drawing.
  if (guidesOn) {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const vp = currentVanishingPoint(w, h);
    const start = pointFrom(e);
    if (isNearHandle(start, handlePosition(vp, fingerReach(w, h)))) {
      guideDrag = { startPointer: start, startVp: vp };
      drawGuides();
      e.preventDefault();
      return;
    }
  }

  current = createStroke(pen);
  addPoint(current, pointFrom(e), 0);
  e.preventDefault();
});

canvas.addEventListener('pointermove', (e) => {
  if (guideDrag && e.pointerId === activePointerId) {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const vp = moveVanishingPoint(guideDrag.startVp, guideDrag.startPointer, pointFrom(e), w, h);
    vanishingFraction = { x: vp.x / w, y: vp.y / h };
    drawGuides();
    e.preventDefault();
    return;
  }
  if (e.pointerId !== activePointerId || !current) return;
  // Safari batches fast finger movement; the coalesced events fill the gaps.
  const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
  for (const ev of events.length ? events : [e]) {
    if (addPoint(current, pointFrom(ev))) {
      const seg = latestSegment(current.points);
      if (seg) drawSegment(current, seg);
    }
  }
  e.preventDefault();
});

function finish(e) {
  if (guideDrag && e.pointerId === activePointerId) {
    guideDrag = null;
    activePointerId = null;
    drawGuides();
    return;
  }
  if (e.pointerId !== activePointerId || !current) return;
  const pts = current.points;
  if (pts.length === 1) drawDot(current, pts[0].x, pts[0].y);
  else {
    const tail = tailSegment(pts);
    if (tail) drawSegment(current, tail);
  }
  strokes.push(current);
  current = null;
  activePointerId = null;
  updateToolbar();
}

function updateToolbar() {
  undoButton.disabled = strokes.length === 0;
}

guidesButton.addEventListener('click', () => {
  guidesOn = !guidesOn;
  guidesButton.setAttribute('aria-pressed', String(guidesOn));
  drawGuides();
});

// One round button per palette color; exactly one is checked at a time.
const swatchButtons = COLORS.map((c) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'swatch';
  b.setAttribute('role', 'radio');
  b.setAttribute('aria-label', c.name);
  b.style.setProperty('--color', c.value);
  b.addEventListener('click', () => selectColor(c.value));
  swatchBar.appendChild(b);
  return { button: b, value: c.value };
});

function selectColor(value) {
  pen.color = value;
  for (const s of swatchButtons) {
    s.button.setAttribute('aria-checked', String(s.value === value));
  }
}

selectColor(pen.color);

// Show/hide the whole toolbar to get the full screen for drawing.
const dock = document.getElementById('dock');
const toggleButton = document.getElementById('toolbar-toggle');

toggleButton.addEventListener('click', () => {
  const hidden = dock.classList.toggle('hidden');
  toggleButton.setAttribute('aria-expanded', String(!hidden));
  toggleButton.setAttribute('aria-label', hidden ? 'Show toolbar' : 'Hide toolbar');
  drawGuides();
});
// The handle's reachable area changes as the toolbar slides, so follow it.
dock.addEventListener('transitionend', (e) => {
  if (e.target === dock) drawGuides();
});

undoButton.addEventListener('click', () => {
  if (current) return; // don't change the sketch under a finger that is drawing
  if (undoStroke(strokes)) {
    redraw();
    updateToolbar();
  }
});

canvas.addEventListener('pointerup', finish);
canvas.addEventListener('pointercancel', finish);

// iOS Safari ignores user-scalable=no; block pinch-zoom and double-tap zoom.
for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
  document.addEventListener(type, (e) => e.preventDefault());
}
document.addEventListener('dblclick', (e) => e.preventDefault());

window.addEventListener('resize', resize);
resize();

// Let the app open offline and be added to the home screen. Needs HTTPS or
// localhost; failing to register must never stop drawing from working.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  });
}
