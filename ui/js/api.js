// What the app asks YouTube Music for, in plain functions.
import { api } from './bridge.js';
import * as P from './parse.js';

const browse = (browseId, params) => api('browse', { browseId, ...(params ? { params } : {}) });
const page = (next) => (next.legacy
  ? api(`browse?ctoken=${encodeURIComponent(next.token)}&continuation=${encodeURIComponent(next.token)}&type=next`)
  : api('browse', { continuation: next.token }));

export const home = async (params) => P.home(await browse('FEmusic_home', params));
export const more = async (next) => P.continued(await page(next));
export const search = async (query, params) => P.search(await api('search', { query, ...(params ? { params } : {}) }));
export const searchMore = async (next) => P.continued(await (next.legacy
  ? api(`search?ctoken=${encodeURIComponent(next.token)}&continuation=${encodeURIComponent(next.token)}&type=next`)
  : api('search', { continuation: next.token })));
export const suggest = async (input) => P.suggestions(await api('music/get_search_suggestions', { input }));
export const album = async (id) => P.collection(await browse(id));
export const playlist = async (id) => P.collection(await browse('VL' + id));
export const artist = async (id) => P.artist(await browse(id));
export const generic = async (id, params) => {
  const d = await browse(id, params);
  return { title: P.text(P.first(d, 'musicHeaderRenderer')?.title), sections: P.sections(d) };
};
export const account = async () => P.account(await api('account/account_menu'));

export async function watch(videoId, playlistId, params) {
  return P.watch(await api('next', { videoId, playlistId, params, isAudioOnly: true, enablePersistentPlaylistPanel: true, tunerSettingValue: 'AUTOMIX_SETTING_NORMAL' }));
}
export const radio = (videoId) => watch(videoId, 'RDAMVM' + videoId, 'wAEB');

/** The parts of an album or playlist `c` after `next`. `tries`: how often to ask for a part before giving up. */
export async function* rest(c, next = c.next, tries = 1) {
  for (let i = 0; next && i < 300; i++) {
    let part;
    for (let n = 1; !part; n++) {
      try { part = await more(next); } catch (e) {
        if (n >= tries) throw e;
        await new Promise((r) => setTimeout(r, 800 * n));
      }
    }
    const songs = c.fill(part.items.filter((x) => x.kind === 'song'));
    if (!songs.length) break;
    next = part.next;
    yield { songs, next };
  }
}

/** Every song of a playlist, however long it is. `onPage` gets each batch as it comes. */
export async function wholePlaylist(id, onPage) {
  const p = await playlist(id);
  if (!p) return [];
  onPage?.(p.tracks.slice(), p);
  const songs = p.tracks.slice();
  for await (const part of rest(p)) { songs.push(...part.songs); onPage?.(part.songs, p); }
  return songs;
}

export const rate = (videoId, like) => api(like ? 'like/like' : 'like/removelike', { target: { videoId } });
export const rateList = (playlistId, like) => api(like ? 'like/like' : 'like/removelike', { target: { playlistId } });
export const subscribe = (channel, on) => api(on ? 'subscription/subscribe' : 'subscription/unsubscribe', { channelIds: [channel] });

export const addToOptions = async (videoId) => P.addTo(await api('playlist/get_add_to_playlist', { videoIds: [videoId], excludeWatchLater: true }));
async function edit(playlistId, actions) {
  const r = await api('browse/edit_playlist', { playlistId, actions });
  if (r.status && r.status !== 'STATUS_SUCCEEDED') throw Object.assign(new Error(r.status), { reply: r });
  return r;
}
/**
 * Adds without letting the site look for repeats first: in a long playlist that takes a while, and RustY looks afterwards.
 * `already`: the site refused anyway, because the song is there.
 */
export async function addToPlaylist(playlistId, videoId) {
  try {
    const r = await edit(playlistId, [{ action: 'ACTION_ADD_VIDEO', addedVideoId: videoId, dedupeOption: 'DEDUPE_OPTION_SKIP' }]);
    return { setId: P.first(r, 'setVideoId') ?? '', already: false };
  } catch (e) {
    if (P.first(e.reply, 'dedupeOption')) return { setId: '', already: true };
    throw e;
  }
}
export const removeFromPlaylist = (playlistId, videoId, setVideoId) => edit(playlistId, [{ action: 'ACTION_REMOVE_VIDEO', removedVideoId: videoId, setVideoId }]);
export const renamePlaylist = (playlistId, name) => edit(playlistId, [{ action: 'ACTION_SET_PLAYLIST_NAME', playlistName: name }]);
export const createPlaylist = async (title, videoIds = []) => (await api('playlist/create', { title, privacyStatus: 'PRIVATE', videoIds })).playlistId;
export const deletePlaylist = (playlistId) => api('playlist/delete', { playlistId });

/** Synced lyrics from LRCLIB (gets title, artist and length), else plain text from YouTube Music. */
export async function lyrics(song) {
  const q = new URLSearchParams({ track_name: song.title.replace(/\s*[([](official|lyric|офіц|официал)[^)\]]*[)\]]/gi, ''), artist_name: song.artists[0]?.name ?? '' });
  try {
    const r = await fetch(`https://lrclib.net/api/search?${q}`, { signal: AbortSignal.timeout(8000) });
    const list = r.ok ? await r.json() : [];
    const near = list.filter((x) => !song.duration || Math.abs(x.duration - song.duration) < 4);
    const hit = near.find((x) => x.syncedLyrics) ?? near.find((x) => x.plainLyrics);
    if (hit?.syncedLyrics) return { lines: P.lrc(hit.syncedLyrics), source: 'LRCLIB' };
    if (hit?.plainLyrics) return { plain: hit.plainLyrics, source: 'LRCLIB' };
  } catch { /* fall through to YouTube Music */ }
  const { lyrics: id } = await watch(song.id);
  const plain = id ? P.lyrics(await browse(id)) : '';
  return plain ? { plain, source: 'YouTube Music' } : null;
}
