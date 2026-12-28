// A stand-in for Tauri and YouTube Music behind it: a library with playlists that come in parts, likes and radios.
import { after, beforeEach } from 'node:test';

export const later = setTimeout;
globalThis.setTimeout = (...a) => later(...a).unref();
console.warn = () => {};
globalThis.localStorage = {};
const every = setInterval;
globalThis.setInterval = (...a) => every(...a).unref();
// The app's timers don't hold the process, so this one does until the last test is over (Node 22 leaves at once otherwise).
const alive = every(() => {}, 1000);
after(() => clearInterval(alive));
globalThis.document = { documentElement: {} };
let onEngine;
export const tell = (kind, payload) => onEngine({ kind, payload });
export const site = {};
const runs = (s) => ({ runs: [{ text: s }] });
const row = (s) => ({ musicResponsiveListItemRenderer: {
  playlistItemData: { videoId: s.id, playlistSetVideoId: s.set },
  flexColumns: [s.title ?? s.id, s.by ?? 'Someone'].map((x) => ({ musicResponsiveListItemFlexColumnRenderer: { text: runs(x) } })),
  fixedColumns: [{ musicResponsiveListItemFixedColumnRenderer: { text: runs(s.time ?? '3:20') } }],
} });
const panel = (s) => ({ playlistPanelVideoRenderer: { videoId: s.id, title: runs(s.title ?? s.id), longBylineText: runs(s.by ?? 'Someone'), lengthText: runs(s.time ?? '3:20'), ...(s.talk && { navigationEndpoint: { watchEndpoint: { videoId: s.id, watchEndpointMusicSupportedConfigs: { watchEndpointMusicConfig: { musicVideoType: 'MUSIC_VIDEO_TYPE_PODCAST_EPISODE' } } } } }) } });
const more = (token) => ({ continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token } } } });
const card = (id, p) => ({ musicTwoRowItemRenderer: { title: runs(p.title ?? id), subtitle: runs(`Playlist • ${p.songs.length} songs`), navigationEndpoint: { browseEndpoint: { browseId: 'VL' + id } } } });
const fail = (status) => { throw Object.assign(new Error('HTTP ' + status), { status }); };

function answer({ ep, body }) {
  site.asked.push(ep === 'browse' ? body.browseId ?? 'more ' + body.continuation : ep);
  if (site.down) fail(500);
  if (ep === 'next') return { playlistPanelRenderer: { contents: (site.radio?.(body.videoId) ?? []).map(panel) } };
  if (ep.startsWith('like/')) return site.failLike ? fail(500) : {};
  if (ep !== 'browse') return {};
  if (body.browseId === 'FEmusic_liked_playlists' || body.continuation?.startsWith('names')) {
    const from = Number(body.continuation?.slice(6) ?? 0);
    const ids = Object.keys(site.lists).filter((x) => x !== 'LM');
    const items = [...ids.slice(from, from + 2).map((id) => card(id, site.lists[id])), ...(from + 2 < ids.length ? [more('names ' + (from + 2))] : [])];
    if (from) return { onResponseReceivedActions: [{ appendContinuationItemsAction: { continuationItems: items } }] };
    return { x: { sectionListRenderer: { contents: [{ gridRenderer: { items: [card('LM', site.lists.LM), ...items] } }] } } };
  }
  const [id, from] = body.continuation ? body.continuation.split(' ') : [body.browseId.slice(2), 0];
  const p = site.lists[id];
  if (!p) fail(404);
  const end = Number(from) + 2;
  const rows = [...p.songs.slice(from, end).map(row), ...(end < p.songs.length ? [more(`${id} ${end}`)] : [])];
  if (body.continuation) return { onResponseReceivedActions: [{ appendContinuationItemsAction: { continuationItems: rows } }] };
  const h = { musicResponsiveHeaderRenderer: { title: runs(id) } };
  return { header: p.own ? { musicEditablePlaylistDetailHeaderRenderer: { header: h } } : h, musicPlaylistShelfRenderer: { contents: rows } };
}
globalThis.window = { __TAURI__: {
  window: { getCurrentWindow: () => ({}) },
  event: { listen: async (name, fn) => { if (name === 'engine') onEngine = (payload) => fn({ payload }); } },
  core: { invoke: async (cmd, { msg } = {}) => {
    if (msg?.op === 'hello') onEngine({ kind: 'ready', payload: { loggedIn: true, player: true, user: 'me' } });
    if (msg?.op === 'load') site.loaded.push(msg.video);
    if (msg?.op !== 'api') return;
    let r;
    try { r = { data: answer(msg) }; } catch (e) { r = { error: e.message, status: e.status }; }
    setImmediate(() => onEngine({ kind: 'reply', payload: { id: msg.id, ...r } }));
  } },
} };

/** A song on the site. */
export const song = (id, title, by, time) => ({ id, set: 'set-' + id, title, by, time });
const fresh = () => Object.assign(site, { asked: [], loaded: [], down: false, failLike: false, radio: null, lists: {
  LM: { songs: [song('l1'), song('l2'), song('l3')] },
  PLa: { own: true, songs: [song('a1'), song('a2'), song('a3'), song('a4'), song('a5')] },
  PLb: { own: true, songs: [song('b1')] },
  PLother: { songs: [song('o1'), song('o2'), song('o3')] },
  PLlast: { own: true, songs: [song('z1')] },
} });
fresh();
beforeEach(fresh);
