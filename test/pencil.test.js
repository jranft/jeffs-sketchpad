import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GRAIN_SIZE, GRAIN_MIN, GRAIN_MAX, grainAlphas, hexToRgb } from '../src/pencil.js';

test('the grain tile has one alpha value per pixel', () => {
  assert.equal(grainAlphas().length, GRAIN_SIZE * GRAIN_SIZE);
});

test('the grain is the same every time (so redraws match exactly)', () => {
  assert.deepEqual(grainAlphas(), grainAlphas());
});

test('a different seed gives a different grain', () => {
  assert.notDeepEqual(grainAlphas(GRAIN_SIZE, 1), grainAlphas(GRAIN_SIZE, 2));
});

test('every grain value is translucent: never fully clear, never fully solid', () => {
  for (const a of grainAlphas()) assert.ok(a >= GRAIN_MIN && a <= GRAIN_MAX, `alpha ${a} out of range`);
  assert.ok(GRAIN_MIN > 0 && GRAIN_MAX < 255);
});

test('the grain is actually speckled, with a mid-light average', () => {
  const a = grainAlphas();
  assert.ok(new Set(a).size > 100, 'expected many different alpha values');
  const mean = a.reduce((s, v) => s + v, 0) / a.length;
  assert.ok(mean > 120 && mean < 170, `mean alpha ${mean}`);
});

test('hexToRgb reads 6-digit hex colors', () => {
  assert.deepEqual(hexToRgb('#e53935'), { r: 229, g: 57, b: 53 });
  assert.deepEqual(hexToRgb('#000000'), { r: 0, g: 0, b: 0 });
});
