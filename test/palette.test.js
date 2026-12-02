import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COLORS, DEFAULT_COLOR } from '../src/palette.js';

test('palette offers six colors', () => {
  assert.equal(COLORS.length, 6);
});

test('every color has a name and a 6-digit hex value', () => {
  for (const c of COLORS) {
    assert.ok(c.name, 'color needs a name');
    assert.match(c.value, /^#[0-9a-f]{6}$/i, `${c.name} has a bad value`);
  }
});

test('color values and names are unique', () => {
  assert.equal(new Set(COLORS.map((c) => c.value.toLowerCase())).size, COLORS.length);
  assert.equal(new Set(COLORS.map((c) => c.name)).size, COLORS.length);
});

test('the default color is black and is in the palette', () => {
  assert.equal(DEFAULT_COLOR, '#000000');
  assert.ok(COLORS.some((c) => c.value === DEFAULT_COLOR));
});
