// Smart shuffle: now and then a song the user doesn't have yet, similar to what is playing.
import * as A from './api.js';
import * as H from './history.js';
import * as L from './library.js';
import * as Pl from './player.js';
import { Tracks } from './same.js';

const { player } = Pl;
const EVERY = 3; // own songs between two recommendations
const AHEAD = 12; // how far ahead the queue is prepared

/** Everything recommended since the start: nothing is offered twice, under any id. */
const offered = new Tracks();
/** Song id → similar songs from the site, not used yet. */
const similar = new Map();
async function like(song) {
  if (!similar.has(song.id)) {
    const { tracks } = await A.radio(song.id);
    if (similar.size > 60) similar.delete(similar.keys().next().value);
    similar.set(song.id, tracks.filter((s) => s.id !== song.id && s.kind === 'song' && !s.unavailable));
  }
  return similar.get(song.id);
}
const artist = (s) => H.nameOf(s.artists?.[0]);
const disliked = (s) => { const [, plays, skips] = H.ofSong(s.id); return s.disliked || skips > plays; };

/** Songs from `list` that may be recommended: in none of the user's playlists, not in this queue, never offered. */
function allowed(list, mine) {
  const here = new Tracks(player.queue);
  return list.filter((s) => !s.talk && !mine.has(s) && !L.isTrackSaved(s) && !offered.has(s) && !disliked(s) && !here.has(s) && (here.add(s), true));
}

/** The upcoming songs after which a recommendation is due. */
function gaps() {
  const out = [];
  const lastRec = player.queue.slice(0, player.index + 1).findLastIndex((s) => s.rec);
  let own = player.index - lastRec;
  for (let i = player.index + 1; i < Math.min(player.queue.length, player.index + 1 + AHEAD); i++) {
    if (player.queue[i].rec) { own = 0; continue; }
    own++;
    if (own >= EVERY && !player.queue[i + 1]?.rec) { out.push(player.queue[i]); own = 0; }
  }
  return out;
}

let busy = false;
let again = 0;
/** Keeps the next songs of the queue sprinkled with recommendations. */
async function tend() {
  if (busy || !player.smart || player.wave || !Pl.current()) return;
  if (!gaps().length && !player.queue.some((s, i) => s.rec && i > player.index && !s.sure)) return;
  busy = true;
  clearTimeout(again);
  let ok = false;
  try {
    const mine = await L.allTracks();
    // Without the full list of the user's songs nothing can be promised, so nothing is recommended.
    if (mine) {
      Pl.drop((s) => s.rec && !L.savedHere(s.id) && (mine.has(s) || L.isTrackSaved(s)));
      player.queue.forEach((s) => { if (s.rec) { s.sure = true; offered.add(s); } });
      ok = true;
      for (const after of gaps()) {
        const list = await like(after).catch(() => null);
        if (!list) { ok = false; break; }
        if (!player.smart || player.wave) break;
        const at = player.queue.indexOf(after);
        if (at < 0 || at < player.index) continue;
        const near = new Set(player.queue.filter((s) => s.rec).slice(-4).map(artist));
        const can = allowed(list, mine);
        const best = can.filter((s) => !near.has(artist(s)));
        const pick = (best.length ? best : can).slice(0, 10);
        const song = pick[Math.floor(Math.random() * pick.length)];
        if (!song) continue;
        offered.add(song);
        Pl.insert([{ ...song, rec: true, sure: true }], at - player.index);
      }
    }
  } catch (e) { console.warn('smart shuffle', e); }
  busy = false;
  if (!ok) again = setTimeout(tend, 30e3);
}

// When the queue runs out, only new songs may continue it.
Pl.chooser(async (songs) => {
  const mine = await L.allTracks();
  if (!mine) return [];
  const list = allowed(songs, mine);
  list.forEach((s) => offered.add(s));
  return list.map((s) => ({ ...s, rec: true, sure: true }));
});

for (const e of ['song', 'state']) player.addEventListener(e, tend);
player.addEventListener('queue', () => setTimeout(tend, 0));
L.library.addEventListener('known', tend);
// A playlist has been read anew: see whether something recommended is in it.
let check = 0;
L.library.addEventListener('reread', () => {
  for (const s of player.queue) if (s.rec) s.sure = false;
  clearTimeout(check);
  check = setTimeout(tend, 400);
});
L.library.addEventListener('change', () => {
  if (!player.queue.some((s) => s.rec)) return;
  // Saved here by hand: from now on it is one of the user's own songs. Found in a playlist otherwise: it goes.
  let changed = false;
  for (const s of player.queue) if (s.rec && L.savedHere(s.id)) { s.rec = undefined; changed = true; }
  Pl.drop((s) => s.rec && L.isTrackSaved(s));
  if (changed) player.dispatchEvent(new Event('queue'));
});
