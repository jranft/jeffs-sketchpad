import {
  createStroke,
  addPoint,
  pathCommands,
  latestSegment,
  undoStroke,
} from './strokes.js';
import { GRAIN_SIZE, grainAlphas, hexToRgb } from './pencil.js';
import { BRUSH_OPACITY, brushPasses } from './brush.js';
import { strokeBounds, sketchBounds, exportPlan, exportFilename } from './export.js';
import { saveState, loadState, stashUnreadable } from './storage.js';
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
import {
  IDENTITY_VIEW,
  toWorld,
  toScreen,
  zoomAbout,
  pinchView,
  settleView,
  resetView,
  formatZoom,
  stepZoom,
  canZoom,
} from './view.js';

const canvas = document.getElementById('canvas');
const guidesCanvas = document.getElementById('guides');
const undoButton = document.getElementById('undo');
const clearButton = document.getElementById('clear');
const saveButton = document.getElementById('save');
const confirmClear = document.getElementById('confirm-clear');
const zoomBadge = document.getElementById('zoom-badge');
const zoomOutButton = document.getElementById('zoom-out');
const zoomInButton = document.getElementById('zoom-in');
const guidesButton = document.getElementById('guides-toggle');
const lockButton = document.getElementById('guides-lock');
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
let guidesLocked = false; // locked guides stay put: touching them just draws
let guideDrag = null; // set while a finger is dragging a vanishing point

// The pen used for the next stroke. createStroke copies these values, so
// changing the color or tool never changes strokes that are already drawn.
// Each tool has its own built-in thickness (see tools.js).
const pen = { tool: DEFAULT_TOOL_ID, color: DEFAULT_COLOR, size: toolById(DEFAULT_TOOL_ID).size };

const strokes = []; // finished strokes, in page coordinates; the source of truth for redrawing
let current = null; // stroke being drawn right now
let activePointerId = null; // the one finger that is drawing (or dragging a guide)

// ---- Zoom and pan ----
//
// Strokes live on the page; `view` says how the page sits on the screen (see
// view.js). One finger draws, two fingers pinch and pan. `pointers` tracks every
// finger that is down, and `gesture` is set while a two-finger pinch is underway.
let view = { ...IDENTITY_VIEW };
const pointers = new Map(); // pointerId -> screen point
let gesture = null; // { ids, startView, startPts }
let navigateMode = false; // the Zoom tool: one finger pans instead of drawing
let panDrag = null; // set while one finger is panning in that mode
let viewFrame = null;
let wheelTimer = null;

// ---- Autosave ----
//
// The sketch, pen and guide settings are saved on this device after every
// change (a moment after, so a busy scribble is not saved a hundred times), and
// straight away when the app is hidden or closed. Storage can be missing, full
// or blocked (private browsing); then the app simply works without autosave.
let storage = null;
try {
  storage = window.localStorage;
} catch {
  // blocked: carry on without autosave
}
let saveTimer = null;
let autosaveReady = false; // nothing is saved until the previous session is restored

function saveNow() {
  clearTimeout(saveTimer);
  saveTimer = null;
  saveState(storage, {
    strokes,
    pen: { tool: pen.tool, color: pen.color },
    guides: { mode: guidesMode, layout: guideLayout, locked: guidesLocked },
  });
}

function scheduleSave() {
  if (!autosaveReady) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 400);
}

// Anything still waiting to be saved goes now, before the page can disappear.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && saveTimer !== null) saveNow();
});
window.addEventListener('pagehide', () => {
  if (saveTimer !== null) saveNow();
});

// ---- Drawing ----
//
// Finished strokes are painted onto an off-screen layer. The screen shows that
// layer plus the stroke being drawn. Opaque tools (pen, sharpie) paint each new
// curve segment straight onto the screen as the finger moves. The pencil and the
// brush are translucent, so painting segment by segment would double up at
// every joint; they redraw their whole stroke as one path each time instead.
const layer = document.createElement('canvas');
const lctx = layer.getContext('2d');

// Pencil grain, one tile per color: a tile of random transparency in that
// color. Stroking with it as a pattern gives a speckled, translucent line.
const grainTiles = new Map();

function grainPattern(c, color) {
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
  const pattern = c.createPattern(tile, 'repeat');
  // One tile pixel = one device pixel, whatever the zoom and whether this is the
  // screen or a saved picture, so the grain stays fine.
  pattern.setTransform(new DOMMatrix().scale(1 / c.getTransform().a));
  return pattern;
}

const isOpaqueTool = (stroke) => stroke.tool !== 'pencil' && stroke.tool !== 'brush';

function applyStyle(c, stroke) {
  const ink = stroke.tool === 'pencil' ? grainPattern(c, stroke.color) : stroke.color;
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

// One new curve segment, painted as the finger moves (opaque tools only).
function drawSegment(c, stroke, { from, cmd }) {
  applyStyle(c, stroke);
  c.beginPath();
  c.moveTo(from.x, from.y);
  if (cmd.type === 'quad') c.quadraticCurveTo(cmd.cx, cmd.cy, cmd.x, cmd.y);
  else c.lineTo(cmd.x, cmd.y);
  c.stroke();
}

// A scratch layer for brush strokes (see brush.js). It always matches the size
// of whatever canvas is being drawn on, so the same code draws the screen and
// the saved picture.
const scratch = document.createElement('canvas');
const sctx = scratch.getContext('2d');

// The brush: soft passes on the scratch layer, then the layer laid on at 10%.
// Only the stroke's own bounding box is touched, to stay fast on big pictures.
function drawBrushStroke(c, stroke) {
  const m = c.getTransform();
  const b = strokeBounds(stroke);
  const corners = [
    m.transformPoint({ x: b.left, y: b.top }),
    m.transformPoint({ x: b.right, y: b.top }),
    m.transformPoint({ x: b.left, y: b.bottom }),
    m.transformPoint({ x: b.right, y: b.bottom }),
  ];
  const x0 = Math.max(0, Math.floor(Math.min(...corners.map((p) => p.x))) - 2);
  const y0 = Math.max(0, Math.floor(Math.min(...corners.map((p) => p.y))) - 2);
  const x1 = Math.min(c.canvas.width, Math.ceil(Math.max(...corners.map((p) => p.x))) + 2);
  const y1 = Math.min(c.canvas.height, Math.ceil(Math.max(...corners.map((p) => p.y))) + 2);
  if (x1 <= x0 || y1 <= y0) return;

  if (scratch.width !== c.canvas.width || scratch.height !== c.canvas.height) {
    scratch.width = c.canvas.width;
    scratch.height = c.canvas.height;
  }
  sctx.setTransform(1, 0, 0, 1, 0, 0);
  sctx.clearRect(x0, y0, x1 - x0, y1 - y0);
  sctx.setTransform(m);
  sctx.strokeStyle = stroke.color;
  sctx.fillStyle = stroke.color;
  sctx.lineCap = 'round';
  sctx.lineJoin = 'round';

  const cmds = pathCommands(stroke.points);
  for (const pass of brushPasses(stroke.size)) {
    sctx.globalAlpha = pass.alpha;
    sctx.lineWidth = pass.width;
    sctx.beginPath();
    if (cmds[0] && cmds[0].type === 'dot') {
      sctx.arc(cmds[0].x, cmds[0].y, pass.width / 2, 0, Math.PI * 2);
      sctx.fill();
      continue;
    }
    for (const cmd of cmds) {
      if (cmd.type === 'move') sctx.moveTo(cmd.x, cmd.y);
      else if (cmd.type === 'line') sctx.lineTo(cmd.x, cmd.y);
      else sctx.quadraticCurveTo(cmd.cx, cmd.cy, cmd.x, cmd.y);
    }
    sctx.stroke();
  }
  sctx.globalAlpha = 1;

  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalAlpha = BRUSH_OPACITY;
  c.drawImage(scratch, x0, y0, x1 - x0, y1 - y0, x0, y0, x1 - x0, y1 - y0);
  c.restore();
}

// A whole stroke as a single path (or, for the brush, soft passes at 10%).
function drawStrokeTo(c, stroke) {
  if (stroke.tool === 'brush') return drawBrushStroke(c, stroke);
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

// Two ways to point a canvas: at the screen (1 unit = 1 CSS pixel, scaled up for
// Retina) or at the page through the current zoom and pan. The layer holds a
// picture of the page as seen through the view, so it is redrawn when the view
// changes.
const pixelRatio = () => window.devicePixelRatio || 1;
function applyScreen(c) {
  const d = pixelRatio();
  c.setTransform(d, 0, 0, d, 0, 0);
}
function applyView(c) {
  const d = pixelRatio();
  c.setTransform(d * view.scale, 0, 0, d * view.scale, d * view.x, d * view.y);
}

// Repaints the off-screen layer from the list of finished strokes.
function renderLayer() {
  applyScreen(lctx);
  lctx.clearRect(0, 0, canvas.clientWidth, canvas.clientHeight);
  applyView(lctx);
  for (const s of strokes) drawStrokeTo(lctx, s);
  applyScreen(lctx);
}

// Repaints the screen: the layer, then the stroke in progress.
function redraw() {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  applyScreen(ctx);
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(layer, 0, 0, w, h);
  if (current) {
    applyView(ctx);
    drawStrokeTo(ctx, current);
    applyScreen(ctx);
  }
}

// Everything that depends on the view, redrawn.
function renderView() {
  renderLayer();
  redraw();
  drawGuides();
  updateZoomBadge();
}

// During a gesture, redraw at most once per frame.
function requestViewRender() {
  if (viewFrame !== null) return;
  viewFrame = requestAnimationFrame(() => {
    viewFrame = null;
    renderView();
  });
}

const GUIDE_COLORS = { one: '30, 136, 229', a: '30, 136, 229', b: '0, 150, 136' }; // blues/teal: never a pen color

// The draggable vanishing points for the current mode, in screen pixels. They
// live on the page (so they zoom and pan with the drawing); `guideLayout` holds
// them as fractions of the page-sized window.
function guideHandles(w, h) {
  const y = guideLayout.y * h;
  const keys = guidesMode === 'one' ? ['one'] : guidesMode === 'two' ? ['a', 'b'] : [];
  return keys.map((key) => ({ key, point: toScreen(view, { x: guideLayout.x[key] * w, y }) }));
}

// The part of the screen a finger can reach with a handle: below the zoom
// readout and above the floating show/hide button. Those buttons sit in the
// corners and just above the toolbar, so keeping pinned handles clear of them
// means one can never be hidden under a button or under the toolbar.
function fingerReach(w, h) {
  const toggleTop = toggleButton.getBoundingClientRect().top;
  const badgeBottom = zoomBadge.getBoundingClientRect().bottom;
  return { left: 0, top: Math.max(0, badgeBottom + 8), right: w, bottom: Math.min(h, toggleTop - 8) };
}

// A handle pinned to the screen edge is a way to grab back a point that was
// pushed off-screen. When zoomed in that is just clutter: the lines still show
// where the point is, so the dot is simply not shown (zoom out and it returns).
function handleVisible(pos) {
  return !(pos.pinned && view.scale !== 1);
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
    if (!handleVisible(pos)) continue;
    const dragging = guideDrag && guideDrag.key === hd.key;
    const rgb = GUIDE_COLORS[hd.key];
    gctx.strokeStyle = `rgba(${rgb}, 0.9)`;
    gctx.lineWidth = 1.5;
    gctx.beginPath();
    gctx.arc(pos.x, pos.y, guidesLocked ? 4 : dragging ? 12 : 8, 0, Math.PI * 2);
    gctx.fillStyle = `rgba(${rgb}, ${guidesLocked ? 0.5 : pos.pinned ? 0.85 : dragging ? 0.25 : 0.12})`;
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
  renderView();
}

function pointFrom(e) {
  const rect = canvas.getBoundingClientRect();
  return { x: e.clientX - rect.left, y: e.clientY - rect.top };
}

// A second finger turns the touch into a pinch/pan. Whatever the first finger
// had started (a stroke, a guide drag) is dropped: it was the beginning of the
// gesture, not a mark.
function startGesture() {
  if (current) {
    current = null;
    redraw();
  }
  if (guideDrag) {
    guideDrag = null;
    drawGuides();
  }
  panDrag = null;
  activePointerId = null;
  const ids = [...pointers.keys()].slice(0, 2);
  gesture = { ids, startView: { ...view }, startPts: ids.map((id) => ({ ...pointers.get(id) })) };
}

function endGesture(lastPts) {
  const mid = { x: (lastPts[0].x + lastPts[1].x) / 2, y: (lastPts[0].y + lastPts[1].y) / 2 };
  view = settleView(view, mid);
  gesture = null;
  if (viewFrame !== null) {
    cancelAnimationFrame(viewFrame);
    viewFrame = null;
  }
  renderView();
}

canvas.addEventListener('pointerdown', (e) => {
  // With a mouse, only the left button draws (right-click would open a menu).
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  // A first touch means any finger we still think is down was lost (say, lifted
  // off-screen): forget them so they can't be mistaken for a second finger.
  if (e.isPrimary) {
    pointers.clear();
    gesture = null;
  }
  pointers.set(e.pointerId, pointFrom(e));
  canvas.setPointerCapture(e.pointerId);
  e.preventDefault();

  if (gesture || pointers.size > 2) return; // already pinching, or a third finger: ignore
  if (pointers.size === 2) {
    startGesture();
    return;
  }
  if (activePointerId !== null) return;
  activePointerId = e.pointerId;

  // A touch on the guides' handle moves the vanishing point instead of drawing.
  if (guidesMode !== 'off' && !guidesLocked) {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const reach = fingerReach(w, h);
    const start = pointFrom(e);
    let best = null;
    for (const hd of guideHandles(w, h)) {
      const pos = handlePosition(hd.point, reach);
      if (!handleVisible(pos)) continue;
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
      return;
    }
  }

  // With the Zoom tool chosen, a finger moves the page instead of drawing on it.
  if (navigateMode) {
    panDrag = { startPointer: pointFrom(e), startView: { ...view } };
    return;
  }

  // Lines are drawn as thick on screen as the tool says, whatever the zoom: so
  // on the page they are thinner when zoomed in, which is what makes close-up
  // detail possible. The zoom is stored with the stroke.
  const zoom = Math.round(view.scale * 1000) / 1000;
  current = createStroke({ tool: pen.tool, color: pen.color, size: pen.size / zoom, zoom });
  addPoint(current, toWorld(view, pointFrom(e)), 0);
});

canvas.addEventListener('pointermove', (e) => {
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId, pointFrom(e));
  if (gesture) {
    if (gesture.ids.includes(e.pointerId)) {
      view = pinchView(gesture.startView, gesture.startPts, gesture.ids.map((id) => pointers.get(id)));
      requestViewRender();
    }
    e.preventDefault();
    return;
  }
  if (guideDrag && e.pointerId === activePointerId) {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const p = moveVanishingPoint(guideDrag.startPoint, guideDrag.startPointer, pointFrom(e), w, h, guideDrag.gain);
    const onPage = toWorld(view, p);
    guideLayout.y = onPage.y / h; // both vanishing points share the horizon
    guideLayout.x[guideDrag.key] = onPage.x / w;
    drawGuides();
    e.preventDefault();
    return;
  }
  if (panDrag && e.pointerId === activePointerId) {
    const p = pointFrom(e);
    view = {
      ...panDrag.startView,
      x: panDrag.startView.x + (p.x - panDrag.startPointer.x),
      y: panDrag.startView.y + (p.y - panDrag.startPointer.y),
    };
    requestViewRender();
    e.preventDefault();
    return;
  }
  if (e.pointerId !== activePointerId || !current) return;
  // Safari batches fast finger movement; the coalesced events fill the gaps.
  const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
  let added = false;
  for (const ev of events.length ? events : [e]) {
    if (addPoint(current, toWorld(view, pointFrom(ev)))) {
      added = true;
      if (isOpaqueTool(current)) {
        const seg = latestSegment(current.points);
        if (seg) {
          applyView(ctx);
          drawSegment(ctx, current, seg);
          applyScreen(ctx);
        }
      }
    }
  }
  if (added && !isOpaqueTool(current)) redraw();
  e.preventDefault();
});

function finish(e) {
  const lastPoint = pointers.get(e.pointerId);
  pointers.delete(e.pointerId);
  if (gesture && gesture.ids.includes(e.pointerId)) {
    const other = gesture.ids.find((id) => id !== e.pointerId);
    endGesture([lastPoint || gesture.startPts[0], pointers.get(other) || lastPoint || gesture.startPts[1]]);
    return;
  }
  if (guideDrag && e.pointerId === activePointerId) {
    guideDrag = null;
    activePointerId = null;
    drawGuides();
    scheduleSave();
    return;
  }
  if (panDrag && e.pointerId === activePointerId) {
    panDrag = null;
    activePointerId = null;
    renderView();
    return;
  }
  if (e.pointerId !== activePointerId || !current) return;
  // Commit: paint the finished stroke onto the layer, then show the layer, so
  // what you see afterwards is exactly what undo and rotation will redraw.
  strokes.push(current);
  applyView(lctx);
  drawStrokeTo(lctx, current);
  applyScreen(lctx);
  current = null;
  activePointerId = null;
  redraw();
  updateToolbar();
  scheduleSave();
}

// A mouse wheel (or a trackpad pinch, which browsers send as ctrl + wheel) zooms
// about the pointer; a plain wheel or two-finger trackpad swipe pans.
canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    if (gesture || current) return;
    if (e.ctrlKey) {
      const anchor = pointFrom(e);
      view = zoomAbout(view, anchor, view.scale * Math.exp(-e.deltaY * 0.01));
      clearTimeout(wheelTimer);
      wheelTimer = setTimeout(() => {
        view = settleView(view, anchor); // once it stops, land exactly on 100% if it is close
        renderView();
      }, 150);
    } else {
      view = { ...view, x: view.x - e.deltaX, y: view.y - e.deltaY };
    }
    requestViewRender();
  },
  { passive: false },
);

// ---- The zoom readout ----
//
// Shows how far in (or out) the view is. Tapping it goes back to 100%.
function updateZoomBadge() {
  const text = formatZoom(view.scale);
  zoomBadge.textContent = text;
  zoomBadge.setAttribute('aria-label', `Zoom ${text}. Tap to reset to 100%.`);
  zoomBadge.dataset.zoomed = String(view.scale !== 1); // highlighted whenever the magnification is not 100%
  zoomOutButton.hidden = zoomInButton.hidden = !navigateMode;
  zoomOutButton.disabled = !canZoom(view, -1);
  zoomInButton.disabled = !canZoom(view, 1);
}

zoomBadge.addEventListener('click', () => {
  if (gesture || current) return;
  view = resetView(sketchBounds(strokes), canvas.clientWidth, canvas.clientHeight);
  renderView();
});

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
  lockButton.hidden = !on;
  lockButton.setAttribute('aria-pressed', String(guidesLocked));
  lockButton.setAttribute('aria-label', guidesLocked ? 'Guides locked. Tap to unlock.' : 'Lock guides in place');
}

lockButton.addEventListener('click', () => {
  guidesLocked = !guidesLocked;
  updateGuidesButton();
  drawGuides();
  scheduleSave();
});

guidesButton.addEventListener('click', () => {
  guidesMode = GUIDE_MODES[(GUIDE_MODES.indexOf(guidesMode) + 1) % GUIDE_MODES.length];
  updateGuidesButton();
  drawGuides();
  scheduleSave();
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
  scheduleSave();
}

selectColor(pen.color);

// One button per tool, in a segmented control; exactly one is selected. The last
// option is Zoom: it is not a drawing tool, it turns drawing off so a finger pans
// the page and the - and + buttons appear.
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

const zoomToolButton = document.createElement('button');
zoomToolButton.type = 'button';
zoomToolButton.className = 'pen-type';
zoomToolButton.setAttribute('role', 'radio');
zoomToolButton.setAttribute('aria-label', 'Zoom and move');
zoomToolButton.textContent = 'Zoom';
zoomToolButton.addEventListener('click', () => selectNavigate());
toolPicker.appendChild(zoomToolButton);

function showToolChoice() {
  for (const t of toolButtons) {
    t.button.setAttribute('aria-checked', String(!navigateMode && t.id === pen.tool));
  }
  zoomToolButton.setAttribute('aria-checked', String(navigateMode));
  updateZoomBadge();
}

function selectTool(id) {
  const tool = toolById(id);
  pen.tool = tool.id;
  pen.size = tool.size;
  navigateMode = false;
  showToolChoice();
  scheduleSave();
}

// Turns drawing off. The pen settings are kept for when you go back to drawing.
function selectNavigate() {
  navigateMode = true;
  showToolChoice();
}

selectTool(pen.tool);

// The - and + buttons zoom about the middle of what you can see (above the toolbar).
function zoomStep(direction) {
  const w = canvas.clientWidth;
  const bottom = dock.classList.contains('hidden') ? canvas.clientHeight : dock.getBoundingClientRect().top;
  view = stepZoom(view, { x: w / 2, y: bottom / 2 }, direction);
  renderView();
}
zoomOutButton.addEventListener('click', () => zoomStep(-1));
zoomInButton.addEventListener('click', () => zoomStep(1));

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
  scheduleSave();
}

undoButton.addEventListener('click', () => {
  if (current) return; // don't change the sketch under a finger that is drawing
  if (undoStroke(strokes)) {
    renderLayer();
    redraw();
    updateToolbar();
    scheduleSave();
  }
});

canvas.addEventListener('pointerup', finish);
canvas.addEventListener('pointercancel', finish);

// iOS Safari ignores user-scalable=no; block pinch-zoom and double-tap zoom.
for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
  document.addEventListener(type, (e) => e.preventDefault());
}
document.addEventListener('dblclick', (e) => e.preventDefault());

// Pick up where the last session left off. Everything below the UI setup is
// ready by now, and resize() right after paints the restored strokes.
function restore() {
  const saved = loadState(storage);
  if (!saved) {
    stashUnreadable(storage); // never overwrite a save we could not read without keeping a copy
    return;
  }
  strokes.push(...saved.strokes);
  selectTool(saved.pen.tool);
  selectColor(saved.pen.color);
  guidesMode = saved.guides.mode;
  guidesLocked = saved.guides.locked;
  guideLayout.y = saved.guides.layout.y;
  Object.assign(guideLayout.x, saved.guides.layout.x);
  updateGuidesButton();
  updateToolbar();
}
restore();
autosaveReady = true;

window.addEventListener('resize', resize);
resize();

// Let the app open offline and be added to the home screen. Needs HTTPS or
// localhost; failing to register must never stop drawing from working.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  });
}
