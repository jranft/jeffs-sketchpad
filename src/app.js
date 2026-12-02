import {
  createStroke,
  addPoint,
  pathCommands,
  latestSegment,
  tailSegment,
  undoStroke,
} from './strokes.js';
import { COLORS, DEFAULT_COLOR } from './palette.js';
import { defaultVanishingPoint, onePointGuides } from './guides.js';

const canvas = document.getElementById('canvas');
const guidesCanvas = document.getElementById('guides');
const undoButton = document.getElementById('undo');
const guidesButton = document.getElementById('guides-toggle');
const swatchBar = document.getElementById('swatches');
const ctx = canvas.getContext('2d');
const gctx = guidesCanvas.getContext('2d');

// Perspective guides sit on their own layer, so they are never part of the
// sketch. The vanishing point can be dragged in a later sprint (null = default).
let guidesOn = false;
let vanishingPoint = null;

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

function drawGuides() {
  const w = guidesCanvas.clientWidth;
  const h = guidesCanvas.clientHeight;
  gctx.clearRect(0, 0, w, h);
  if (!guidesOn) return;

  const vp = vanishingPoint || defaultVanishingPoint(w, h);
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

  // A ring marks the vanishing point.
  gctx.beginPath();
  gctx.arc(vp.x, vp.y, 7, 0, Math.PI * 2);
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
  current = createStroke(pen);
  addPoint(current, pointFrom(e), 0);
  e.preventDefault();
});

canvas.addEventListener('pointermove', (e) => {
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
