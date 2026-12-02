import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS, DEFAULT_TOOL_ID, toolById } from '../src/tools.js';

test('tools have unique ids and names, and a positive built-in size', () => {
  assert.equal(new Set(TOOLS.map((t) => t.id)).size, TOOLS.length);
  assert.equal(new Set(TOOLS.map((t) => t.name)).size, TOOLS.length);
  for (const t of TOOLS) {
    assert.ok(t.id && t.name, 'tool needs an id and a name');
    assert.ok(t.size > 0, `${t.id} needs a positive size`);
  }
});

test('the default tool is the pen and exists', () => {
  assert.equal(DEFAULT_TOOL_ID, 'pen');
  assert.ok(TOOLS.some((t) => t.id === DEFAULT_TOOL_ID));
});

test('the sharpie is much bolder than the pen', () => {
  assert.ok(toolById('sharpie').size >= toolById('pen').size * 2);
});

test('toolById finds a tool, and falls back to the default for unknown ids', () => {
  assert.equal(toolById('sharpie').id, 'sharpie');
  assert.equal(toolById('laser').id, DEFAULT_TOOL_ID);
  assert.equal(toolById(undefined).id, DEFAULT_TOOL_ID);
});

test('the pencil is the thinnest tool', () => {
  assert.ok(TOOLS.some((t) => t.id === 'pencil'));
  assert.equal(Math.min(...TOOLS.map((t) => t.size)), toolById('pencil').size);
});

test('the picker order is pencil, brush, pen, sharpie', () => {
  assert.deepEqual(TOOLS.map((t) => t.id), ['pencil', 'brush', 'pen', 'sharpie']);
});

test('the brush is a wide shading tool, wider than the sharpie', () => {
  assert.ok(toolById('brush').size > toolById('sharpie').size);
});
