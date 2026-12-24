// What the user has saved: liked songs, own playlists and which songs are in them.
import * as A from './api.js';
import { engine } from './bridge.js';

export const library = Object.assign(new EventTarget(), { liked: new Set(), playlists: [], loaded: false });
const changed = () => library.dispatchEvent(new Event('change'));

/** playlist id → Map(video id → id of that entry). Filled when first needed. */
const contents = new Map();
/** playlist id → { job, edits } while its songs are being read. */
const loading = new Map();

export const isSaved = (id) => library.liked.has(id) || [...contents.values()].some((m) => m.has(id));

export function noteSongs(songs) {
  let fresh = false;
  for (const s of songs) if (s?.liked && !library.liked.has(s.id)) { library.liked.add(s.id); fresh = true; }
  if (fresh) changed();
}

export async function loadLibrary() {
  library.liked.clear();
  library.playlists = [];
  contents.clear();
  loading.clear();
  library.loaded = false;
  if (!engine.loggedIn) return changed();
  await refreshPlaylists();
  library.loaded = true;
  changed();
  const add = (songs) => { songs.forEach((s) => library.liked.add(s.id)); changed(); };
  A.wholePlaylist('LM', add).then(add).catch(() => {});
}

export async function refreshPlaylists() {
  try {
    const g = await A.generic('FEmusic_liked_playlists');
    library.playlists = g.sections.flatMap((s) => s.items).filter((i) => i.kind === 'playlist')
      .filter((i) => !['LM', 'SE'].includes(i.target.id)).map((i) => ({ id: i.target.id, title: i.title, image: i.image, subtitle: i.subtitle }));
  } catch { /* keep what we had */ }
  changed();
}

export async function setLiked(id, on) {
  const undo = () => { on ? library.liked.delete(id) : library.liked.add(id); changed(); };
  on ? library.liked.add(id) : library.liked.delete(id);
  changed();
  try { await A.rate(id, on); } catch (e) { undo(); throw e; }
}

/** A long playlist takes a while to read, so everyone who asks meanwhile shares one reading. */
async function entries(playlist) {
  if (contents.has(playlist)) return contents.get(playlist);
  if (!loading.has(playlist)) {
    const l = { edits: new Map() };
    loading.set(playlist, l);
    l.job = A.wholePlaylist(playlist).then((songs) => {
      const m = new Map(songs.map((s) => [s.id, s.setId ?? '']));
      for (const [id, setId] of l.edits) setId === null ? m.delete(id) : m.set(id, setId || m.get(id) || '');
      // After signing out or in, an old answer is no longer ours to keep.
      if (loading.get(playlist) === l) contents.set(playlist, m);
      return m;
    }).finally(() => { if (loading.get(playlist) === l) loading.delete(playlist); });
  }
  return loading.get(playlist).job;
}
/** Remembers a change made here; `setId` is null for a removed song. */
function note(playlist, videoId, setId) {
  loading.get(playlist)?.edits.set(videoId, setId);
  const m = contents.get(playlist);
  if (setId === null) m?.delete(videoId);
  else m?.set(videoId, setId || m.get(videoId) || '');
}

/** Playlists for the menu. `has` may arrive later through `onKnown` when the site doesn't tell it. */
export async function options(videoId, onKnown) {
  const list = (await A.addToOptions(videoId)).filter((p) => p.id !== 'LM');
  const unknown = list.filter((p) => p.has === undefined);
  const worker = async () => {
    for (let p; (p = unknown.shift());) {
      try { p.has = (await entries(p.id)).has(videoId); } catch { p.has = false; }
      onKnown(p);
    }
  };
  for (let i = 0; i < 4; i++) worker();
  return list;
}

/** Tells whether the song was `already` in the playlist. */
export async function setInPlaylist(playlist, videoId, on) {
  let already = false;
  if (playlist === 'LM') {
    await setLiked(videoId, on);
    return { already };
  }
  if (on) {
    const r = await A.addToPlaylist(playlist, videoId);
    already = r.already;
    note(playlist, videoId, r.setId);
  } else {
    let setId = contents.get(playlist)?.get(videoId);
    if (!setId) {
      contents.delete(playlist);
      setId = (await entries(playlist)).get(videoId);
    }
    if (setId) await A.removeFromPlaylist(playlist, videoId, setId);
    note(playlist, videoId, null);
  }
  changed();
  return { already };
}
