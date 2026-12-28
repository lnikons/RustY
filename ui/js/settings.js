// Settings live in this computer's local storage; nothing is sent anywhere.
const DEFAULTS = {
  lang: '', mode: 'dark', tint: true, accent: 'song', accentColor: '#ffb454', theme: '', scheme: '',
  autoplay: true, toTray: true, notify: false, updCheck: true, updAuto: true, volume: 70, welcomed: false,
  fair: 'small', saveTo: 'LM', saveToTitle: '',
};
let data = { ...DEFAULTS };
try { data = { ...DEFAULTS, ...JSON.parse(localStorage.settings ?? '{}') }; } catch { /* damaged: use defaults */ }

const subs = new Set();
export const get = (k) => data[k];
export function set(k, v) {
  if (data[k] === v) return;
  data[k] = v;
  localStorage.settings = JSON.stringify(data);
  subs.forEach((f) => f(k, v));
}
export const onSetting = (f) => subs.add(f);
