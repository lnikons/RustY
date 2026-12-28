import assert from 'node:assert/strict';
import { test } from 'node:test';

// theme.js talks to the app on import: give it a stand-in.
globalThis.localStorage = {};
const every = setInterval;
globalThis.setInterval = (...a) => every(...a).unref();
globalThis.matchMedia = () => ({ matches: true, addEventListener() {} });
globalThis.window = { __TAURI__: { core: { invoke: async () => null }, event: { listen: async () => () => {} }, window: { getCurrentWindow: () => ({}) } } };
const T = await import('../ui/js/theme.js');

const image = (...parts) => Uint8ClampedArray.from(parts.flatMap(([n, rgb]) => Array.from({ length: n }, () => [...rgb, 255]).flat()));

test('colors survive the round trip', () => {
  for (const c of [[255, 180, 84], [18, 48, 44], [0, 120, 212]]) T.toRgb(T.toLch(c)).forEach((v, i) => assert.ok(Math.abs(v - c[i]) <= 1));
});
test('cover: main color is the common one, accent the lively one', () => {
  const { main, live } = T.readColors(image([800, [20, 60, 70]], [200, [255, 170, 40]]));
  assert.ok(main.h > 180 && main.h < 240, `main ${main.h}`);
  assert.ok(live.h > 50 && live.h < 90, `accent ${live.h}`);
});
test('a black and white cover stays gray', () => assert.equal(T.readColors(image([500, [20, 20, 20]], [500, [220, 220, 220]])).main.c, 0));
test('accent text is readable on any background', () => {
  for (const acc of [[0, 0, 160], [255, 255, 0], [224, 33, 138], [0, 0, 0]]) {
    for (const [bg, dark] of [[[18, 42, 39], true], [[243, 248, 245], false]]) {
      const words = T.accentVars(acc, bg, dark)['--acc-t'].match(/\d+/g).map(Number);
      assert.ok(T.contrast(words, bg) >= 4.4, `${acc} on ${bg}`);
    }
  }
});
