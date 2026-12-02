import {
  createStroke,
  addPoint,
  pathCommands,
  latestSegment,
  tailSegment,
  undoStroke,
} from './strokes.js';
import { COLORS, DEFAULT_COLOR } from './palette.js';
import { TOOLS, DEFAULT_TOOL_ID, toolById } from './tools.js';
import {
  DEFAULT_GUIDE_LAYOUT,
  onePointGuides,
  twoPointGuides,
  handlePosition,
  isNearHandle,
  moveVanishingPoint,
} from './guides.js';

const canvas = document.getElementById('canvas');
const guidesCanvas = document.getElementById('guides');
const undoButton = document.getElementById('undo');
const guidesButton = document.getElementById('guides-toggle');
const swatchBar = document.getElementById('swatches');
const toolPicker = document.getElementById('tool-picker');
const ctx = canvas.getContext('2d');
const gctx = guidesCanvas.getContext('2d');

// Perspective guides sit on their own layer, so they are never part of the
// sketch. Tapping the guides button cycles off -> one-point -> two-point -> off.
// Positions are kept as fractions of the screen size, so rotating the phone
// keeps them in the same place. The horizon height is shared by both modes.
const GUIDE_MODES = ['off', 'one', 'two'];
const GUIDE_MODE_LABELS = { off: 'off', one: 'one-point', two: 'two-point' };
const PINNED_GAIN = 4; // see moveVanishingPoint: lets a pinned handle travel far
let guidesMode = 'off';
const guideLayout = structuredClone(DEFAULT_GUIDE_LAYOUT); // { y, x: { one, a, b } }
let guideDrag = null; // set while a finger is dragging a vanishing point

// The pen used for the next stroke. createStroke copies these values, so
// changing the color or tool never changes strokes that are already drawn.
// Each tool has its own built-in thickness (see tools.js).
const pen = { tool: DEFAULT_TOOL_ID, color: DEFAULT_COLOR, size: toolById(DEFAULT_TOOL_ID).size };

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

const GUIDE_COLORS = { one: '30, 136, 229', a: '30, 136, 229', b: '0, 150, 136' }; // blues/teal: never a pen color

// The draggable vanishing points for the current mode, in screen pixels.
function guideHandles(w, h) {
  const y = guideLayout.y * h;
  const keys = guidesMode === 'one' ? ['one'] : guidesMode === 'two' ? ['a', 'b'] : [];
  return keys.map((key) => ({ key, point: { x: guideLayout.x[key] * w, y } }));
}

// The part of the screen a finger can reach with a handle: everything above the
// floating show/hide button. That button sits just above the toolbar (or in the
// corner when the toolbar is hidden), so keeping pinned handles clear of it
// means one can never be hidden under it or under the toolbar.
function fingerReach(w, h) {
  const toggleTop = toggleButton.getBoundingClientRect().top;
  return { left: 0, top: 0, right: w, bottom: Math.min(h, toggleTop - 8) };
}

function strokeRays(rays, rgb) {
  gctx.strokeStyle = `rgba(${rgb}, 0.32)`;
  gctx.lineWidth = 1;
  gctx.beginPath();
  for (const r of rays) {
    gctx.moveTo(r.x1, r.y1);
    gctx.lineTo(r.x2, r.y2);
  }
  gctx.stroke();
}

function drawGuides() {
  const w = guidesCanvas.clientWidth;
  const h = guidesCanvas.clientHeight;
  gctx.clearRect(0, 0, w, h);
  if (guidesMode === 'off') return;

  const handles = guideHandles(w, h);
  const vanishing = handles.map((hd) => hd.point);
  gctx.lineCap = 'round';

  let horizon;
  if (guidesMode === 'one') {
    const g = onePointGuides({ width: w, height: h, vanishing: vanishing[0] });
    horizon = g.horizon;
    strokeRays(g.rays, GUIDE_COLORS.one);
  } else {
    const g = twoPointGuides({ width: w, height: h, vanishing, stepDegrees: 18 }); // two fans: a bit airier; 18 divides 90, so verticals stay
    horizon = g.horizon;
    g.fans.forEach((fan, i) => strokeRays(fan.rays, GUIDE_COLORS[handles[i].key]));
  }

  // The horizon is a little stronger than the rays.
  gctx.strokeStyle = `rgba(${GUIDE_COLORS.one}, 0.7)`;
  gctx.lineWidth = 1.5;
  gctx.beginPath();
  gctx.moveTo(horizon.x1, horizon.y1);
  gctx.lineTo(horizon.x2, horizon.y2);
  gctx.stroke();

  // The handles you grab to move the vanishing points. A hollow ring when the
  // point is on screen; a solid dot pinned to the edge when it is not, so it
  // can always be grabbed back. The one being dragged swells.
  const reach = fingerReach(w, h);
  for (const hd of handles) {
    const pos = handlePosition(hd.point, reach);
    const dragging = guideDrag && guideDrag.key === hd.key;
    const rgb = GUIDE_COLORS[hd.key];
    gctx.strokeStyle = `rgba(${rgb}, 0.9)`;
    gctx.lineWidth = 1.5;
    gctx.beginPath();
    gctx.arc(pos.x, pos.y, dragging ? 12 : 8, 0, Math.PI * 2);
    gctx.fillStyle = `rgba(${rgb}, ${pos.pinned ? 0.85 : dragging ? 0.25 : 0.12})`;
    gctx.fill();
    gctx.stroke();
  }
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
  if (guidesMode !== 'off') {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const reach = fingerReach(w, h);
    const start = pointFrom(e);
    let best = null;
    for (const hd of guideHandles(w, h)) {
      const pos = handlePosition(hd.point, reach);
      const dist = Math.hypot(start.x - pos.x, start.y - pos.y);
      if (isNearHandle(start, pos) && (!best || dist < best.dist)) {
        // A handle pinned on one axis only gets extra reach on that axis.
        const gain = { x: pos.x !== hd.point.x ? PINNED_GAIN : 1, y: pos.y !== hd.point.y ? PINNED_GAIN : 1 };
        best = { dist, key: hd.key, startPoint: hd.point, gain };
      }
    }
    if (best) {
      guideDrag = { key: best.key, startPointer: start, startPoint: best.startPoint, gain: best.gain };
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
    const p = moveVanishingPoint(guideDrag.startPoint, guideDrag.startPointer, pointFrom(e), w, h, guideDrag.gain);
    guideLayout.y = p.y / h; // both vanishing points share the horizon
    guideLayout.x[guideDrag.key] = p.x / w;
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

function updateGuidesButton() {
  const on = guidesMode !== 'off';
  guidesButton.setAttribute('aria-pressed', String(on));
  guidesButton.setAttribute('aria-label', `Perspective guides: ${GUIDE_MODE_LABELS[guidesMode]}`);
  guidesButton.dataset.mode = guidesMode;
  guidesButton.querySelector('.badge').textContent = { off: '', one: '1', two: '2' }[guidesMode];
}

guidesButton.addEventListener('click', () => {
  guidesMode = GUIDE_MODES[(GUIDE_MODES.indexOf(guidesMode) + 1) % GUIDE_MODES.length];
  updateGuidesButton();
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

// One button per tool, in a segmented control; exactly one is selected.
const toolButtons = TOOLS.map((t) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'pen-type';
  b.setAttribute('role', 'radio');
  b.textContent = t.name;
  b.addEventListener('click', () => selectTool(t.id));
  toolPicker.appendChild(b);
  return { button: b, id: t.id };
});

function selectTool(id) {
  const tool = toolById(id);
  pen.tool = tool.id;
  pen.size = tool.size;
  for (const t of toolButtons) {
    t.button.setAttribute('aria-checked', String(t.id === tool.id));
  }
}

selectTool(pen.tool);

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
