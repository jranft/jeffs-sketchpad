import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STORAGE_KEY, serializeState, parseState, saveState, loadState, stashUnreadable } from '../src/storage.js';
import { DEFAULT_GUIDE_LAYOUT } from '../src/guides.js';

const stroke = (over = {}) => ({
  tool: 'pen',
  color: '#e53935',
  size: 4,
  zoom: 1,
  points: [{ x: 10, y: 20 }, { x: 30.5, y: 40.3 }],
  ...over,
});
const state = (over = {}) => ({
  strokes: [stroke()],
  pen: { tool: 'pencil', color: '#1e88e5' },
  guides: { mode: 'two', layout: { y: 0.3, x: { one: 0.5, a: 0.2, b: 0.9 } }, locked: true },
  ...over,
});

// A fake localStorage.
const fakeStorage = (initial = {}) => {
  const data = { ...initial };
  return { data, getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = v; } };
};

test('a saved sketch comes back exactly as it was drawn', () => {
  const s = state();
  assert.deepEqual(parseState(serializeState(s)), s);
});

test('coordinates are rounded to a tenth of a pixel to keep the save small', () => {
  const s = state({ strokes: [stroke({ points: [{ x: 10.123456, y: 20.987654 }] })] });
  assert.deepEqual(parseState(serializeState(s)).strokes[0].points, [{ x: 10.1, y: 21 }]);
});

test('a big sketch fits comfortably in browser storage (5MB limit)', () => {
  const points = Array.from({ length: 200 }, (_, i) => ({ x: i * 1.234, y: i * 0.789 }));
  const s = state({ strokes: Array.from({ length: 500 }, () => stroke({ points })) });
  assert.ok(serializeState(s).length < 4_000_000, `size ${serializeState(s).length}`);
});

test('garbage, empty or non-object saves are ignored', () => {
  for (const text of [null, '', 'not json', '42', 'null', '[]', '"hi"']) assert.equal(parseState(text), null, String(text));
});

test('a save from an unknown version is ignored', () => {
  assert.equal(parseState(JSON.stringify({ version: 99, strokes: [] })), null);
});

test('unknown tools become the pen and bad colors become black', () => {
  const text = serializeState(state({ strokes: [stroke({ tool: 'laser', color: 'red' })] }));
  const out = parseState(text).strokes[0];
  assert.equal(out.tool, 'pen');
  assert.equal(out.color, '#000000');
});

test('bad sizes and zooms fall back to sensible values', () => {
  const text = serializeState(state({ strokes: [stroke({ size: -3, zoom: 0 })] }));
  const out = parseState(text).strokes[0];
  assert.ok(out.size > 0);
  assert.equal(out.zoom, 1);
});

test('points that are not numbers are dropped, and strokes left with none are dropped', () => {
  const raw = JSON.parse(serializeState(state()));
  raw.strokes = [
    { ...raw.strokes[0], points: [{ x: 1, y: 2 }, { x: 'a', y: 3 }, { x: null, y: 1 }, { x: 4, y: 5 }] },
    { ...raw.strokes[0], points: [{ x: 'bad', y: 'bad' }] },
    { ...raw.strokes[0], points: 'nope' },
  ];
  const out = parseState(JSON.stringify(raw));
  assert.equal(out.strokes.length, 1);
  assert.deepEqual(out.strokes[0].points, [{ x: 1, y: 2 }, { x: 4, y: 5 }]);
});

test('an unknown pen tool or a color outside the palette falls back to the defaults', () => {
  const raw = JSON.parse(serializeState(state()));
  raw.pen = { tool: 'laser', color: '#123456' };
  const out = parseState(JSON.stringify(raw));
  assert.equal(out.pen.tool, 'pen');
  assert.equal(out.pen.color, '#000000');
});

test('missing or invalid guide settings fall back to the defaults', () => {
  const raw = JSON.parse(serializeState(state()));
  raw.guides = { mode: 'three', layout: { y: 'x', x: { one: null } } };
  const out = parseState(JSON.stringify(raw));
  assert.equal(out.guides.mode, 'off');
  assert.deepEqual(out.guides.layout, DEFAULT_GUIDE_LAYOUT);
  delete raw.guides;
  assert.deepEqual(parseState(JSON.stringify(raw)).guides, { mode: 'off', layout: DEFAULT_GUIDE_LAYOUT, locked: false });
});

test('the lock is only on when saved as exactly true', () => {
  const raw = JSON.parse(serializeState(state()));
  assert.equal(parseState(JSON.stringify(raw)).guides.locked, true);
  raw.guides.locked = 'yes';
  assert.equal(parseState(JSON.stringify(raw)).guides.locked, false);
  delete raw.guides.locked;
  assert.equal(parseState(JSON.stringify(raw)).guides.locked, false);
});

test('saveState writes under the app key and loadState reads it back', () => {
  const storage = fakeStorage();
  assert.equal(saveState(storage, state()), true);
  assert.ok(STORAGE_KEY in storage.data);
  assert.deepEqual(loadState(storage), state());
});

test('loadState of an empty storage is null', () => {
  assert.equal(loadState(fakeStorage()), null);
});

test('a full or blocked storage never throws: saving just reports false', () => {
  const full = { getItem: () => null, setItem: () => { throw new DOMException('full', 'QuotaExceededError'); } };
  assert.equal(saveState(full, state()), false);
  assert.equal(saveState(null, state()), false);
});

test('a storage that throws on read, or no storage at all, loads as null', () => {
  const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => {} };
  assert.equal(loadState(broken), null);
  assert.equal(loadState(null), null);
});

test('an unreadable save is copied aside before it can be overwritten', () => {
  const storage = fakeStorage({ [STORAGE_KEY]: JSON.stringify({ version: 99, strokes: ['from the future'] }) });
  assert.equal(stashUnreadable(storage), true);
  assert.equal(storage.data[`${STORAGE_KEY}:unreadable`], storage.data[STORAGE_KEY]);
});

test('a readable save, or no save, is left alone', () => {
  const good = fakeStorage();
  saveState(good, state());
  assert.equal(stashUnreadable(good), false);
  assert.ok(!(`${STORAGE_KEY}:unreadable` in good.data));
  assert.equal(stashUnreadable(fakeStorage()), false);
  assert.equal(stashUnreadable(null), false);
});

test('stashing never throws, even when the storage is full', () => {
  const full = { getItem: () => 'garbage', setItem: () => { throw new Error('full'); } };
  assert.equal(stashUnreadable(full), false);
});

test('saved coordinates keep the extra precision of strokes drawn while zoomed in', () => {
  const s = state({ strokes: [stroke({ zoom: 10, size: 0.4, points: [{ x: 10.12, y: 20.99 }] })] });
  assert.deepEqual(parseState(serializeState(s)).strokes[0].points, [{ x: 10.12, y: 20.99 }]);
});
