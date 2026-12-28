// "On Air": an endless personal stream. It starts with one press, refills itself and learns from what is played, liked and skipped.
import * as A from './api.js';
import * as H from './history.js';
import { t } from './i18n.js';
import * as L from './library.js';
import * as Pl from './player.js';
import { Tracks } from './same.js';

const { player } = Pl;
const LOW = 5; // refill when fewer songs than this are ahead
const PART = 10;

let given = new Tracks(); // what this stream has already had
let lead = []; // songs that went down well in this stream: the next ones come from around them
let cold = new Map(); // artist → how often skipped in this stream

const artist = (s) => H.nameOf(s.artists?.[0]);
const any = (list) => list[Math.floor(Math.random() * list.length)];
const skippedMore = (id) => { const [, plays, skips] = H.ofSong(id); return skips > plays; };

/** Songs whose details we have, by id. */
function known() {
  const m = new Map();
  for (const id of ['LM', ...L.library.playlists.map((p) => p.id)]) if (id === 'LM' || L.isOwn(id)) for (const s of L.songsOf(id) ?? []) if (!s.unavailable && !s.talk && !m.has(s.id)) m.set(s.id, s);
  return m;
}
/** Song ids to build on: what is often played, what is liked (recent likes a little more), and what worked in this stream. */
function seeds(n) {
  const liked = (L.songsOf('LM') ?? []).map((s) => s.id).filter((id) => !skippedMore(id));
  const often = H.favourites(40).map(([id]) => id);
  const from = [() => lead.at(-1 - Math.floor(Math.random() * Math.min(3, lead.length))), () => any(often), () => any(Math.random() < 0.4 ? liked.slice(0, 50) : liked), () => any([...L.library.liked])];
  const out = new Set();
  for (let i = 0; out.size < n && i < n * 6; i++) { const id = from[i % from.length](); if (id) out.add(id); }
  return [...out];
}

/** How well a song fits, from what is known about its artist and itself. */
function score(s, times, tastes) {
  const [, plays, skips] = H.ofArtist(artist(s));
  const [, own] = H.ofSong(s.id);
  let v = 0.45 * Math.log1p(plays) - 0.6 * Math.log1p(skips) + 0.35 * Math.log1p(tastes.get(artist(s)) ?? 0) + 0.5 * (times - 1);
  if (L.library.liked.has(s.id)) v += 0.3;
  if (own) v += 0.2 - (H.hoursSince(s.id) < 72 ? 1 : 0);
  v -= 1.5 * (cold.get(artist(s)) ?? 0);
  return v + Math.random() * 1.6; // room for surprises
}
function choose(lists, n) {
  const times = new Map();
  const all = new Map();
  for (const s of lists.flat()) { times.set(s.id, (times.get(s.id) ?? 0) + 1); all.set(s.id, s); }
  const tastes = new Map();
  for (const s of L.songsOf('LM') ?? []) tastes.set(artist(s), (tastes.get(artist(s)) ?? 0) + 1);
  const ranked = [...all.values()]
    .filter((s) => s.kind === 'song' && !s.unavailable && !s.talk && !s.disliked && !given.has(s) && !skippedMore(s.id) && H.hoursSince(s.id) > 20)
    .map((s) => ({ s, v: score(s, times.get(s.id), tastes) })).sort((a, b) => b.v - a.v);
  const out = [];
  const last = player.queue.slice(-3).map(artist);
  // The same artist doesn't come again within four songs; if that leaves nothing, any order will do.
  for (const apart of [3, 1, 0]) {
    for (let i = 0; i < ranked.length && out.length < n;) {
      const { s } = ranked[i];
      if (given.has(s)) { ranked.splice(i, 1); continue; }
      if (apart && [...last, ...out.map(artist)].slice(-apart).includes(artist(s))) { i++; continue; }
      out.push(s);
      given.add(s);
      ranked.splice(i, 1);
      i = 0;
    }
  }
  return out;
}

let filling = false;
let again = 0;
async function fill() {
  if (filling || !player.wave || player.queue.length - player.index - 1 >= LOW) return;
  filling = true;
  clearTimeout(again);
  try {
    let from = seeds(3);
    if (!from.length) from = [Pl.current()?.id].filter(Boolean);
    let lists = (await Promise.allSettled(from.map((id) => A.radio(id)))).filter((r) => r.status === 'fulfilled').map((r) => r.value.tracks);
    let songs = choose(lists, PART);
    if (!songs.length && player.wave) {
      // Everything around these songs has been heard: go on from the last ones of the stream.
      lists = (await Promise.allSettled(player.queue.slice(-3).map((s) => A.radio(s.id)))).filter((r) => r.status === 'fulfilled').map((r) => r.value.tracks);
      songs = choose(lists, PART);
    }
    if (songs.length && player.wave) Pl.insert(songs);
    else if (player.wave) again = setTimeout(fill, 15e3);
  } catch (e) {
    console.warn('stream', e);
    again = setTimeout(fill, 15e3);
  }
  filling = false;
  if (!player.playing && !player.loading && waiting && player.index + 1 < player.queue.length) { waiting = false; Pl.next('more'); }
}

/** The first song: one the user likes, at once if we know it. */
async function opening() {
  const songs = known();
  const fine = (s) => s && H.hoursSince(s.id) > 12 && !skippedMore(s.id);
  const often = H.favourites(60).map(([id]) => id);
  const mine = [...often.map((id) => songs.get(id)).filter(fine), ...(L.songsOf('LM') ?? []).filter((s) => !s.talk && fine(s)).sort(() => Math.random() - 0.5).slice(0, 25)];
  if (mine.length) return any(mine);
  const id = any(often.length ? often : [...L.library.liked]);
  if (id) { const { tracks } = await A.radio(id); if (tracks.length) return any(tracks.slice(0, 5)); }
  // Nothing is known about this listener yet: begin with what the site suggests on its home page.
  const home = (await A.home()).sections.flatMap((s) => s.items);
  const song = any(home.filter((x) => x.kind === 'song' && !x.talk).slice(0, 20));
  if (song) return song;
  const list = home.find((x) => x.target?.type === 'playlist');
  return list && any((await A.playlist(list.target.id))?.tracks.slice(0, 20) ?? []);
}

export async function startWave() {
  given = new Tracks();
  lead = [];
  cold = new Map();
  const song = await opening();
  if (!song) throw new Error('nothing to start with');
  given.add(song);
  Pl.playSongs([song], 0, t('wave'), { origin: 'wave', wave: true });
  fill();
}

let waiting = false; // the stream ran dry for a moment
player.addEventListener('song', () => { waiting = false; if (player.wave) fill(); });
player.addEventListener('ranout', () => { if (player.wave) { waiting = true; fill(); } });
player.addEventListener('heard', () => { if (player.wave) lead.push(Pl.current().id); });
player.addEventListener('passed', ({ detail: s }) => {
  if (!player.wave) return;
  const a = artist(s);
  cold.set(a, (cold.get(a) ?? 0) + 1);
  lead = lead.filter((id) => id !== s.id);
  Pl.drop((x) => artist(x) === a);
  fill();
});
L.library.addEventListener('liked', ({ detail }) => { if (player.wave && detail.on) lead.push(detail.id, detail.id); });
/** After a restart: the stream that was playing remembers its songs. */
export function resumeWave() { if (player.wave) { given = new Tracks(player.queue); fill(); } }
