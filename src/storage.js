// Autosave: turning the sketch into text and back. Pure functions plus two thin
// wrappers around a storage object (the browser's localStorage), so they can be
// unit-tested with a fake. Nothing here ever leaves the device.
//
// Everything that is read back is checked and cleaned, because the saved text
// could be damaged, from an older version, or edited: a bad save must start a
// blank page, never crash the app or draw something broken.

import { toolById } from './tools.js';
import { roundCoord } from './strokes.js';
import { COLORS, DEFAULT_COLOR } from './palette.js';
import { DEFAULT_GUIDE_LAYOUT } from './guides.js';

export const STORAGE_KEY = 'sketchpad:v1';
const VERSION = 1;
const GUIDE_MODES = ['off', 'one', 'two'];

const isNum = (n) => typeof n === 'number' && Number.isFinite(n);
const isObject = (o) => o !== null && typeof o === 'object' && !Array.isArray(o);

function cleanStroke(raw) {
  if (!isObject(raw)) return null;
  const tool = toolById(raw.tool).id;
  const color = typeof raw.color === 'string' && /^#[0-9a-f]{6}$/i.test(raw.color) ? raw.color : DEFAULT_COLOR;
  const size = isNum(raw.size) && raw.size > 0 && raw.size <= 500 ? raw.size : toolById(tool).size;
  const zoom = isNum(raw.zoom) && raw.zoom > 0 && raw.zoom <= 100 ? raw.zoom : 1;
  const points = Array.isArray(raw.points)
    ? raw.points
        .filter((p) => isObject(p) && isNum(p.x) && isNum(p.y) && Math.abs(p.x) < 1e6 && Math.abs(p.y) < 1e6)
        .map((p) => ({ x: roundCoord(p.x, zoom), y: roundCoord(p.y, zoom) }))
    : [];
  return points.length > 0 ? { tool, color, size, zoom, points } : null;
}

function cleanPen(raw) {
  const pen = isObject(raw) ? raw : {};
  return {
    tool: toolById(pen.tool).id,
    color: COLORS.some((c) => c.value === pen.color) ? pen.color : DEFAULT_COLOR,
  };
}

function cleanGuides(raw) {
  const g = isObject(raw) ? raw : {};
  const mode = GUIDE_MODES.includes(g.mode) ? g.mode : 'off';
  const l = isObject(g.layout) ? g.layout : {};
  const x = isObject(l.x) ? l.x : {};
  const values = [l.y, x.one, x.a, x.b];
  const valid = values.every((v) => isNum(v) && v > -2 && v < 3);
  const layout = valid ? { y: l.y, x: { one: x.one, a: x.a, b: x.b } } : structuredClone(DEFAULT_GUIDE_LAYOUT);
  return { mode, layout, locked: g.locked === true };
}

// The state is { strokes, pen: { tool, color }, guides: { mode, layout, locked } }.
export function serializeState(state) {
  return JSON.stringify({
    version: VERSION,
    strokes: state.strokes.map((s) => ({
      tool: s.tool,
      color: s.color,
      size: s.size,
      zoom: s.zoom,
      points: s.points.map((p) => ({ x: roundCoord(p.x, s.zoom || 1), y: roundCoord(p.y, s.zoom || 1) })),
    })),
    pen: state.pen,
    guides: state.guides,
  });
}

// Saved text -> a clean state, or null if it cannot be used at all.
export function parseState(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(raw) || raw.version !== VERSION) return null;
  return {
    strokes: (Array.isArray(raw.strokes) ? raw.strokes : []).map(cleanStroke).filter(Boolean),
    pen: cleanPen(raw.pen),
    guides: cleanGuides(raw.guides),
  };
}

// Returns true if it saved. A full, blocked or missing storage is not an error:
// the app just carries on without autosave.
export function saveState(storage, state) {
  if (!storage) return false;
  try {
    storage.setItem(STORAGE_KEY, serializeState(state));
    return true;
  } catch {
    return false;
  }
}

export function loadState(storage) {
  if (!storage) return null;
  try {
    return parseState(storage.getItem(STORAGE_KEY));
  } catch {
    return null;
  }
}

// If a save exists but cannot be read (damaged, or from a newer version of the
// app), keep a copy under another key before anything can overwrite it.
// Returns true if it kept one.
export function stashUnreadable(storage) {
  if (!storage) return false;
  try {
    const text = storage.getItem(STORAGE_KEY);
    if (text !== null && parseState(text) === null) {
      storage.setItem(`${STORAGE_KEY}:unreadable`, text);
      return true;
    }
  } catch {
    // nothing more we can do
  }
  return false;
}
