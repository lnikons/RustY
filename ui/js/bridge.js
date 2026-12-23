// The only place that talks to Rust and, through it, to the hidden YouTube Music window.
import { getLang } from './i18n.js';

const tauri = window.__TAURI__;
export const invoke = (cmd, args) => tauri.core.invoke(cmd, args);
export const listen = (name, fn) => tauri.event.listen(name, (e) => fn(e.payload));
export const win = tauri.window.getCurrentWindow();

export const engine = Object.assign(new EventTarget(), { loggedIn: null, player: false });
const emit = (name, detail) => engine.dispatchEvent(new CustomEvent(name, { detail }));
export const send = (msg) => invoke('engine_send', { msg });

let nextId = 1;
const waiting = new Map();
let markReady;
let isReady = new Promise((r) => (markReady = r));

await listen('engine', ({ kind, payload }) => {
  if (kind === 'reply') {
    const w = waiting.get(payload.id);
    if (!w) return;
    waiting.delete(payload.id);
    clearTimeout(w.timer);
    if (payload.error) w.reject(Object.assign(new Error(payload.error), { status: payload.status }));
    else w.resolve(payload.data);
    return;
  }
  if (kind === 'ready') {
    engine.loggedIn = payload.loggedIn;
    engine.player = payload.player;
    markReady();
  }
  if (kind === 'player') engine.player = true;
  emit(kind, payload);
});
// The page may have been ready before we started listening. On a cold start its window may not exist yet: then it reports by itself.
send({ op: 'hello' }).catch(() => {});

const timeout = (ms) => new Promise((_, no) => setTimeout(() => no(Object.assign(new Error('timeout'), { offline: true })), ms));

/** One request to YouTube Music, made by its own page with the user's session. */
export async function api(ep, body = {}) {
  await Promise.race([isReady, timeout(25000)]);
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
