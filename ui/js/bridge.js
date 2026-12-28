// The only place that talks to Rust and, through it, to the hidden YouTube Music window.
import { getLang } from './i18n.js';

const tauri = window.__TAURI__;
export const invoke = (cmd, args) => tauri.core.invoke(cmd, args);
export const listen = (name, fn) => tauri.event.listen(name, (e) => fn(e.payload));
export const win = tauri.window.getCurrentWindow();

export const engine = Object.assign(new EventTarget(), { loggedIn: null, player: false, /** which account, for telling one from another */ user: '', /** its page was opened from the kept copy, without a connection */ kept: false });
/** Is there a connection? `change` tells when that has changed. */
export const net = Object.assign(new EventTarget(), { online: navigator.onLine !== false });
export function setOnline(on) {
  if (net.online === on) return;
  net.online = on;
  net.dispatchEvent(new Event('change'));
}
const emit = (name, detail) => engine.dispatchEvent(new CustomEvent(name, { detail }));
export const send = (msg) => invoke('engine_send', { msg });

let nextId = 1;
const waiting = new Map();
let markReady;
let opened = false;
const isReady = new Promise((r) => (markReady = r));

await listen('engine', ({ kind, payload }) => {
  if (kind === 'reply') {
    const w = waiting.get(payload.id);
    if (!w) return;
    waiting.delete(payload.id);
    clearTimeout(w.timer);
    if (payload.cut) checkNet();
    if (payload.error) w.reject(Object.assign(new Error(payload.error), { status: payload.status, offline: !!payload.cut }));
    else w.resolve(payload.data);
    return;
  }
  if (kind === 'ready') {
    engine.loggedIn = payload.loggedIn;
    engine.player = payload.player;
    engine.user = payload.user ?? '';
    engine.kept = !!payload.kept;
    opened = true;
    markReady();
    setOnline(!payload.kept);
    if (payload.kept) send({ op: 'probe' });
  }
  if (kind === 'probe') setOnline(!!payload);
  if (kind === 'unreachable') setOnline(false);
  if (kind === 'player') engine.player = true;
  emit(kind, payload);
});
// The page may have been ready before we started listening. On a cold start its window may not exist yet: then it reports by itself.
export const hello = () => send({ op: 'hello' }).catch(() => {});
hello();

window.addEventListener?.('offline', () => setOnline(false));
window.addEventListener?.('online', () => send({ op: 'probe' }));
setInterval(() => { if (!net.online && opened) send({ op: 'probe' }); }, 5000);
/** Asks the site whether it can be reached. */
export async function checkNet() {
  const answer = new Promise((r) => engine.addEventListener('probe', (e) => r(!!e.detail), { once: true }));
  send({ op: 'probe' });
  return Promise.race([answer, new Promise((r) => setTimeout(r, 4000, net.online))]);
}

const noNet = () => Object.assign(new Error('no connection'), { offline: true });
const timeout = (ms) => new Promise((_, no) => setTimeout(() => no(noNet()), ms));
const lost = () => new Promise((_, no) => { if (net.online) net.addEventListener('change', () => net.online || no(noNet()), { once: true }); else no(noNet()); });

/** One request to YouTube Music, made by its own page with the user's session. */
export async function api(ep, body = {}) {
  if (!opened) await Promise.race([isReady, timeout(25000), lost()]);
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      waiting.delete(id);
      reject(Object.assign(new Error('timeout'), { offline: true }));
    }, 25000);
    waiting.set(id, { resolve, reject, timer });
    send({ op: 'api', id, ep, body, hl: getLang() });
  });
}
