// Small building blocks shared by every page.
import { t } from './i18n.js';
import { local } from './art.js';
import { net } from './bridge.js';
import * as D from './downloads.js';
import { sized } from './art.js';
import { isSaved, library } from './library.js';
import * as S from './settings.js';
import { player, current, shuffleMode } from './player.js';

export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const time = (s) => {
  s = Math.max(0, Math.floor(s || 0));
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
  return `${h ? h + ':' + String(m).padStart(2, '0') : m}:${String(s % 60).padStart(2, '0')}`;
};
export const icon = (n, size = 20, cls = '') => `<i class="ic ${cls}" style="--s:${size}px;mask-image:url(icons/${n}.svg)"></i>`;

// Objects behind the markup: data-i="12" → the song or card it shows, data-list="13" → the songs of a list.
const things = new Map();
let nextThing = 1;
export const ref = (o) => { things.set(nextThing, o); return nextThing++; };
export const thing = (el) => things.get(Number(el?.closest?.('[data-i]')?.dataset.i));
export function forget() {
  const used = new Set($$('[data-i], [data-list]').flatMap((e) => [Number(e.dataset.i), Number(e.dataset.list)]));
  for (const k of things.keys()) if (!used.has(k)) things.delete(k);
}

export const btn = (act, label, ic, size = 20, cls = '') => `<button class="ib ${cls}" data-act="${act}" aria-label="${esc(label)}" title="${esc(label)}">${icon(ic, size)}</button>`;
/** Off, on and smart look different at a glance: plain, a tinted pill with a dot, and a filled pill with a sparkle. */
export const shuffleBtn = (size) => {
  const m = shuffleMode();
  const label = { off: t('shuffleOff'), on: t('shuffleOn'), smart: t('shuffleSmart') }[m];
  return `<button class="ib sh-${m}" data-act="shuffle" aria-label="${esc(label)}" title="${esc(label)}"${player.wave ? ' disabled' : ''}>${icon(m === 'smart' ? 'shuffle-smart' : 'shuffle', size)}</button>`;
};
/** The "Shuffle" button of the open album or playlist shows whether that very list is playing shuffled. */
export function markShuffle(id) {
  const b = $('#page [data-act=all-shuffle]');
  if (!b) return;
  const on = !!id && player.origin === id && player.shuffle && !player.wave;
  b.classList.toggle('on', on);
  b.setAttribute('aria-pressed', on);
  $('.ic', b).style.maskImage = `url(icons/${on && player.smart ? 'shuffle-smart' : 'shuffle'}.svg)`;
}
export const big = (act, label, ic, cls = '') => `<button class="big ${cls}" data-act="${act}">${ic ? icon(ic, 18) : ''}${esc(label)}</button>`;
export const cover = (url, px, cls = '') => (url ? `<img class="cv ${cls}" src="${esc(sized(url, px * 2))}" alt="" loading="lazy" draggable="false">` : `<span class="cv none ${cls}">${icon('music', Math.min(48, px / 2))}</span>`);
export const artists = (s) => s.artists.filter((a) => a.name).map((a) => (a.id ? `<a href="#" data-act="artist" data-id="${esc(a.id)}">${esc(a.name)}</a>` : esc(a.name))).join(', ');

const saveLabel = (on) => (on ? t('editSaved') : S.get('saveTo') === 'LM' ? t('addLiked') : t('addToNamed', library.playlists.find((p) => p.id === S.get('saveTo'))?.title ?? S.get('saveToTitle')));
export const saveBtn = (s) => {
  const on = isSaved(s.id);
  const label = saveLabel(on);
  return `<button class="ib save${on ? ' on' : ''}" data-act="save" data-song="${esc(s.id)}" aria-label="${esc(label)}" title="${esc(label)}">${icon(on ? 'circle-check-fill' : 'circle-plus', 19)}</button>`;
};
function refreshSaved() {
  const known = new Map();
  for (const b of $$('.save')) {
    const id = b.dataset.song;
    if (!known.has(id)) known.set(id, isSaved(id));
    const on = known.get(id);
    b.title = saveLabel(on);
    b.setAttribute('aria-label', b.title);
    if (on === b.classList.contains('on')) continue;
    b.classList.toggle('on', on);
    b.innerHTML = icon(on ? 'circle-check-fill' : 'circle-plus', 19);
  }
}
library.addEventListener('change', refreshSaved);
S.onSetting((k) => k === 'saveTo' && refreshSaved());

// ---------- downloaded songs ----------
const dlLook = (d) => {
  if (!d) return ['', ''];
  if (d.state === 'done') return ['done', t('dlHere')];
  if (d.state === 'failed') return ['bad', t('dlFailedMark')];
  if (d.state === 'expired') return ['bad', t('dlExpired')];
  if (d.state === 'paused' && !net.online) return ['wait', t('dlNoNet')];
  return d.part ? ['on', t('dlLoading', Math.floor(d.part * 100))] : ['wait', t('dlWaiting')];
};
/** Next to the artist: is the song on this device, or how much of it. */
export const dlMark = (id) => {
  const d = D.stateOf(id);
  const [look, label] = dlLook(d);
  return `<span class="dl ${look}" data-dl="${esc(id)}"${look ? ` role="img" aria-label="${esc(label)}" title="${esc(label)}"` : ''} style="--p:${Math.round((d?.part ?? 0) * 100)}">${look === 'done' ? icon('download', 10) : ''}</span>`;
};
export const dlText = (id) => dlLook(D.stateOf(id))[1];
function refreshDownloads() {
  for (const e of $$('[data-dl]')) {
    const now = dlMark(e.dataset.dl);
    if (e.outerHTML !== now) e.outerHTML = now;
  }
  for (const e of $$('[data-dl-text]')) e.textContent = dlText(e.dataset.dlText);
  markAway();
}
/** Without a connection, songs that are not on this device are dimmed. */
export function markAway() {
  document.body.classList.toggle('offline', !net.online);
  if (!net.online) for (const e of $$('[data-song-row]')) e.classList.toggle('here', D.isHere(e.dataset.songRow));
}
for (const ev of ['list', 'change']) D.downloads.addEventListener(ev, refreshDownloads);
net.addEventListener('change', refreshDownloads);
// A cover that can't come from the network: show the kept one.
document.addEventListener('error', (e) => {
  const own = e.target.tagName === 'IMG' && !e.target.src.startsWith('blob:') && local(e.target.src);
  if (own) e.target.src = own;
}, true);

const playingCls = (s) => (current()?.id === s.id ? ' cur' : '');
export function markPlaying() {
  const id = current()?.id;
  for (const e of $$('[data-song-row]')) e.classList.toggle('cur', e.dataset.songRow === id);
  document.body.classList.toggle('playing', player.playing);
  markAway();
}

/** Numbered row for albums, playlists and artists. */
export const row = (s, i, { album = false, cover: withCover = true } = {}) => `<div class="row${playingCls(s)}${s.unavailable ? ' off' : ''}" tabindex="0" data-i="${ref(s)}" data-n="${i}" data-song-row="${esc(s.id)}" draggable="true">
  <button class="num" data-act="row-play" aria-label="${esc(t('play') + ': ' + s.title)}"><b>${i + 1}</b>${icon('play-fill', 16, 'p')}${icon('volume-2', 18, 'v')}</button>
  ${withCover ? cover(s.image, 40) : ''}
  <div class="tt"><span class="ti">${esc(s.title)}</span><span class="su">${dlMark(s.id)}${artists(s)}</span></div>
  <span class="al">${album && s.album ? `<a href="#" data-act="album" data-id="${esc(s.album.id)}">${esc(s.album.name)}</a>` : ''}</span>
  ${saveBtn(s)}<span class="du">${esc(s.time)}</span>${btn('menu', t('more'), 'ellipsis', 18, 'dots')}</div>`;

/** Tells a song the smart shuffle has added from the user's own. */
export const recMark = (s) => (s?.rec ? `<span class="rec">${icon('sparkle', 12)}${t('recommended')}</span>` : '');

/** The endless stream on the home page: one press and it plays. */
export const air = () => `<button class="air" data-act="wave" aria-label="${esc(t('wavePlay'))}"><span class="dial" aria-hidden="true"><i></i></span><span class="at"><b>${t('wave')}</b><span>${t('waveNote')}</span></span><span class="ap">${icon('play-fill', 24, 'p')}${icon('pause-fill', 24, 'v')}</span></button>`;
export const markAir = () => $('#page .air')?.classList.toggle('on', player.wave && !!current());

/** Compact song for home, search and the queue. */
export const quick = (s, i, extra = '') => `<div class="quick${playingCls(s)}" tabindex="0" data-i="${ref(s)}" data-n="${i}" data-song-row="${esc(s.id)}" draggable="true">
  <button class="qc" data-act="row-play" aria-label="${esc(t('play') + ': ' + s.title)}">${cover(s.image, 46)}${icon('play-fill', 20, 'p')}${icon('volume-2', 20, 'v')}</button>
  <div class="tt"><span class="ti">${esc(s.title)}</span><span class="su">${dlMark(s.id)}${recMark(s)}${artists(s)}${s.album?.name && !extra ? ` · ${esc(s.album.name)}` : ''}</span></div>${saveBtn(s)}${extra || (s.time ? `<span class="du">${esc(s.time)}</span>` : '')}${btn('menu', t('more'), 'ellipsis', 18, 'dots')}</div>`;

export const card = (c) => {
  const song = c.kind === 'song';
  return `<div class="card${c.round || c.kind === 'artist' ? ' round' : ''}" data-i="${ref(c)}"${song ? ` data-song-row="${esc(c.id)}"` : ''}>
  <div class="pic"><button class="open" data-act="open" aria-label="${esc(c.title)}">${cover(c.image, 200)}</button>${c.kind === 'artist' || c.kind === 'browse' ? '' : `<button class="go" data-act="card-play" aria-label="${esc(t('play') + ': ' + c.title)}">${icon('play-fill', 20)}</button>`}</div>
  <a href="#" class="ti" data-act="open" tabindex="-1">${esc(c.title)}</a><span class="su">${song ? artists(c) : esc(c.subtitle)}</span></div>`;
};

/** The pressed play button spins at once, until the song has gone to the player or `job` has failed. */
export function busy(b, job) {
  if (b && !b.classList.contains('busy')) {
    const was = b.innerHTML;
    b.innerHTML = '<i class="wait"></i>';
    b.classList.add('busy');
    const done = () => {
      player.removeEventListener('song', done);
      if (!b.classList.contains('busy')) return;
      b.classList.remove('busy');
      b.innerHTML = was;
    };
    player.addEventListener('song', done);
    Promise.resolve(job).then(done, done);
  }
  return job;
}

export const head = (title, more) => `<div class="sh"><h2>${esc(title)}</h2>${more ? `<button class="link" data-act="more" data-i="${ref(more)}">${t('showAll')}</button>` : ''}</div>`;

/** A shelf from the site: songs become a three-column grid, everything else a scrolling line of cards. */
export function shelf(s, { wrap = false } = {}) {
  const songs = s.items.filter((x) => x.kind === 'song' && !x.card);
  const onlySongs = songs.length === s.items.length;
  const title = s.title ? head(s.title, s.more ? { ...s.more, title: s.title } : null) : '';
  let body;
  if (onlySongs) body = `<div class="${s.list ? 'rows' : 'quicks'}" data-list="${ref(songs)}">${songs.map((x, i) => (s.list ? row(x, i, { album: true }) : quick(x, i))).join('')}</div>`;
  else if (s.loose || (s.list && !wrap)) body = `<div class="mixed">${s.items.map((x, i) => (x.kind === 'song' ? quick(x, i) : line(x))).join('')}</div>`;
  else body = `<div class="${wrap || s.grid ? 'grid' : 'cards'}">${s.items.map(card).join('')}</div>`;
  return `<section class="shelf">${title}${body}</section>`;
}
/** Album, artist or playlist as a row in search results. */
export const line = (x) => `<div class="quick" data-i="${ref(x)}"><button class="qc${x.kind === 'artist' ? ' round' : ''}" data-act="open" aria-label="${esc(x.title)}">${cover(x.image, 46)}</button>
  <div class="tt"><a href="#" class="ti" data-act="open">${esc(x.title)}</a><span class="su">${esc(x.subtitle)}</span></div></div>`;

export const listOf = (el) => things.get(Number(el.closest('[data-list]')?.dataset.list));

export const skeleton = () => `<div class="pad sk" aria-busy="true"><div class="sk1"></div><div class="skq">${'<div></div>'.repeat(12)}</div><div class="sk1"></div><div class="skc">${'<div></div>'.repeat(6)}</div></div>`;
export const note = (msg, action = '') => `<div class="pad note"><p>${esc(msg)}</p>${action}</div>`;

/** Returns a function that takes the message away early. */
export function toast(msg, action) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = `<span>${esc(msg)}</span>${action ? `<button class="link">${esc(action.label)}</button>` : ''}`;
  const gone = () => el.remove();
  if (action) $('button', el).onclick = () => { gone(); action.run(); };
  $('#toasts').append(el);
  while ($('#toasts').children.length > 3) $('#toasts').firstChild.remove();
  setTimeout(gone, action ? 6000 : 3500);
  return gone;
}
let away = document.hidden;
const unseen = [];
export function setAway(on) {
  away = on;
  if (!on) unseen.splice(0).forEach((m) => toast(m));
}
document.addEventListener('visibilitychange', () => setAway(document.hidden));
/** For news that comes by itself: waits until someone looks at the window. */
export const toastWhenSeen = (msg) => (away ? unseen.push(msg) : toast(msg));

/** Dialog with an optional text field. Resolves to the text, `true`, or null when dismissed. */
export function ask({ title, input, value = '', ok, danger }) {
  return new Promise((resolve) => {
    const d = document.createElement('dialog');
    d.innerHTML = `<form method="dialog"><h2>${esc(title)}</h2>${input ? `<input aria-label="${esc(input)}" placeholder="${esc(input)}" value="${esc(value)}" maxlength="150" required autofocus>` : ''}
      <div class="end"><button type="button" class="big plain">${t('cancel')}</button><button class="big ${danger ? 'danger' : 'prim'}" value="ok">${esc(ok)}</button></div></form>`;
    document.body.append(d);
    $('.plain', d).onclick = () => d.close();
    d.onclose = () => {
      const v = d.returnValue === 'ok' ? (input ? $('input', d).value.trim() || null : true) : null;
      d.remove();
      resolve(v);
    };
    d.showModal();
    $('input', d)?.select();
  });
}

/** Opens a floating panel next to a button or at the pointer; closes on Escape or a click elsewhere. */
export function popup(html, { x, y, anchor, cls = '' }) {
  closePopup();
  const layer = $('#layer');
  layer.innerHTML = `<div class="shade" data-close></div><div class="pop ${cls}">${html}</div>`;
  const p = $('.pop', layer);
  const from = document.activeElement;
  const place = () => {
    const r = p.getBoundingClientRect();
    let [px, py] = [x, y];
    if (anchor) {
      const a = anchor.getBoundingClientRect();
      px = a.right - r.width;
      py = a.bottom + 6;
      if (py + r.height > innerHeight - 8) py = a.top - r.height - 6;
    }
    p.style.left = `${Math.max(8, Math.min(px, innerWidth - r.width - 8))}px`;
    p.style.top = `${Math.max(8, Math.min(py, innerHeight - r.height - 8))}px`;
  };
  place();
  layer.onmousedown = (e) => e.target.dataset.close !== undefined && closePopup();
  layer.oncontextmenu = (e) => { e.preventDefault(); if (e.target.dataset.close !== undefined) closePopup(); };
  layer._back = () => from?.isConnected && from.focus({ preventScroll: true });
  return Object.assign(p, { place });
}
export function closePopup() {
  const layer = $('#layer');
  if (!layer.firstChild) return false;
  layer.replaceChildren();
  layer._back?.();
  return true;
}
