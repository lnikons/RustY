// Songs for listening without a connection. YouTube Music's own page downloads, stores and plays them, as it does for Premium
// members in a browser; here is what RustY knows about each of them: its details, its cover and how far it has come.
import * as Art from './art.js';
import { checkNet, engine, invoke, net, send } from './bridge.js';
import * as Store from './store.js';

/** `change`: some progress; `list`: a song came, was finished or left; `failed`: { song }. */
export const downloads = new EventTarget();
/**
 * id → { id, song, at, state, part, size }. `state`: 'asked' → 'queued' → 'loading' → 'done'; 'paused' when the connection broke:
 * it goes on by itself; 'failed'; 'expired' when the site no longer lets it play.
 */
const items = new Map();
/** Taken away here; the page may still list them for a moment. */
const removing = new Map();
const PATIENCE = 60e3;
let stirred = Date.now(); // when the page last told something new

const slim = ({ kind, id, title, artists, album, image, time, duration }) => ({ kind, id, title, artists, album, image, time, duration });
const save = (d) => Store.put('dl ' + d.id, { id: d.id, song: d.song, at: d.at, size: d.size, state: d.state });
const tell = (name, detail) => downloads.dispatchEvent(new CustomEvent(name, { detail }));

async function recall() { for (const d of await Store.list('dl ')) if (!items.has(d.id)) items.set(d.id, { part: d.state === 'done' ? 1 : 0, asked: Date.now(), ...d }); }
await recall();

// ---------- who may download ----------
let plan = {};
try { plan = JSON.parse(localStorage.plan ?? '{}') ?? {}; } catch { /* unknown */ }
engine.addEventListener('ready', async ({ detail: d }) => {
  // Only the live page of a signed-in user can say that there is no Premium. No connection says nothing about it.
  if (d.loggedIn && !d.kept && typeof d.premium === 'boolean') {
    plan = { user: d.user, premium: d.premium };
    localStorage.plan = JSON.stringify(plan);
  }
  if (d.loggedIn) await recall(); else items.clear();
  tell('list');
});
/** Why downloading is not possible: 'login', 'premium', or '' when it is. */
export const blocked = () => (engine.loggedIn === false ? 'login' : plan.premium === false && (!engine.user || plan.user === engine.user) ? 'premium' : '');

// ---------- what is there ----------
export const stateOf = (id) => items.get(id);
/** Can it play without a connection? */
export const isHere = (id) => items.get(id)?.state === 'done';
const newest = (a, b) => b.at - a.at;
export const ready = () => [...items.values()].filter((d) => d.state === 'done').sort(newest);
export const unfinished = () => [...items.values()].filter((d) => d.state !== 'done').sort(newest);
export const size = () => ready().reduce((n, d) => n + d.size, 0);
export const active = (d) => ['asked', 'queued', 'loading', 'paused'].includes(d?.state);
/** How many of these songs are here and how many are on their way. */
export const among = (songs) => songs.reduce((n, s) => { const d = items.get(s.id); return { done: n.done + (d?.state === 'done'), busy: n.busy + active(d) }; }, { done: 0, busy: 0 });
export function find(text) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  return ready().map((d) => d.song).filter((s) => { const all = [s.title, s.album?.name, ...s.artists.map((a) => a.name)].join(' ').toLowerCase(); return words.every((w) => all.includes(w)); });
}

// ---------- download, cancel, remove ----------
export function download(songs) {
  const fresh = [...new Map(songs.filter((s) => s.kind === 'song' && !s.unavailable).map((s) => [s.id, s])).values()].filter((s) => !items.has(s.id) || ['failed', 'expired'].includes(items.get(s.id).state));
  const now = Date.now();
  fresh.forEach((s, i) => {
    removing.delete(s.id);
    // An album stays in its order: the newest come first.
    const d = { id: s.id, song: slim(s), at: now + (fresh.length - i) / 1000, state: 'asked', part: 0, size: 0, asked: now };
    items.set(s.id, d);
    save(d);
    Art.keep(s.image);
  });
  if (!fresh.length) return 0;
  send({ op: 'download', ids: fresh.map((s) => s.id) });
  tell('list');
  return fresh.length;
}
function forget(ids) {
  for (const id of ids) { items.delete(id); Store.del('dl ' + id); }
  Art.leave([...items.values()].map((d) => d.song.image));
}
/** Also stops a download half-way: nothing of it stays. */
export function remove(ids) {
  for (const id of ids) removing.set(id, Date.now());
  forget(ids);
  send({ op: 'undownload', ids });
  tell('list');
}
/** Before signing out: the songs go with the account. */
export async function removeAll() {
  const ids = [...items.keys()];
  if (!ids.length) return;
  remove(ids);
  for (const end = Date.now() + 8000; removing.size && Date.now() < end;) await new Promise((r) => setTimeout(r, 100));
}

// ---------- what the page says ----------
engine.addEventListener('downloads', ({ detail }) => {
  let moved = false;
  stirred = Date.now();
  const gone = detail.all ? [...items.keys()].filter((id) => !detail.list.some((d) => d.id === id)) : detail.gone;
  // A song just asked for may not be in the page's list yet.
  const lost = gone.filter((id) => items.has(id) && !(items.get(id).state === 'asked' && Date.now() - items.get(id).asked < PATIENCE));
  for (const id of [...gone, ...(detail.all ? removing.keys() : [])]) if (!detail.list.some((d) => d.id === id)) removing.delete(id);
  if (lost.length) { forget(lost); moved = true; }
  for (const d of detail.list) {
    if (Date.now() - (removing.get(d.id) ?? 0) < 15e3) continue;
    removing.delete(d.id);
    let x = items.get(d.id);
    if (x && d.state === 'failed' && x.state !== 'failed') { stumbled(x); continue; }
    if (!x) {
      // Our own notes are lost: take what the page knows.
      const seconds = Number(d.seconds) || 0;
      const song = { kind: 'song', id: String(d.id), title: String(d.title), artists: [{ name: String(d.by) }], album: null, image: String(d.image), time: seconds ? `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}` : '', duration: seconds };
      items.set(d.id, (x = { id: d.id, song, at: Date.now(), part: 0, size: 0 }));
      Art.keep(song.image);
    }
    const was = x.state;
    Object.assign(x, { state: d.state, part: d.state === 'done' ? 1 : Math.min(1, Number(d.part) || 0), size: Number(d.size) || x.size });
    if (was === x.state) continue;
    moved = true;
    save(x);
  }
  tell(moved ? 'list' : 'change');
});
engine.addEventListener('download-failed', ({ detail }) => stumbled(items.get(detail.id)));
/** The page gave up on a song. A broken connection is waited out, anything else gets one more try. */
async function stumbled(d) {
  if (!active(d) || d.state === 'paused') return;
  Object.assign(d, { state: 'paused', part: 0 });
  tell('list');
  if (!net.online || !(await checkNet())) return save(d);
  if (d.tries) {
    if (d.state !== 'paused') return;
    d.state = 'failed';
    save(d);
    tell('failed', { song: d.song });
    return tell('list');
  }
  d.tries = 1;
  setTimeout(goOn, 3000);
}
function goOn() {
  const waiting = net.online ? [...items.values()].filter((d) => d.state === 'paused') : [];
  if (!waiting.length) return;
  for (const d of waiting) Object.assign(d, { state: 'asked', asked: Date.now() });
  send({ op: 'download', ids: waiting.map((d) => d.id) });
  tell('list');
}
net.addEventListener('change', goOn);
/** The page may drop a song without a word, or keep a whole queue waiting for nothing. */
export function nudge(now = Date.now()) {
  if (!net.online || !engine.player) return;
  const still = now - stirred > PATIENCE && ![...items.values()].some((d) => d.state === 'loading');
  if (still) stirred = now;
  for (const d of items.values()) if ((d.state === 'asked' && now - d.asked > PATIENCE) || (d.state === 'queued' && still)) stumbled(d);
}
setInterval(nudge, 5000);

/** Signs out, taking the downloaded songs along. */
export async function signOut() {
  await removeAll();
  await invoke('engine_logout');
}
