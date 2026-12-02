// Pencil grain: pure helpers, no DOM, so they can be unit-tested.
//
// The pencil strokes with a tile of random transparency instead of a flat
// color. That makes the line speckled and translucent, and it builds up darker
// where strokes overlap, like graphite. The tile comes from a fixed seed, so
// every redraw (undo, rotate, reload) gives exactly the same grain.

export const GRAIN_SIZE = 96; // tile is GRAIN_SIZE x GRAIN_SIZE pixels
export const GRAIN_MIN = 50; // most transparent speck (0-255)
export const GRAIN_MAX = 240; // most solid speck; never fully opaque

// A small, fast, seedable random number generator (mulberry32): 0 <= n < 1.
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// One alpha value (GRAIN_MIN..GRAIN_MAX) per pixel of the tile.
export function grainAlphas(size = GRAIN_SIZE, seed = 0x5eed) {
  const rand = mulberry32(seed);
  const alphas = new Uint8ClampedArray(size * size);
  for (let i = 0; i < alphas.length; i++) {
    alphas[i] = GRAIN_MIN + Math.floor(rand() * (GRAIN_MAX - GRAIN_MIN + 1));
  }
  return alphas;
}

// '#e53935' -> { r: 229, g: 57, b: 53 }
export function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}
