import {
  createStroke,
  addPoint,
  pathCommands,
  latestSegment,
  undoStroke,
} from './strokes.js';
import { GRAIN_SIZE, grainAlphas, hexToRgb } from './pencil.js';
import { latestBrushSegment, brushSegments } from './brush.js';
import { exportPlan, exportFilename } from './export.js';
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
const clearButton = document.getElementById('clear');
const saveButton = document.getElementById('save');
const confirmClear = document.getElementById('confirm-clear');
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

// ---- Drawing ----
//
// Finished strokes are painted onto an off-screen layer. The screen shows that
// layer plus the stroke being drawn. Opaque tools (pen, sharpie, brush) paint each
// new curve segment straight onto the screen as the finger moves. The pencil is
// translucent, so painting segment by segment would double up at every joint;
// it redraws its whole stroke as one path each time instead.
const layer = document.createElement('canvas');
const lctx = layer.getContext('2d');

// Pencil grain, one tile per color: a tile of random transparency in that
// color. Stroking with it as a pattern gives a speckled, translucent line.
const grainTiles = new Map();
const grainPatterns = new Map();

function grainPattern(color) {
  const dpr = window.devicePixelRatio || 1;
  const key = `${color}@${dpr}`;
  let pattern = grainPatterns.get(key);
  if (!pattern) {
    let tile = grainTiles.get(color);
    if (!tile) {
      tile = document.createElement('canvas');
      tile.width = tile.height = GRAIN_SIZE;
      const { r, g, b } = hexToRgb(color);
      const image = new ImageData(GRAIN_SIZE, GRAIN_SIZE);
      const alphas = grainAlphas();
      for (let i = 0; i < alphas.length; i++) {
        image.data.set([r, g, b, alphas[i]], i * 4);
      }
      tile.getContext('2d').putImageData(image, 0, 0);
      grainTiles.set(color, tile);
    }
    pattern = ctx.createPattern(tile, 'repeat');
    // One tile pixel = one device pixel, so the grain is fine on Retina screens.
    pattern.setTransform(new DOMMatrix().scale(1 / dpr));
    grainPatterns.set(key, pattern);
  }
  return pattern;
}

const isOpaqueTool = (stroke) => stroke.tool !== 'pencil';

function applyStyle(c, stroke) {
  const ink = stroke.tool === 'pencil' ? grainPattern(stroke.color) : stroke.color;
  c.strokeStyle = ink;
  c.fillStyle = ink;
  c.lineWidth = stroke.size;
  c.lineCap = 'round';
  c.lineJoin = 'round';
}

function drawDot(c, stroke, x, y) {
  applyStyle(c, stroke);
  c.beginPath();
  c.arc(x, y, stroke.size / 2, 0, Math.PI * 2);
  c.fill();
}

// One new curve segment, painted as the finger moves (opaque tools only). The
// brush gives each segment its own width.
function drawSegment(c, stroke, { from, cmd, width }) {
  applyStyle(c, stroke);
  if (width) c.lineWidth = width;
  c.beginPath();
  c.moveTo(from.x, from.y);
  if (cmd.type === 'quad') c.quadraticCurveTo(cmd.cx, cmd.cy, cmd.x, cmd.y);
  else c.lineTo(cmd.x, cmd.y);
  c.stroke();
}

// A whole stroke: a chain of variable-width segments for the brush, a single
// path for everything else.
function drawStrokeTo(c, stroke) {
  if (stroke.tool === 'brush' && stroke.points.length > 1) {
    for (const seg of brushSegments(stroke.points)) drawSegment(c, stroke, seg);
    return;
  }
  applyStyle(c, stroke);
  c.beginPath();
  for (const cmd of pathCommands(stroke.points)) {
    if (cmd.type === 'dot') return drawDot(c, stroke, cmd.x, cmd.y);
    if (cmd.type === 'move') c.moveTo(cmd.x, cmd.y);
    else if (cmd.type === 'line') c.lineTo(cmd.x, cmd.y);
    else c.quadraticCurveTo(cmd.cx, cmd.cy, cmd.x, cmd.y);
  }
  c.stroke();
}

// Repaints the off-screen layer from the list of finished strokes.
function renderLayer() {
  lctx.clearRect(0, 0, canvas.clientWidth, canvas.clientHeight);
  for (const s of strokes) drawStrokeTo(lctx, s);
}

// Repaints the screen: the layer, then the stroke in progress.
function redraw() {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(layer, 0, 0, w, h);
  if (current) drawStrokeTo(ctx, current);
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
  layer.width = canvas.width;
  layer.height = canvas.height;
  lctx.setTransform(window.devicePixelRatio || 1, 0, 0, window.devicePixelRatio || 1, 0, 0);
  renderLayer();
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
  let added = false;
  for (const ev of events.length ? events : [e]) {
    if (addPoint(current, pointFrom(ev))) {
      added = true;
      if (isOpaqueTool(current)) {
        const seg = current.tool === 'brush' ? latestBrushSegment(current.points) : latestSegment(current.points);
        if (seg) drawSegment(ctx, current, seg);
      }
    }
  }
  if (added && !isOpaqueTool(current)) redraw();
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
  // Commit: paint the finished stroke onto the layer, then show the layer, so
  // what you see afterwards is exactly what undo and rotation will redraw.
  strokes.push(current);
  drawStrokeTo(lctx, current);
  current = null;
  activePointerId = null;
  redraw();
  updateToolbar();
}

function updateToolbar() {
  undoButton.disabled = strokes.length === 0;
  clearButton.disabled = strokes.length === 0;
  saveButton.disabled = strokes.length === 0 || saving;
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

// ---- Saving as a picture ----
//
// The picture is everything drawn, on white, with a margin, and without the
// perspective guides. On a phone this opens the share sheet (Photos, Messages,
// Files...); where sharing files is not possible it downloads a PNG instead.

let saving = false;

async function renderSketchPng() {
  const plan = exportPlan(strokes, { dpr: window.devicePixelRatio || 1 });
  if (!plan) return null;
  const out = document.createElement('canvas');
  out.width = Math.round(plan.width * plan.scale);
  out.height = Math.round(plan.height * plan.scale);
  const c = out.getContext('2d');
  c.fillStyle = '#ffffff';
  c.fillRect(0, 0, out.width, out.height);
  c.scale(plan.scale, plan.scale);
  c.translate(-plan.x, -plan.y);
  for (const s of strokes) drawStrokeTo(c, s);
  return new Promise((resolve) => out.toBlob(resolve, 'image/png'));
}

function downloadFile(file) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

saveButton.addEventListener('click', async () => {
  if (saving || current || strokes.length === 0) return;
  saving = true;
  updateToolbar();
  try {
    const blob = await renderSketchPng();
    if (!blob) return;
    const file = new File([blob], exportFilename(), { type: 'image/png' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: 'Sketch' });
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return; // the person closed the share sheet
        // Any other failure (say the browser refused): fall back to a download.
      }
    }
    downloadFile(file);
  } finally {
    saving = false;
    updateToolbar();
  }
});

// Clearing asks first, and Cancel is the default so a stray tap can't wipe the sketch.
clearButton.addEventListener('click', () => {
  if (current || strokes.length === 0) return;
  if (confirmClear.showModal) confirmClear.showModal();
  else if (window.confirm("Clear the whole sketch? This can't be undone.")) clearSketch();
});

confirmClear.addEventListener('close', () => {
  if (confirmClear.returnValue === 'clear') clearSketch();
  confirmClear.returnValue = ''; // so pressing Escape later doesn't reuse an old answer
});

function clearSketch() {
  strokes.length = 0;
  renderLayer();
  redraw();
  updateToolbar();
}

undoButton.addEventListener('click', () => {
  if (current) return; // don't change the sketch under a finger that is drawing
  if (undoStroke(strokes)) {
    renderLayer();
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
