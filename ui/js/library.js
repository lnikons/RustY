// What the user has saved: liked songs, own playlists and which songs are in them.
import * as A from './api.js';
import { engine } from './bridge.js';

export const library = Object.assign(new EventTarget(), { liked: new Set(), playlists: [], loaded: false });
const changed = () => library.dispatchEvent(new Event('change'));

/** playlist id → Map(video id → id of that entry). Filled when first needed. */
const contents = new Map();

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

async function entries(playlist) {
  if (!contents.has(playlist)) {
    const songs = await A.wholePlaylist(playlist);
    contents.set(playlist, new Map(songs.map((s) => [s.id, s.setId ?? ''])));
  }
  return contents.get(playlist);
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

export async function setInPlaylist(playlist, videoId, on) {
  if (playlist === 'LM') return setLiked(videoId, on);
  if (on) {
    const setId = await A.addToPlaylist(playlist, videoId);
    contents.get(playlist)?.set(videoId, setId);
  } else {
    let setId = contents.get(playlist)?.get(videoId);
    if (!setId) {
      contents.delete(playlist);
      setId = (await entries(playlist)).get(videoId);
    }
    if (setId) await A.removeFromPlaylist(playlist, videoId, setId);
    contents.get(playlist)?.delete(videoId);
  }
  changed();
}
