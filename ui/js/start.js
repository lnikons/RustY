// Starts whole albums and playlists: the first songs at once, the rest while they already play.
import * as A from './api.js';
import * as L from './library.js';
import { playParts, refreshed } from './player.js';

const TRIES = 4; // a part that fails is asked for again: a list with a hole in it is worse than a late one

const isMix = (target) => target.type !== 'album' && /^RD(?!CLAK)/.test(target.id);
const first = (target) => (target.type === 'album' ? A.album(target.id) : A.playlist(target.id));
let warmed = null;
/** The finger is on a play button: ask for the songs now, the press itself takes another tenth of a second. */
export function warm(target) {
  if (!target?.id || !['album', 'playlist'].includes(target.type) || isMix(target) || L.songsOf(target.id)) return;
  if (warmed?.id === target.id && Date.now() - warmed.at < 10e3) return;
  warmed = { id: target.id, at: Date.now(), job: first(target) };
  warmed.job.catch(() => { warmed = null; });
}

/** The songs of an album, playlist or mix, part by part. */
export async function* parts(target) {
  if (isMix(target)) return void (yield (await A.watch(undefined, target.id)).tracks);
  const ready = warmed?.id === target.id && Date.now() - warmed.at < 10e3 ? warmed.job : null;
  warmed = null;
  const c = await (ready ?? first(target));
  if (c) yield* from({ ...c, id: target.id, kind: target.type, songs: L.patch(target.id, c.tracks, !c.next) });
}
/** The same for a page that is already open: what it shows and what it has not loaded yet. */
export async function* from(page) {
  const before = page.songs.slice();
  yield before.slice();
  for await (const { songs, next } of A.rest(page, page.next, TRIES)) {
    const now = L.patch(page.id, songs, !next, before);
    before.push(...now);
    yield now;
  }
}

/** Plays a list we already know at once, all of it, and then sees whether it has changed since. */
async function playKnown(songs, index, title, id, more) {
  await playParts([songs], index, title, { origin: id, ...more });
  L.reread(id).then((now) => now && refreshed(now, id)).catch(() => { /* it plays as we remember it */ });
}
const plays = (songs) => Array.isArray(songs) && songs.some((s) => !s.unavailable);

/** `index`: the song to start with; null: from the beginning, or from any song when shuffled. */
export function playTarget(target, title = '', more = {}) {
  const known = target.type !== 'album' && L.songsOf(target.id);
  return plays(known) ? playKnown(known, null, title, target.id, more) : playParts(parts(target), null, title, { origin: target.id, ...more });
}
export function playPage(page, index = null, more = {}) {
  const known = page.next && page.kind === 'playlist' && L.songsOf(page.id);
  if (plays(known) && known.length >= page.songs.length) {
    const wanted = index === null ? null : page.songs[index];
    const at = wanted && known.findIndex((s) => (wanted.setId ? s.setId === wanted.setId : s.id === wanted.id));
    if (at !== -1) return playKnown(known, at, page.title, page.id, more);
  }
  return playParts(from(page), index, page.title, { origin: page.id, ...more });
}
