import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(join(root, f), 'utf8');

test('every file the service worker precaches exists', () => {
  const sw = read('sw.js');
  const list = sw.match(/const PRECACHE = \[([\s\S]*?)\];/);
  assert.ok(list, 'sw.js must define const PRECACHE = [...]');
  const paths = [...list[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.ok(paths.length > 0);
  for (const p of paths) {
    const file = p === './' ? 'index.html' : p.replace(/^\.\//, '');
    assert.ok(existsSync(join(root, file)), `missing precached file: ${p}`);
  }
});

test('manifest is installable as a standalone app', () => {
  const m = JSON.parse(read('manifest.webmanifest'));
  assert.equal(m.display, 'standalone');
  assert.equal(m.start_url, './');
  assert.equal(m.scope, './');
  assert.ok(m.name && m.short_name);
  const sizes = m.icons.map((i) => i.sizes);
  assert.ok(sizes.includes('192x192') && sizes.includes('512x512'));
  for (const icon of m.icons) {
    assert.ok(existsSync(join(root, icon.src)), `missing icon: ${icon.src}`);
  }
});

test('index.html links the manifest, iOS icon and home-screen meta tags', () => {
  const html = read('index.html');
  assert.match(html, /rel="manifest" href="manifest\.webmanifest"/);
  assert.match(html, /rel="apple-touch-icon" href="icons\/apple-touch-icon\.png"/);
  assert.match(html, /name="apple-mobile-web-app-capable" content="yes"/);
  assert.match(html, /name="apple-mobile-web-app-title"/);
  assert.ok(existsSync(join(root, 'icons/apple-touch-icon.png')));
});

test('every script in src/ is in the service worker precache (so it works offline)', () => {
  const sw = read('sw.js');
  const list = sw.match(/const PRECACHE = \[([\s\S]*?)\];/)[1];
  const cached = new Set([...list.matchAll(/'([^']+)'/g)].map((m) => m[1]));
  for (const f of readdirSync(join(root, 'src')).filter((f) => f.endsWith('.js'))) {
    assert.ok(cached.has(`src/${f}`), `src/${f} is missing from PRECACHE in sw.js`);
  }
});
