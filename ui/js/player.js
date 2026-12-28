// The queue and playback state. Sound itself comes from the YouTube Music page.
import { checkNet, engine, listen, net, send } from './bridge.js';
import * as A from './api.js';
import { isHere } from './downloads.js';
import * as H from './history.js';
import { CAPS, draw, weight } from './order.js';
import * as S from './settings.js';
import { noteSongs } from './library.js';

export const player = Object.assign(new EventTarget(), {
  queue: [], index: -1, playing: false, loading: false, ad: false, time: 0, duration: 0, at: 0, shuffle: false, repeat: 'off', source: '',
  /** Shuffle also mixes in new songs. */ smart: false,
  /** The queue is the endless personal stream. */ wave: false,
  /** Album or playlist the queue came from. */ origin: '',
  /** Songs of that list are still on their way. */ arriving: false,
  /** Without a connection, wait for it on the next song instead of stopping. */ patient: false,
});
const emit = (name) => player.dispatchEvent(new Event(name));
export const current = () => player.queue[player.index] ?? null;
/** Position right now, between the twice-a-second reports. */
export const position = () => Math.min(player.duration || Infinity, player.time + (player.playing && !player.ad ? (performance.now() - player.at) / 1000 : 0));

let failures = 0;
let resumeAt = 0;
let extending = null;
let wish = 0; // grows with every new thing the user starts
let lastOrder = '';
const orderOf = (songs) => songs.map((s) => s.id).join();

/**
 * A song in the queue is a copy with its place in the list it came from (`at`) and, when shuffled, its draw (`k`, see order.js).
 * Songs added by hand have neither. `rec`: recommended by the smart shuffle.
 */
const plain = ({ kind, id, title, artists, album, image, time, duration, setId, at, k, rec }) => ({ kind, id, title, artists, album, image, time, duration, setId, at, k, rec });
function persist() {
  const from = Math.max(0, player.index - 50);
  const { source, origin, wave, shuffle, smart } = player;
  try { localStorage.queue = JSON.stringify({ queue: player.queue.slice(from, from + 2000).map(plain), index: player.index - from, source, origin, wave, shuffle, smart }); } catch { /* storage full */ }
}
export function restore() {
  try {
    const q = JSON.parse(localStorage.queue ?? 'null');
    if (!q) return;
    Object.assign(player, { shuffle: !!q.shuffle, smart: !!(q.shuffle && q.smart) });
    if (!q.queue?.length) return;
    Object.assign(player, { queue: q.queue, index: q.index, source: q.source, origin: q.origin ?? '', wave: !!q.wave, duration: Number(q.queue[q.index]?.duration) || 0 });
    if (player.shuffle) lastOrder = orderOf(player.queue);
  } catch { /* start empty */ }
}

let listened = 0; // seconds of the current song that really sounded; -1 once it counts as heard
let sounded = false;
let lastTime = 0;
let cued = false; // the current song is loaded in the page
function start(time = 0) {
  const song = current();
  if (!song) return;
  Object.assign(player, { time, at: performance.now(), duration: Number(song.duration) || 0, loading: true, playing: true, ad: false });
  resumeAt = time;
  listened = 0;
  sounded = false;
  lastTime = time;
  if (engine.kept && net.online && !isHere(song.id)) reopen();
  cued = engine.player;
  if (engine.player) send({ op: 'load', video: song.id, start: time });
  persist();
  emit('song');
  emit('state');
  extend();
}

// ---------- without a connection ----------
/** Back online, but the page is still the kept copy: opens the real one. The song loads as soon as it is there. */
let reopened = 0;
function reopen() {
  engine.player = cued = false;
  reopened = Date.now();
  send({ op: 'fresh' });
}
function freshen() {
  if (!engine.kept || !net.online || player.playing || player.loading || Date.now() - reopened < 60e3) return;
  player.time = position();
  reopen();
}
net.addEventListener('change', () => setTimeout(freshen, 1500));
player.addEventListener('state', () => { if (engine.kept) setTimeout(freshen, 1500); });

/** Can the song play right now? */
const near = (s) => !!s && (net.online || isHere(s.id));
/** The closest song of the queue that can play, from `i` on. */
function nearest(i, by = 1) {
  while (player.queue[i] && !near(player.queue[i])) i += by;
  return player.queue[i] ? i : -1;
}
/** Nothing that could play is ahead. */
function stranded() {
  Object.assign(player, { playing: false, loading: false });
  emit('state');
  emit('away');
}

const playable = (s) => s?.kind === 'song' && !s.unavailable;
/** `index`: the song the user picked, or null for "the whole list": then the shuffle draws the first song too. */
function begin(songs, index, { source = '', origin = '', wave = false, shuffle = player.shuffle } = {}) {
  const picked = songs[index ?? -1];
  const list = songs.filter(playable);
  if (list.length && !(picked ? near(picked) : list.some(near))) return emit('away');
  player.queue = list.map((s, at) => ({ ...s, at, k: undefined, rec: undefined }));
  Object.assign(player, { source, origin, wave, shuffle, smart: shuffle && player.smart });
  failures = 0;
  player.index = Math.max(0, list.indexOf(picked));
  if (mixed()) mix(picked ? player.index : null);
  if (!list.length) return;
  player.index = nearest(player.index);
  start();
}
export function playSongs(songs, index = 0, source = '', more = {}) {
  wish++;
  player.arriving = false;
  begin(songs, index, { source, ...more });
}
/** Plays a list that comes in parts: the first part sounds at once, the others join the queue as they arrive. */
export async function playParts(parts, index = null, source = '', more = {}) {
  const my = ++wish;
  let begun = false;
  player.arriving = true;
  try {
    for await (const songs of parts) {
      if (my !== wish) return;
      if (begun) arrive(songs);
      else if (songs.some(playable)) { begun = true; begin(songs, index, { source, ...more }); }
    }
  } catch (e) {
    if (my !== wish) return;
    if (!begun) throw e;
    console.error(e);
    player.dispatchEvent(new Event('cut'));
  } finally { if (my === wish) player.arriving = false; }
  if (my === wish) extend();
}

export async function playRadio(song) {
  playSongs([song], 0, song.title);
  const r = await A.radio(song.id);
  if (current()?.id !== song.id) return;
  append(r.tracks.filter((t) => t.id !== song.id));
}
export async function playMix(target) {
  const r = await A.watch(target.type === 'mix' ? undefined : target.id, target.type === 'mix' ? target.id : target.list);
  noteSongs(r.tracks);
  playSongs(r.tracks, 0, '');
}

function append(songs) {
  player.queue.push(...songs);
  persist();
  emit('queue');
}

/** Adds similar songs shortly before the queue ends. */
async function extend() {
  if (!S.get('autoplay') || player.wave || player.arriving || player.repeat !== 'off' || extending || player.index < player.queue.length - 2) return;
  const last = player.queue.at(-1);
  extending = last.id;
  try {
    const { tracks } = await A.radio(last.id);
    if (player.queue.at(-1) === last) {
      const known = new Set(player.queue.map((s) => s.id));
      const fresh = tracks.filter((s) => !known.has(s.id));
      const smart = player.smart && choose;
      const songs = smart ? await choose(fresh) : fresh;
      if (player.queue.at(-1) === last && player.smart === !!smart) append(songs.map((s) => ({ ...s })));
    }
  } catch { /* the queue simply ends */ }
  extending = null;
}

let choose = null;
/** The smart shuffle's say in which similar songs may continue the queue. */
export const chooser = (f) => { choose = f; };

// ---------- shuffle ----------
/** Is the queue in shuffled order? The personal stream has an order of its own. */
const mixed = () => player.shuffle && !player.wave;
const drawFor = (song, from) => draw(weight(H.hoursSince(song.id), CAPS[S.get('fair')] ?? CAPS.small), from);
/** Puts the whole queue in a new order, never the same twice in a row. `keep`: the song that stays first, by its index. */
function mix(keep, avoid) {
  const first = keep === null ? null : player.queue[keep];
  const seen = new Set(first ? [first.id] : []);
  // A new round of the list gets new recommendations.
  const rest = player.queue.filter((s) => s !== first && !s.rec && !seen.has(s.id) && seen.add(s.id));
  const again = () => rest.length > 1 && (rest[0].id === avoid || orderOf(player.queue) === lastOrder);
  let tries = 0;
  do {
    for (const s of rest) s.k = drawFor(s, 0);
    rest.sort((a, b) => a.k - b.k);
    player.queue = first ? [first, ...rest] : rest;
  } while (again() && ++tries < 50);
  if (again()) { rest.push(rest.shift()); rest.forEach((s, i) => (s.k = i)); player.queue = first ? [first, ...rest] : rest; }
  if (first) first.k = 0;
  player.index = 0;
  lastOrder = orderOf(player.queue);
}
/** The songs after the current one, with `songs` among them: by draw when shuffled, else after the songs of the same list. */
function weave(songs) {
  const coming = player.queue.splice(player.index + 1);
  const out = [];
  if (mixed()) {
    let i = 0;
    songs.sort((a, b) => a.k - b.k);
    for (const s of coming) {
      while (s.k !== undefined && i < songs.length && songs[i].k < s.k) out.push(songs[i++]);
      out.push(s);
    }
    out.push(...songs.slice(i));
  } else {
    const end = coming.findLastIndex((s) => s.at !== undefined) + 1;
    out.push(...coming.slice(0, end), ...songs, ...coming.slice(end));
  }
  player.queue.push(...out);
}
const reached = () => player.queue.slice(0, player.index + 1).findLast((s) => s.k !== undefined)?.k ?? 0;
/** The next part of the list that is playing. */
function arrive(songs, places) {
  const known = new Set(mixed() ? player.queue.map((s) => s.id) : []);
  let last = player.queue.reduce((m, s) => Math.max(m, s.at ?? -1), -1);
  const from = reached();
  const fresh = songs.filter(playable).map((s, i) => ({ ...s, at: places ? places[i] : ++last, k: undefined, rec: undefined })).filter((s) => !mixed() || (!known.has(s.id) && known.add(s.id)));
  if (mixed()) for (const s of fresh) s.k = drawFor(s, from);
  weave(fresh);
  if (mixed()) lastOrder = orderOf(player.queue);
  persist();
  emit('queue');
}
/** The list was started from memory and now came fresh from the site: new songs join, removed ones leave. */
export function refreshed(list, origin) {
  if (player.origin !== origin || player.wave) return;
  const songs = list.filter(playable);
  const key = (s) => s.setId || s.id;
  const place = new Map(songs.map((s, i) => [key(s), i]));
  const now = current();
  const have = new Set();
  let changed = false;
  player.queue = player.queue.filter((s, i) => {
    if (s.at === undefined) return true;
    const at = place.get(key(s));
    if (at !== undefined) { s.at = at; have.add(key(s)); have.add(s.id); return true; }
    if (i <= player.index) return true;
    changed = true;
    return false;
  });
  const places = [];
  const fresh = songs.filter((s, i) => !have.has(key(s)) && !(mixed() && have.has(s.id)) && places.push(i));
  if (!changed && !fresh.length) return;
  arrive(fresh, places);
  if (!mixed()) { inOrder(); player.index = player.queue.indexOf(now); persist(); emit('queue'); }
}
/** Back to the order of the list; songs added by hand stay behind the ones they follow. */
function inOrder() {
  const groups = [];
  for (const s of player.queue) if (s.at !== undefined || !groups.length) groups.push([s]); else groups.at(-1).push(s);
  player.queue = groups.sort((a, b) => (a[0].at ?? -1) - (b[0].at ?? -1)).flat();
}

export const shuffleMode = () => (player.shuffle ? (player.smart ? 'smart' : 'on') : 'off');
export function setShuffle(mode) {
  if (mode === shuffleMode()) return;
  const was = mixed();
  Object.assign(player, { shuffle: mode !== 'off', smart: mode === 'smart' });
  const song = current();
  if (!player.smart) player.queue = player.queue.filter((s, i) => !s.rec || i <= player.index);
  if (song && mixed() && !was) { player.queue.forEach((s, i) => (s.at ??= i)); mix(player.index); }
  if (song && was && !mixed()) { for (const s of player.queue) s.k = undefined; inOrder(); player.index = player.queue.indexOf(song); }
  persist();
  emit('queue');
  emit('state');
}
export const cycleShuffle = () => setShuffle({ off: 'on', on: 'smart', smart: 'off' }[shuffleMode()]);
/** Songs for the smart shuffle and the stream: `after` how many songs from now, or at the end. */
export function insert(songs, after = Infinity) {
  player.queue.splice(player.index + 1 + after, 0, ...songs.map((s) => ({ ...s, at: undefined, k: undefined })));
  persist();
  emit('queue');
}
/** Takes out upcoming songs. */
export function drop(which) {
  const n = player.queue.length;
  player.queue = player.queue.filter((s, i) => i <= player.index || !which(s));
  if (player.queue.length === n) return;
  persist();
  emit('queue');
}

export function cycleRepeat() {
  player.repeat = { off: 'all', all: 'one', one: 'off' }[player.repeat];
  emit('state');
}

export function next(auto = false) {
  if (auto === true && player.repeat === 'one') return start();
  if (!auto) passed();
  const ahead = nearest(player.index + 1);
  if (ahead > 0) { player.index = ahead; return start(); }
  if (player.repeat === 'all' && player.queue.some(near)) {
    if (mixed()) mix(null, current().id);
    player.index = nearest(0);
    return start();
  }
  if (player.index + 1 < player.queue.length) {
    if (!player.patient || !auto) return stranded();
    player.index++;
    return start();
  }
  player.playing = player.loading = false;
  emit('state');
  emit('ranout');
}
/** Left early by the user's own will: that says something about taste. */
function passed() {
  const s = current();
  if (!s || player.ad || !sounded || position() > Math.min(45, (player.duration || 90) / 2)) return;
  H.skipped(s);
  player.dispatchEvent(new CustomEvent('passed', { detail: s }));
}
export function prev() {
  const before = nearest(player.index - 1, -1);
  if (position() > 4 || before < 0) return seek(0);
  player.index = before;
  start();
}
export function jump(i) { if (!near(player.queue[i])) return emit('away'); player.index = i; failures = 0; start(); }

export function toggle() {
  if (!current()) return;
  if (player.playing) send({ op: 'pause' });
  else if (cued) send({ op: 'play' });
  else return start(player.time);
  player.time = position();
  player.at = performance.now();
  player.playing = !player.playing;
  emit('state');
}
export function seek(time) {
  if (!current()) return;
  Object.assign(player, { time, at: performance.now() });
  if (cued) send({ op: 'seek', time });
  emit('time');
}
let volumeTimer;
export function setVolume(v) {
  S.set('volume', v);
  clearTimeout(volumeTimer);
  volumeTimer = setTimeout(() => send({ op: 'volume', value: v }), 30);
  emit('volume');
}

const byHand = (s) => ({ ...s, at: undefined, k: undefined, rec: undefined });
export function playNext(song) {
  if (!current()) return playSongs([song], 0, '');
  player.queue.splice(player.index + 1, 0, byHand(song));
  persist();
  emit('queue');
}
export function enqueue(songs) {
  if (!current()) return playSongs(songs, 0, '');
  append(songs.map(byHand));
}
export function removeAt(i) {
  if (i === player.index) return;
  player.queue.splice(i, 1);
  if (i < player.index) player.index--;
  persist();
  emit('queue');
}
export function move(from, to) {
  if (from === to) return;
  const song = current();
  const [moved] = player.queue.splice(from, 1);
  moved.k = undefined; // its place is the user's choice now
  player.queue.splice(to, 0, moved);
  player.index = player.queue.indexOf(song);
  persist();
  emit('queue');
}

engine.addEventListener('player', () => {
  send({ op: 'volume', value: S.get('volume') });
  if (player.loading && current()) { cued = true; send({ op: 'load', video: current().id, start: resumeAt }); }
});
engine.addEventListener('ready', (e) => {
  // The page (re)loaded, e.g. after sign-in: the song is no longer in it.
  if (!e.detail.player) {
    cued = false;
    if (player.playing && !player.loading) { player.time = position(); player.playing = false; emit('state'); }
  } else send({ op: 'volume', value: S.get('volume') });
});
engine.addEventListener('state', (e) => {
  // Numbers from the page end up in markup: make sure that is what they are.
  const d = e.detail;
  const s = { id: d.id, ad: !!d.ad, state: Number(d.state) || 0, time: Number(d.time) || 0, duration: Number(d.duration) || 0 };
  if (s.id !== current()?.id) return;
  const was = [player.playing, player.loading, player.ad, player.duration].join();
  player.ad = s.ad;
  player.playing = s.state === 1 || s.state === 3 || (s.state === -1 && player.loading);
  if (s.ad) player.playing = !d.paused;
  player.loading = s.state === 3 || (s.state === -1 && player.loading);
  if (s.state === 1) failures = 0;
  if (!s.ad && s.state > 0) {
    if (s.state === 1) count(s.time);
    player.time = s.time;
    player.at = performance.now();
    if (s.duration) player.duration = s.duration;
  }
  if (was !== [player.playing, player.loading, player.ad, player.duration].join()) emit('state');
  emit('time');
});
/** A song counts as heard after 15 seconds or half of it, not when it is only skipped over. */
function count(time) {
  const step = time - lastTime;
  lastTime = time;
  if (step <= 0 || step > 5) return;
  sounded = true;
  if (listened < 0) return;
  listened += step;
  if (listened < Math.min(15, (player.duration || 30) / 2)) return;
  listened = -1;
  H.heard(current());
  emit('heard');
}
engine.addEventListener('ended', (e) => { if (e.detail.id === current()?.id) next(true); });
engine.addEventListener('error', async (e) => {
  const song = current();
  if (e.detail.id !== song?.id) return;
  // No connection is not the song's fault.
  if (!e.detail.own && !(net.online && await checkNet())) {
    if (current() !== song || !player.loading) return;
    return nearest(player.index + 1) > 0 ? next('broken') : player.patient ? player.dispatchEvent(new Event('held')) : stranded();
  }
  if (current() !== song) return;
  player.dispatchEvent(new CustomEvent('unplayable', { detail: current() }));
  if (++failures < 5 && player.index + 1 < player.queue.length) next('broken');
  else { player.playing = player.loading = false; emit('state'); }
});
const command = (c) => ({ toggle, next: () => next(), prev })[c]?.();
engine.addEventListener('media', (e) => command(e.detail));
listen('command', command);
