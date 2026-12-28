// Colors: from the cover, from Windows, chosen by hand or from a custom theme.
import { picture } from './art.js';
import { invoke, listen } from './bridge.js';
import * as S from './settings.js';

const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const gam = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
export function toLch([r, g, b]) {
  [r, g, b] = [r, g, b].map((v) => lin(v / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, c: Math.hypot(A, B), h: (Math.atan2(B, A) * 180 / Math.PI + 360) % 360 };
}
export function toRgb({ l, c, h }) {
  const a = c * Math.cos(h * Math.PI / 180), b = c * Math.sin(h * Math.PI / 180);
  const L = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3, M = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3, Z = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * Z, -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * Z, -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * Z]
    .map((v) => Math.round(255 * gam(Math.min(1, Math.max(0, v)))));
}
export const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const css = (o) => `rgb(${toRgb(o).join(' ')})`;
const luma = (rgb) => { const [r, g, b] = rgb.map((v) => lin(v / 255)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a, b) => { const [x, y] = [luma(a), luma(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

/** Main color of the cover and its liveliest one. `data` is RGBA. */
export function readColors(data) {
  const bins = Array.from({ length: 24 }, () => ({ n: 0, l: 0, a: 0, b: 0, live: 0 }));
  const all = { n: 0, l: 0 };
  for (let i = 0; i < data.length; i += 4) {
    const p = toLch([data[i], data[i + 1], data[i + 2]]);
    all.n++; all.l += p.l;
    if (p.c < 0.025 || p.l < 0.12 || p.l > 0.97) continue;
    const bin = bins[Math.floor(p.h / 15) % 24];
    bin.n++; bin.l += p.l;
    bin.a += p.c * Math.cos(p.h * Math.PI / 180); bin.b += p.c * Math.sin(p.h * Math.PI / 180);
    bin.live += p.c * (1 - Math.abs(p.l - 0.7));
  }
  const avg = (b) => ({ l: b.l / b.n, c: Math.hypot(b.a, b.b) / b.n, h: (Math.atan2(b.b, b.a) * 180 / Math.PI + 360) % 360 });
  const used = bins.filter((b) => b.n > all.n * 0.01);
  if (!used.length) { const grey = { l: all.l / all.n, c: 0, h: 0 }; return { main: grey, live: grey }; }
  const main = avg(used.reduce((a, b) => (b.n > a.n ? b : a)));
  if (used.reduce((n, b) => n + b.n, 0) < all.n * 0.2) main.c = Math.min(main.c, 0.03);
  const score = (b) => (b.live / b.n) * Math.sqrt(b.n / all.n);
  return { main, live: avg(used.reduce((a, b) => (score(b) > score(a) ? b : a))) };
}

const cache = new Map();
export function coverColors(url) {
  if (!url) return Promise.resolve(null);
  if (!cache.has(url)) {
    if (cache.size > 200) cache.delete(cache.keys().next().value);
    cache.set(url, (async () => {
      const bmp = await createImageBitmap(picture(url) ?? new Blob([await invoke('fetch_image', { url })]), { resizeWidth: 48, resizeHeight: 48 });
      const g = new OffscreenCanvas(48, 48).getContext('2d');
      g.drawImage(bmp, 0, 0);
      return readColors(g.getImageData(0, 0, 48, 48).data);
    })().catch(() => { cache.delete(url); return null; }));
  }
  return cache.get(url);
}

/** Header colors for an album, playlist or artist: always readable. */
export function headerStyle(col) {
  const m = col?.main ?? { l: 0.4, c: 0.03, h: 180 };
  const bright = m.l > 0.68;
  const bg = { l: bright ? Math.min(0.86, Math.max(0.78, m.l)) : Math.min(0.46, Math.max(0.32, m.l)), c: Math.min(m.c, 0.14), h: m.h };
  const fg = bright ? { l: 0.22, c: 0.03, h: m.h } : { l: 0.98, c: 0.005, h: m.h };
  const soft = { ...bg, l: bg.l + (bright ? 0.07 : 0.1), c: bg.c * 0.8 };
  return `--hb:${css(bg)};--hf:${css(fg)};--hs:${css(soft)}`;
}

let windowsAccent = '#0078d4';
let song = null;
let themes = [];
export const getThemes = () => themes;
export const activeTheme = () => themes.find((x) => x.name === S.get('theme')) ?? null;
const DEFAULT = { main: { l: 0.35, c: 0.045, h: 182 }, live: { l: 0.82, c: 0.14, h: 73 } };
const dark = matchMedia('(prefers-color-scheme: dark)');

/** The accent as an exact fill, plus the variant that is readable as text on the background. */
export function accentVars(rgb, bg, isDark) {
  const lch = toLch(rgb);
  const words = { ...lch };
  for (let i = 0; i < 40 && contrast(toRgb(words), bg) < 4.5; i++) words.l = Math.min(1, Math.max(0, words.l + (isDark ? 0.02 : -0.02)));
  const on = contrast(rgb, [255, 255, 255]) > contrast(rgb, [12, 12, 12]) ? '#ffffff' : '#0c0c0c';
  return { '--acc': `rgb(${rgb.join(' ')})`, '--acc-t': css(words), '--on': on };
}

export function palette() {
  const theme = activeTheme();
  const scheme = theme && (theme.schemes.find(([n]) => n === S.get('scheme')) ?? theme.schemes[0])[1];
  const col = song ?? DEFAULT;
  const v = {};
  let isDark, bg;
  if (scheme) {
    const main = scheme.main ?? '#121212';
    bg = hexRgb(main);
    isDark = luma(bg) < 0.3;
    const txt = scheme.text ?? (isDark ? '#ffffff' : '#111111');
    const side = scheme.sidebar ?? main;
    Object.assign(v, {
      '--panel': main, '--side': side, '--shell': `color-mix(in oklab, ${side} ${isDark ? 70 : 90}%, black)`, '--player': scheme.player ?? main,
      '--raise': scheme['main-elevated'] ?? scheme.card ?? `color-mix(in oklab, ${main} 90%, ${txt})`,
      '--hover': scheme['highlight-elevated'] ?? scheme.highlight ?? `color-mix(in oklab, ${main} 82%, ${txt})`,
      '--line': `color-mix(in oklab, ${main} 80%, ${txt})`, '--t': txt, '--t2': scheme.subtext ?? `color-mix(in oklab, ${main} 32%, ${txt})`,
      '--np': scheme.player ?? main, '--np-line': `color-mix(in oklab, ${main} 72%, ${txt})`,
    });
    for (const k in scheme) { v[`--spice-${k}`] = scheme[k]; v[`--spice-rgb-${k}`] = hexRgb(scheme[k]).join(','); }
  } else {
    isDark = S.get('mode') === 'system' ? dark.matches : S.get('mode') !== 'light';
    const m = S.get('tint') ? col.main : DEFAULT.main;
    const c = Math.min(m.c, 0.09), h = m.h;
    const at = (l, k) => css({ l, c: c * k, h });
    bg = toRgb({ l: isDark ? 0.265 : 0.975, c: c * (isDark ? 0.55 : 0.12), h });
    Object.assign(v, isDark
      ? { '--shell': at(0.205, 0.4), '--panel': at(0.265, 0.55), '--side': at(0.265, 0.55), '--player': at(0.265, 0.55), '--raise': at(0.325, 0.7), '--hover': at(0.38, 0.75), '--line': at(0.395, 0.65), '--t': at(0.965, 0.12), '--t2': at(0.79, 0.3), '--np': at(0.345, 1), '--np-line': at(0.52, 0.9) }
      : { '--shell': at(0.89, 0.4), '--panel': at(0.975, 0.12), '--side': at(0.975, 0.12), '--player': at(0.975, 0.12), '--raise': at(0.93, 0.25), '--hover': at(0.89, 0.35), '--line': at(0.85, 0.35), '--t': at(0.23, 0.5), '--t2': at(0.45, 0.5), '--np': at(0.9, 0.6), '--np-line': at(0.75, 0.6) });
  }
  let rgb;
  const mode = S.get('accent');
  if (mode === 'theme' && scheme) rgb = hexRgb(scheme.button ?? scheme['button-active'] ?? '#1db954');
  else if (mode === 'windows') rgb = hexRgb(windowsAccent);
  else if (mode === 'own') rgb = hexRgb(S.get('accentColor'));
  else {
    const a = col.live;
    rgb = toRgb(isDark ? { l: Math.min(0.86, Math.max(0.76, a.l)), c: Math.min(a.c, 0.17), h: a.h } : { l: Math.min(0.5, Math.max(0.4, a.l)), c: Math.min(a.c, 0.15), h: a.h });
  }
  Object.assign(v, accentVars(rgb, bg, isDark));
  return { vars: v, isDark };
}

let used = [];
export function applyTheme() {
  const { vars, isDark } = palette();
  const st = document.documentElement.style;
  used.filter((k) => !(k in vars)).forEach((k) => st.removeProperty(k));
  for (const k in vars) st.setProperty(k, vars[k]);
  used = Object.keys(vars);
  document.documentElement.dataset.mode = isDark ? 'dark' : 'light';
}

async function applyCss() {
  const theme = activeTheme();
  document.getElementById('user-css').textContent = theme?.hasCss ? await invoke('theme_css', { name: theme.name }).catch(() => '') : '';
}
export async function loadThemes() {
  themes = await invoke('themes_list').catch(() => []);
  await applyCss();
  applyTheme();
}
export async function chooseTheme(name, scheme = '') {
  S.set('theme', name);
  S.set('scheme', scheme);
  if (name && S.get('accent') !== 'own' && S.get('accent') !== 'windows') S.set('accent', 'theme');
  if (!name && S.get('accent') === 'theme') S.set('accent', 'song');
  await applyCss();
  applyTheme();
}
let lastCover;
export async function setCover(url) {
  lastCover = url;
  const c = await coverColors(url);
  if (lastCover !== url) return;
  song = c;
  applyTheme();
}
export async function initTheme() {
  windowsAccent = (await invoke('windows_accent').catch(() => null)) ?? windowsAccent;
  listen('accent', (c) => { windowsAccent = c; applyTheme(); });
  dark.addEventListener('change', applyTheme);
  S.onSetting((k) => ['mode', 'tint', 'accent', 'accentColor'].includes(k) && applyTheme());
  await loadThemes();
}
