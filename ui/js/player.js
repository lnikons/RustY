// The queue and playback state. Sound itself comes from the YouTube Music page.
import { engine, send, listen } from './bridge.js';
import * as A from './api.js';
import * as S from './settings.js';
import { noteSongs } from './library.js';

export const player = Object.assign(new EventTarget(), {
  queue: [], index: -1, playing: false, loading: false, ad: false, time: 0, duration: 0, at: 0, shuffle: false, repeat: 'off', source: '',
});
const emit = (name) => player.dispatchEvent(new Event(name));
export const current = () => player.queue[player.index] ?? null;
/** Position right now, between the twice-a-second reports. */
export const position = () => Math.min(player.duration || Infinity, player.time + (player.playing && !player.ad ? (performance.now() - player.at) / 1000 : 0));

let failures = 0;
let resumeAt = 0;
let extending = null;
let unshuffled = null;

function persist() {
  const from = Math.max(0, player.index - 50);
  try { localStorage.queue = JSON.stringify({ queue: player.queue.slice(from, from + 250), index: player.index - from, source: player.source }); } catch { /* storage full */ }
}
export function restore() {
  try {
    const q = JSON.parse(localStorage.queue ?? 'null');
    if (q?.queue?.length) Object.assign(player, { queue: q.queue, index: q.index, source: q.source, duration: Number(q.queue[q.index]?.duration) || 0 });
  } catch { /* start empty */ }
}

let cued = false; // the current song is loaded in the page
function start(time = 0) {
  const song = current();
  if (!song) return;
  Object.assign(player, { time, at: performance.now(), duration: Number(song.duration) || 0, loading: true, playing: true, ad: false });
  resumeAt = time;
  cued = engine.player;
  if (engine.player) send({ op: 'load', video: song.id, start: time });
  persist();
  emit('song');
  emit('state');
  extend();
}

export function playSongs(songs, index = 0, source = '') {
  const picked = songs[index];
  const queue = songs.filter((s) => s?.kind === 'song' && !s.unavailable);
  player.queue = queue.slice();
  player.index = Math.max(0, queue.indexOf(picked));
  player.source = source;
  failures = 0;
  unshuffled = null;
  if (player.shuffle) mix();
  if (queue.length) start();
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
  if (!S.get('autoplay') || player.repeat !== 'off' || extending || player.index < player.queue.length - 2) return;
  const last = player.queue.at(-1);
  extending = last.id;
  try {
    const { tracks } = await A.radio(last.id);
    if (player.queue.at(-1) === last) {
      const known = new Set(player.queue.map((s) => s.id));
      append(tracks.filter((s) => !known.has(s.id)));
    }
  } catch { /* the queue simply ends */ }
  extending = null;
}

function mix() {
  unshuffled = player.queue.slice();
  const rest = player.queue.splice(player.index + 1);
  if (player.index > 0) rest.push(...player.queue.splice(0, player.index));
  player.index = 0;
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  player.queue.push(...rest);
}
export function toggleShuffle(on = !player.shuffle) {
  if (player.shuffle === on) return;
  player.shuffle = on;
  const song = current();
  if (on && song) mix();
  else if (unshuffled && song) {
    const added = player.queue.filter((s) => !unshuffled.includes(s));
    player.queue = [...unshuffled.filter((s) => player.queue.includes(s)), ...added];
    player.index = player.queue.indexOf(song);
    unshuffled = null;
  }
  persist();
  emit('queue');
  emit('state');
}
export function cycleRepeat() {
  player.repeat = { off: 'all', all: 'one', one: 'off' }[player.repeat];
  emit('state');
}

export function next(auto = false) {
  if (auto && player.repeat === 'one') return start();
  if (player.index + 1 < player.queue.length) { player.index++; return start(); }
  if (player.repeat === 'all' && player.queue.length) { player.index = 0; return start(); }
  player.playing = player.loading = false;
  emit('state');
}
export function prev() {
  if (position() > 4 || player.index <= 0) return seek(0);
  player.index--;
  start();
}
export function jump(i) { player.index = i; failures = 0; start(); }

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

export function playNext(song) {
  if (!current()) return playSongs([song], 0, '');
  player.queue.splice(player.index + 1, 0, { ...song });
  persist();
  emit('queue');
}
export function enqueue(songs) {
  if (!current()) return playSongs(songs, 0, '');
  append(songs.map((s) => ({ ...s })));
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
  player.queue.splice(to, 0, player.queue.splice(from, 1)[0]);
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
    player.time = s.time;
    player.at = performance.now();
    if (s.duration) player.duration = s.duration;
  }
  if (was !== [player.playing, player.loading, player.ad, player.duration].join()) emit('state');
  emit('time');
});
engine.addEventListener('ended', (e) => { if (e.detail.id === current()?.id) next(true); });
engine.addEventListener('error', (e) => {
  if (e.detail.id !== current()?.id) return;
  player.dispatchEvent(new CustomEvent('unplayable', { detail: current() }));
  if (++failures < 5 && player.index + 1 < player.queue.length) next();
  else { player.playing = player.loading = false; emit('state'); }
});
const command = (c) => ({ toggle, next: () => next(), prev })[c]?.();
engine.addEventListener('media', (e) => command(e.detail));
listen('command', command);
