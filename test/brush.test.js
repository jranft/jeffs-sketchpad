import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BRUSH_OPACITY, brushPasses } from '../src/brush.js';

test('the brush is about 90% transparent: each stroke is laid down at 10% opacity', () => {
  assert.equal(BRUSH_OPACITY, 0.1);
});

test('the widest pass is the full brush width and the passes narrow down to the core', () => {
  const passes = brushPasses(28);
  assert.equal(passes[0].width, 28);
  for (let i = 1; i < passes.length; i++) {
    assert.ok(passes[i].width < passes[i - 1].width, `pass ${i} should be narrower than pass ${i - 1}`);
  }
  assert.ok(passes[passes.length - 1].width > 0);
});

test('the widths scale with the brush size', () => {
  const a = brushPasses(10);
  const b = brushPasses(20);
  a.forEach((p, i) => assert.ok(Math.abs(b[i].width - p.width * 2) < 1e-9));
});

test('the core of a stroke is nearly solid before the 10% is applied', () => {
  const passes = brushPasses(28);
  const clear = passes.reduce((c, p) => c * (1 - p.alpha), 1);
  assert.ok(1 - clear > 0.85, `core alpha ${(1 - clear).toFixed(2)}`);
});

test('the outer edge is much fainter than the core, so the edge is soft', () => {
  const passes = brushPasses(28);
  const core = 1 - passes.reduce((c, p) => c * (1 - p.alpha), 1);
  assert.ok(passes[0].alpha < core * 0.6, `edge ${passes[0].alpha} vs core ${core.toFixed(2)}`);
  for (const p of passes) assert.ok(p.alpha > 0 && p.alpha < 1);
});

test('there are enough passes for a smooth edge even when zoomed in close', () => {
  assert.ok(brushPasses(28).length >= 10, 'few passes show up as visible bands when magnified');
});

test('neighbouring passes differ by only a thin ring, so no band is wide', () => {
  const passes = brushPasses(28);
  for (let i = 1; i < passes.length; i++) {
    assert.ok(passes[i - 1].width - passes[i].width <= 28 * 0.1, `gap between pass ${i - 1} and ${i}`);
  }
});
