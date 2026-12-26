// The "save to playlists" menu and the right-click menus.
import { engine, invoke } from './bridge.js';
import * as A from './api.js';
import { t } from './i18n.js';
import * as L from './library.js';
import * as Pl from './player.js';
import { $, $$, ask, btn, closePopup, cover, esc, icon, popup, toast, toastWhenSeen } from './ui.js';

export const needLogin = () => {
  if (engine.loggedIn) return false;
  toast(t('needLogin'), { label: t('login'), run: () => invoke('engine_login') });
  return true;
};
export const guard = (p) => p.catch((e) => {
  console.error(e);
  toast(e.offline ? t('offline') : t('failedAction'));
  throw e;
});

L.library.addEventListener('repeat', ({ detail }) => toastWhenSeen(t('alreadyIn', detail.song, detail.playlist)));

/** Like in Spotify: the first click saves to Liked songs, a click on the check mark opens the playlists. */
export async function saveClick(song, anchor) {
  if (needLogin()) return;
  if (L.isSaved(song.id)) return saveMenu(song, anchor);
  await guard(L.setLiked(song.id, true));
  toast(t('addedLiked'), { label: t('change'), run: () => saveMenu(song, anchor.isConnected ? anchor : $(`.save[data-song="${CSS.escape(song.id)}"]`)) });
}

export async function saveMenu(song, anchor, at = {}) {
  if (needLogin()) return;
  const was = new Map([['LM', L.library.liked.has(song.id)]]);
  const now = new Map(was);
  let list = null;
  let query = '';
  const p = popup(`<label class="find">${icon('search', 16)}<input aria-label="${t('findPlaylist')}" placeholder="${t('findPlaylist')}"></label>
    <button class="mi" data-new>${icon('plus', 18)}${t('newPlaylist')}</button><div class="opts" role="group" aria-label="${t('addTo')}"></div>
    <div class="end" hidden><button class="big plain" data-cancel>${t('cancel')}</button><button class="big prim" data-done>${t('done')}</button></div>`, { anchor, ...at, cls: 'saver' });
  // Until we know whether a playlist has the song, its row spins but can already be picked.
  const opt = (id, title, image) => {
    const v = now.get(id);
    return `<button class="opt" role="checkbox" aria-checked="${!!v}" data-id="${esc(id)}"${v === undefined ? ' aria-busy="true"' : ''}>${id === 'LM' ? `<span class="cv heart">${icon('heart-fill', 18)}</span>` : cover(image, 36)}<span>${esc(title)}</span>${v === undefined ? '<i class="wait"></i>' : icon(v ? 'circle-check-fill' : 'circle', 20, v ? 'yes' : 'no')}</button>`;
  };
  const draw = () => {
    const box = $('.opts', p);
    const y = box.scrollTop;
    const focused = box.contains(document.activeElement) && document.activeElement.dataset.id;
    const q = query.toLowerCase();
    const shown = [{ id: 'LM', title: t('liked') }, ...(list ?? [])].filter((o) => o.title.toLowerCase().includes(q));
    box.innerHTML = shown.map((o) => opt(o.id, o.title, o.image)).join('') + (list ? (shown.length ? '' : `<p>${t('noPlaylists')}</p>`) : '<div class="wait"></div>');
    box.scrollTop = y;
    if (focused) $(`.opt[data-id="${CSS.escape(focused)}"]`, box)?.focus();
    $('.end', p).hidden = ![...now].some(([k, v]) => v !== was.get(k));
    p.place();
  };
  draw();
  // On a touch screen the keyboard would cover the list.
  if (matchMedia('(any-hover: hover)').matches) $('input', p).focus();
  $('input', p).oninput = (e) => { query = e.target.value; draw(); };
  p.onclick = async (e) => {
    const o = e.target.closest('.opt');
    if (o) {
      const id = o.dataset.id;
      if (now.get(id) && !was.has(id)) now.delete(id);
      else now.set(id, !now.get(id));
      draw();
      $(`.opt[data-id="${CSS.escape(id)}"]`, p)?.focus();
    }
    if (e.target.closest('[data-cancel]')) closePopup();
    if (e.target.closest('[data-new]')) { closePopup(); createPlaylist([song]); }
    if (e.target.closest('[data-done]')) {
      closePopup();
      const changes = [...now].filter(([k, v]) => v !== was.get(k));
      const title = (id) => (id === 'LM' ? t('liked') : list?.find((x) => x.id === id)?.title ?? '');
      const unsay = toast(t('savedChanges'));
      const results = await Promise.allSettled(changes.map(([id, on]) => L.setInPlaylist(id, song, on, title(id))));
      const bad = changes.filter((_, i) => results[i].status === 'rejected');
      if (!bad.length) return;
      console.error(results.find((r) => r.status === 'rejected').reason);
      unsay();
      const missing = bad.filter(([, on]) => on).map(([id]) => title(id));
      toast(missing.length ? t('addFailed', song.title, missing.join('», «')) : t('failedAction'));
    }
  };
  const learn = (o) => {
    if (was.has(o.id) || o.has === undefined) return;
    was.set(o.id, o.has);
    if (!now.has(o.id)) now.set(o.id, o.has);
  };
  try {
    list = await L.options(song.id, (o) => { learn(o); if (p.isConnected) draw(); });
    list.forEach(learn);
  } catch (e) { console.error(e); list = []; toast(t('failed')); }
  if (p.isConnected) draw();
}

export async function createPlaylist(songs = []) {
  if (needLogin()) return;
  const name = await ask({ title: t('newPlaylist'), input: t('playlistName'), value: songs[0]?.title ?? '', ok: t('create') });
  if (!name) return;
  await guard(A.createPlaylist(name, songs.map((s) => s.id)));
  if (songs.length) toast(t('addedTo', name));
  // The new playlist needs a moment to appear in the list.
  setTimeout(L.refreshPlaylists, 1200);
}

export async function dropOn(playlistId, title, song) {
  if (needLogin()) return;
  const unsay = toast(L.isFresh(playlistId, song.id) ? t('alreadyIn', song.title, title) : t('addedTo', title));
  try { await L.setInPlaylist(playlistId, song, true, title); } catch (e) {
    console.error(e);
    unsay();
    toast(t('addFailed', song.title, title));
  }
}

export const linkOf = (o) => 'https://music.youtube.com/' + (o.kind === 'song' ? `watch?v=${o.id}`
  : o.target.type === 'artist' ? `channel/${o.target.id}` : o.target.type === 'album' ? `browse/${o.target.id}` : `playlist?list=${o.target.id}`);
const copy = (o) => navigator.clipboard.writeText(linkOf(o)).then(() => toast(t('linkCopied')));

function menu(items, at) {
  const list = items.filter(Boolean);
  const p = popup(`<div role="menu">${list.map((m, i) => (m === '-' ? '<hr>' : `<button class="mi" role="menuitem" data-m="${i}">${icon(m[0], 18)}${esc(m[1])}</button>`)).join('')}</div>`, at);
  const all = $$('.mi', p);
  all[0]?.focus();
  p.onclick = (e) => {
    const b = e.target.closest('.mi');
    if (b) { closePopup(); list[b.dataset.m][2](); }
  };
  p.onkeydown = (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    all[(all.indexOf(document.activeElement) + step + all.length) % all.length].focus();
  };
}

/** `ctx`: { playlist, queueIndex, go } */
export function songMenu(song, at, ctx) {
  const liked = L.library.liked.has(song.id);
  const pos = at.anchor ? (() => { const r = at.anchor.getBoundingClientRect(); return { x: r.right - 260, y: r.bottom + 6 }; })() : at;
  menu([
    ['list-plus', t('playNext'), () => { Pl.playNext(song); toast(t('queued')); }],
    ['list-music', t('addQueue'), () => { Pl.enqueue([song]); toast(t('queued')); }],
    ['radio', t('songRadio'), () => guard(Pl.playRadio(song))],
    '-',
    ['circle-plus', t('addTo'), () => saveMenu(song, null, pos)],
    [liked ? 'heart-fill' : 'heart', liked ? t('removeLiked') : t('addLiked'), () => needLogin() || guard(L.setLiked(song.id, !liked))],
    ctx.playlist && ['trash-2', t('removeFrom'), async () => { await guard(L.removeRow(ctx.playlist, song)); toast(t('removed')); }],
    ctx.queueIndex !== undefined && ctx.queueIndex !== Pl.player.index && ['x', t('removeQueue'), () => Pl.removeAt(ctx.queueIndex)],
    '-',
    song.artists[0]?.id && ['user-round', t('goArtist'), () => ctx.go('artist', { id: song.artists[0].id })],
    song.album && ['disc-3', t('goAlbum'), () => ctx.go('album', { id: song.album.id })],
    ['copy', t('copyLink'), () => copy(song)],
  ], pos);
}

/** Songs behind a card, for playing or queueing without opening it. */
export async function songsOf(target) {
  if (target.type === 'album') return (await A.album(target.id)).tracks;
  if (/^RD(?!CLAK)/.test(target.id)) return (await A.watch(undefined, target.id)).tracks;
  return A.wholePlaylist(target.id);
}

export function cardMenu(c, at, ctx) {
  const own = c.target.type === 'playlist' && L.library.playlists.find((p) => p.id === c.target.id);
  menu([
    c.kind !== 'artist' && ['play', t('play'), async () => Pl.playSongs(await guard(songsOf(c.target)), 0, c.title)],
    c.kind !== 'artist' && ['list-music', t('addQueue'), async () => { Pl.enqueue(await guard(songsOf(c.target))); toast(t('queued')); }],
    ['copy', t('copyLink'), () => copy(c)],
    own && '-',
    own && ['pencil', t('rename'), () => renamePlaylist(own, ctx)],
    own && ['trash-2', t('remove'), () => removePlaylist(own, ctx)],
  ], at);
}
export async function renamePlaylist(p, ctx) {
  const name = await ask({ title: t('rename'), input: t('playlistName'), value: p.title, ok: t('save') });
  if (!name || name === p.title) return;
  await guard(A.renamePlaylist(p.id, name));
  ctx.changed?.(p.id, name);
  setTimeout(L.refreshPlaylists, 1200);
}
export async function removePlaylist(p, ctx) {
  if (!(await ask({ title: t('removeAsk', p.title), ok: t('remove'), danger: true }))) return;
  await guard(A.deletePlaylist(p.id));
  L.library.playlists = L.library.playlists.filter((x) => x.id !== p.id);
  L.library.dispatchEvent(new Event('change'));
  ctx.deleted?.(p.id);
}
