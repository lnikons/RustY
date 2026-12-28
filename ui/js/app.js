// Starts the app: window frame, router, player bar, "Now playing", mini player and all clicks.
import { engine, hello, invoke, listen, net, send, win } from './bridge.js';
import * as D from './downloads.js';
import * as A from './api.js';
import { guessLang, setLang, t } from './i18n.js';
import * as L from './library.js';
import * as M from './menus.js';
import { markDownloads, pages, playlistChanged } from './pages.js';
import { sized } from './art.js';
import * as Pl from './player.js';
import * as S from './settings.js';
import './smart.js';
import { from, playPage, playTarget, warm } from './start.js';
import * as Th from './theme.js';
import * as U from './update.js';
import { resumeWave, startWave } from './wave.js';
import { $, $$, artists, ask, big, btn, busy, card, closePopup, cover, esc, forget, icon, listOf, markAir, markPlaying, markShuffle, note, quick, recMark, saveBtn, shuffleBtn, skeleton, thing, time, toast } from './ui.js';

const { player, current } = Pl;
const LOGO = '<svg aria-hidden="true" width="24" height="24" viewBox="0 0 22 22"><circle cx="11" cy="11" r="11" fill="var(--acc)"/><path d="M7 8v6M11 5.5v11M15 8v6" stroke="var(--on)" stroke-width="2.2" stroke-linecap="round"/></svg>RustY';

// ---------- router ----------
const trail = [];
let at = -1;
let view = {}; // what the open page returned
let turn = 0;
let failed = false;
const here = () => trail[at] ?? { page: '', args: {} };

export function go(page, args = {}) {
  closeNow();
  const h = here();
  if (h.page === page && JSON.stringify(h.args) === JSON.stringify(args)) return show();
  if (h.page) h.scroll = $('#page').scrollTop;
  trail.splice(at + 1, Infinity, { page, args });
  at = trail.length - 1;
  show();
}
function step(by) {
  if (!trail[at + by]) return;
  here().scroll = $('#page').scrollTop;
  at += by;
  closeNow();
  show(true);
}
async function show(back = false, quiet = false) {
  const h = here();
  const my = ++turn;
  const el = $('#page');
  if (!quiet) { el.innerHTML = skeleton(); el.scrollTop = 0; }
  drawSide();
  $('[data-act=back]').disabled = at <= 0;
  $('[data-act=fwd]').disabled = at >= trail.length - 1;
  failed = false;
  const q = $('#q');
  if (document.activeElement !== q) q.value = h.page === 'search' ? h.args.q ?? '' : '';
  try {
    const v = await pages[h.page](h.args);
    if (my !== turn) return;
    view = v;
    const y = quiet ? el.scrollTop : back ? h.scroll ?? 0 : 0;
    el.innerHTML = v.html;
    el.scrollTop = y;
    mark();
    forget();
    fill();
  } catch (e) {
    if (my !== turn) return;
    console.error(e);
    view = {};
    failed = true;
    el.innerHTML = note(e.offline || !net.online ? t('offline') : t('failed'), big('retry', t('retry'), '', 'prim') + (D.ready().length ? big('downloads', t('downloads'), 'download') : ''));
  }
}
const mark = () => { markPlaying(); markShuffle(view.data?.id); markAir(); };
function fill() {
  const el = $('#page');
  if (view.more && el.scrollHeight - el.scrollTop - el.clientHeight < 900) {
    const before = el.scrollHeight;
    const v = view;
    v.more().then(() => { if (v === view && el.scrollHeight > before) fill(); });
  }
}
/** Opens whatever a card or link points to. */
function open(o) {
  if (o.kind === 'song') return Pl.playRadio(o);
  const g = o.target;
  if (g.type === 'mix') return M.guard(Pl.playMix(g));
  if (g.type === 'browse') return go('browse', { id: g.id, params: g.params, title: o.title });
  if (g.type === 'playlist' && /^RD(?!CLAK|AMPL)/.test(g.id)) return M.guard(Pl.playMix({ type: 'mix', id: g.id }));
  go(g.type, { id: g.id });
}

// ---------- frame ----------
function frame() {
  $('#app').innerHTML = `<header id="bar" data-tauri-drag-region><div class="logo" data-tauri-drag-region>${LOGO}</div>${btn('back', t('back'), 'chevron-left')}${btn('fwd', t('forward'), 'chevron-right')}
    <div class="sbox"><label>${icon('search', 17)}<input id="q" type="text" autocomplete="off" spellcheck="false" aria-label="${t('search')}" placeholder="${t('searchHint')}"><kbd>Ctrl K</kbd></label><div id="sugg" hidden></div></div>
    <div class="gap" data-tauri-drag-region></div><button id="me" data-act="settings" aria-label="${t('account')}" title="${t('account')}"></button>${winButtons()}</header>
    <div id="mid"><nav id="side" aria-label="${t('sections')}"></nav><main id="page" tabindex="-1"></main></div><footer id="player"></footer>`;
  $('#page').addEventListener('scroll', fill, { passive: true });
  bindSearch();
  drawSide();
  drawMe();
  drawPlayer();
}
const winButtons = () => `<div class="wb">${btn('min', t('minimize'), 'minus', 16)}${btn('max', t('maximize'), 'square', 16)}${btn('close', t('close'), 'x', 16, 'x')}</div>`;

function drawSide() {
  if (!$('#side')) return;
  const h = here();
  const nav = (page, ic, label, on) => `<button class="nav${on ? ' on' : ''}" data-act="${page}"${on ? ' aria-current="page"' : ''}>${icon(ic, 20)}${label}</button>`;
  const y = $('#side .pls')?.scrollTop ?? 0;
  $('#side').innerHTML = nav('home', 'house', t('home'), h.page === 'home') + nav('search', 'search', t('search'), h.page === 'search') + nav('library', 'library', t('library'), h.page === 'library' && h.args.tab !== 'downloads')
    + nav('liked', 'heart', t('liked'), h.args.id === 'LM') + nav('downloads', 'download', t('downloads'), h.args.tab === 'downloads')
    + (engine.loggedIn ? `<div class="pt"><span>${t('playlists')}</span>${btn('new-playlist', t('newPlaylist'), 'plus', 18)}</div><div class="pls">${L.library.playlists.map((p) => `<button class="pl${h.args.id === p.id ? ' on' : ''}" data-act="playlist" data-id="${esc(p.id)}" title="${esc(p.title)}">${cover(p.image, 32)}<span>${esc(p.title)}</span></button>`).join('')}</div>`
      : `<div class="pls"></div>${engine.loggedIn === false ? big('login', t('login'), '', 'prim') : ''}`)
    + nav('settings', 'settings', t('settings'), h.page === 'settings');
  $('#side .pls').scrollTop = y;
}
function drawMe() {
  if (!$('#me')) return;
  const a = L.library.account;
  $('#me').innerHTML = a?.image ? `<img src="${esc(sized(a.image, 64))}" alt="">` : icon('user-round', 17);
}

// ---------- search box ----------
function bindSearch() {
  const q = $('#q'), box = $('#sugg');
  let timer, sel = -1;
  const hide = () => { box.hidden = true; sel = -1; };
  const run = (text) => { hide(); q.value = text; q.blur(); if (text.trim()) go('search', { q: text.trim() }); };
  q.oninput = () => {
    clearTimeout(timer);
    const text = q.value.trim();
    if (!text) return hide();
    timer = setTimeout(async () => {
      const list = await A.suggest(text).catch(() => []);
      if (q.value.trim() !== text || document.activeElement !== q) return;
      sel = -1;
      box.innerHTML = list.slice(0, 7).map((s) => `<button class="mi" tabindex="-1">${icon('search', 16)}<span>${esc(s)}</span></button>`).join('');
      box.hidden = !list.length;
    }, 160);
  };
  q.onkeydown = (e) => {
    const list = $$('.mi', box);
    if (e.key === 'Enter') { clearTimeout(timer); run(sel >= 0 ? list[sel].textContent : q.value); }
    if (e.key === 'Escape') { hide(); q.blur(); }
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && list.length) {
      e.preventDefault();
      sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length;
      list.forEach((b, i) => b.classList.toggle('on', i === sel));
    }
  };
  q.onblur = () => setTimeout(hide, 120);
  box.onmousedown = (e) => { const b = e.target.closest('.mi'); if (b) { e.preventDefault(); run(b.textContent); } };
}

// ---------- player ----------
const range = (act, max, value, label) => (max = Number(max) || 0, value = Number(value) || 0, `<input type="range" data-r="${act}" min="0" max="${max}" step="any" value="${value}" aria-label="${label}" style="--p:${max ? (value / max) * 100 : 0}%">`);
const timeline = () => `<div class="tl"><span class="t0">0:00</span>${range('seek', player.duration || 1, Pl.position(), t('seek'))}<span class="t1">${time(player.duration)}</span></div>`;
const controls = () => `<div class="ctl">${shuffleBtn(18)}${btn('prev', t('prev'), 'skip-back')}<button class="pp" data-act="toggle-play" aria-label="${player.playing ? t('pause') : t('play')}">${icon(player.playing ? 'pause-fill' : 'play-fill', 20)}</button>${btn('next', t('next'), 'skip-forward')}${btn('repeat', t('repeat'), player.repeat === 'one' ? 'repeat-1' : 'repeat', 18, player.repeat !== 'off' ? 'act' : '')}</div>`;

function drawPlayer() {
  const s = current();
  const v = S.get('volume');
  $('#player').innerHTML = `<div class="pn">${s ? `<button class="pc" data-act="now" aria-label="${t('openNow')}" title="${t('openNow')}">${cover(s.image, 60)}</button><div class="tt" data-i-now><span class="ti">${esc(s.title)}</span><span class="su">${recMark(s)}${artists(s)}</span></div>${saveBtn(s)}` : ''}</div>
    <div class="pm">${controls()}${timeline()}</div>
    <div class="pr"><span class="adn" hidden>${t('ad')}</span>${btn('lyrics', t('lyrics'), 'mic-vocal', 19)}${btn('queue', t('queue'), 'list-music', 19)}${btn('mini', t('miniPlayer'), 'mini', 19)}${btn('mute', t('volume'), v ? (v < 40 ? 'volume-1' : 'volume-2') : 'volume-x', 19)}${range('volume', 100, v, t('volume'))}</div>`;
  tick();
}
function drawState() {
  for (const c of $$('.ctl')) {
    const inside = c.contains(document.activeElement) ? document.activeElement.dataset.act : null;
    c.outerHTML = controls();
    if (inside) $(`.ctl [data-act="${inside}"]`)?.focus();
  }
  for (const a of $$('.adn')) a.hidden = !player.ad;
  mark();
}
let dragging = false;
function tick() {
  const p = Pl.position();
  for (const r of $$('[data-r=seek]')) {
    if (dragging) break;
    r.max = player.duration || 1;
    r.value = p;
    r.style.setProperty('--p', `${player.duration ? (p / player.duration) * 100 : 0}%`);
    r.disabled = player.ad || !player.duration;
  }
  if (!dragging) for (const e of $$('.t0')) e.textContent = time(p);
  for (const e of $$('.t1')) e.textContent = time(player.duration);
  followLyrics(p);
}

// ---------- now playing ----------
let nowTab = null;
let words = { id: null, data: undefined };
function openNow(tab) {
  if (!current()) return;
  if (nowTab === tab) return;
  nowTab = tab;
  drawNow();
}
function closeNow() {
  if (!nowTab) return;
  nowTab = null;
  $('#now').hidden = true;
  $('#now').innerHTML = '';
}
function drawNow() {
  const s = current();
  if (!nowTab || !s) return;
  const el = $('#now');
  el.hidden = false;
  el.innerHTML = `<header data-tauri-drag-region><button class="link" data-act="now-close">${icon('chevron-down', 22)}${t('collapse')}</button><div class="gap" data-tauri-drag-region></div>${winButtons()}</header>
    <div class="nb"><div class="nl"><img class="art" src="${esc(sized(s.image, 900))}" alt=""><div class="nt"><div class="tt"><h1>${esc(s.title)}</h1><span class="su">${recMark(s)}${artists(s)}${s.album?.name ? ` · <a href="#" data-act="album" data-id="${esc(s.album.id)}">${esc(s.album.name)}</a>` : ''}</span></div>${saveBtn(s)}${btn('menu-now', t('more'), 'ellipsis', 22)}</div><span class="adn"${player.ad ? '' : ' hidden'}>${t('ad')}</span>${timeline()}${controls()}</div>
    <div class="nr"><div class="tabs" role="tablist">${['lyrics', 'queue'].map((k) => `<button role="tab" aria-selected="${nowTab === k}" data-act="now-tab" data-v="${k}">${t(k)}</button>`).join('')}</div><div id="nowbody"></div></div></div>`;
  nowTab === 'queue' ? drawQueue() : drawLyrics();
  tick();
}
function drawQueue() {
  const el = $('#nowbody');
  if (!el || nowTab !== 'queue') return;
  const y = el.dataset.k === 'queue' ? el.scrollTop : null;
  el.dataset.k = 'queue';
  el.innerHTML = player.queue.length ? player.queue.map((s, i) => quick(s, i, `<span class="du">${esc(s.time)}</span>`)).join('') : `<p>${t('emptyQueue')}</p>`;
  $$('.quick', el).forEach((q, i) => { q.dataset.q = i; q.classList.toggle('cur', i === player.index); });
  if (y === null) $('.cur', el)?.scrollIntoView({ block: 'start' });
  else el.scrollTop = y;
}
async function drawLyrics() {
  const s = current();
  const el = $('#nowbody');
  if (words.id !== s.id) {
    words = { id: s.id, data: undefined };
    if (el) el.innerHTML = '<div class="wait"></div>';
    const data = await A.lyrics(s).catch(() => null);
    if (words.id !== s.id) return;
    words.data = data;
  }
  const box = $('#nowbody');
  if (!box || nowTab !== 'lyrics' || words.data === undefined) return;
  const d = words.data;
  box.dataset.k = 'lyrics';
  box.innerHTML = !d ? `<p>${t('noLyrics')}</p>` : (d.lines ? `<div class="lrc">${d.lines.map((l) => `<button data-act="lrc" data-t="${l.time}">${esc(l.text) || '♪'}</button>`).join('')}</div>` : `<div class="lrc plain">${esc(d.plain)}</div>`) + `<small>${d.source}</small>`;
  lastLine = -2;
  tick();
}
let lastLine = -2;
let handScroll = 0;
function followLyrics(p) {
  if (nowTab !== 'lyrics' || !words.data?.lines) return;
  const i = words.data.lines.findLastIndex((l) => l.time <= p + 0.25);
  if (i === lastLine) return;
  lastLine = i;
  const all = $$('#nowbody .lrc button');
  all.forEach((b, n) => { b.className = n === i ? 'on' : n < i ? 'past' : ''; });
  if (Date.now() - handScroll > 4000) (all[i] ?? all[0])?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}

// ---------- mini player ----------
let mini = false;
async function setMini(on) {
  mini = on;
  closeNow();
  $('#app').hidden = on;
  $('#mini').hidden = !on;
  drawMini();
  await invoke('set_mini', { on });
}
function drawMini() {
  if (!mini) return;
  const s = current();
  $('#mini').innerHTML = `${s ? cover(s.image, 128) : ''}<div class="mr"><div class="mh" data-tauri-drag-region><div class="tt" data-tauri-drag-region><span class="ti" data-tauri-drag-region>${esc(s?.title)}</span><span class="su" data-tauri-drag-region>${esc(s?.artists.map((a) => a.name).join(', '))}</span></div>${s ? saveBtn(s) : ''}${btn('mini-off', t('fullWindow'), 'maximize', 17)}</div>${range('seek', player.duration || 1, Pl.position(), t('seek'))}${controls()}</div>`;
  tick();
}

// ---------- welcome ----------
function welcome() {
  const el = $('#welcome');
  el.hidden = false;
  const art = [4, 1, 6, 10, 12, 5, 2, 9, 7, 8, 3, 11].map((n) => `<img src="art/c${n}.svg" alt="">`).join('');
  el.innerHTML = `<div class="wl"><div class="logo" data-tauri-drag-region>${LOGO}</div><div class="wc"><h1>${t('welcome')}</h1><p>${t('welcomeText')}</p>${big('login', t('loginGoogle'), '', 'prim')}${big('guest', t('guest'), '')}</div><small>${t('welcomeNote')}</small></div><div class="wr" aria-hidden="true">${art}</div>${winButtons()}`;
}
function welcomed() { S.set('welcomed', true); $('#welcome').hidden = true; $('#welcome').innerHTML = ''; }

// ---------- clicks ----------
const playFrom = (el) => {
  const song = thing(el);
  if (el.closest('[data-q]')) return Pl.jump(Number(el.closest('[data-q]').dataset.q));
  if (song.id === current()?.id) return Pl.toggle();
  const list = listOf(el);
  const page = view.data;
  if (list && list === page?.songs) M.guard(playPage(page, list.indexOf(song)));
  else if (list) Pl.playSongs(list, Math.max(0, list.indexOf(song)), page?.title ?? '');
  else M.guard(Pl.playRadio(song));
};
const playAll = (shuffle) => M.guard(playPage(view.data, null, { shuffle }));
async function changeSettingsPage() { if (here().page === 'settings') await show(false, true); }

const acts = {
  back: () => step(-1), fwd: () => step(1), retry: () => show(),
  home: () => go('home'), search: () => { go('search', here().page === 'search' ? here().args : {}); $('#q').focus(); }, library: () => go('library'), liked: () => go('playlist', { id: 'LM' }), settings: () => go('settings'),
  playlist: (b) => go('playlist', { id: b.dataset.id }), album: (b) => go('album', { id: b.dataset.id }), artist: (b) => go('artist', { id: b.dataset.id }),
  min: () => win.minimize(), max: () => win.toggleMaximize(), close: () => win.close(),
  'toggle-play': () => Pl.toggle(), next: () => Pl.next(), prev: () => Pl.prev(), shuffle: () => { Pl.cycleShuffle(); if (Pl.shuffleMode() === 'smart') toast(t('smartOn')); }, repeat: () => Pl.cycleRepeat(),
  mute: () => { const v = S.get('volume'); if (v) { acts.vol = v; Pl.setVolume(0); } else Pl.setVolume(acts.vol || 70); },
  now: () => (nowTab ? closeNow() : openNow('lyrics')), lyrics: () => openNow('lyrics'), queue: () => openNow('queue'), 'now-close': closeNow, 'now-tab': (b) => openNow(b.dataset.v),
  lrc: (b) => { handScroll = 0; Pl.seek(Number(b.dataset.t)); },
  mini: () => setMini(true), 'mini-off': () => setMini(false),
  open: (b) => open(thing(b)), more: (b) => { const m = thing(b); open({ kind: m.type, target: m, title: m.title }); },
  wave: (b) => { if (player.wave && current()) Pl.toggle(); else busy($('.ap', b), M.guard(startWave())).catch(() => {}); },
  'row-play': playFrom,
  'card-play': (b) => { const c = thing(b); busy($('.go', b.closest('.card') ?? b) ?? null, c.kind === 'song' || c.target.type === 'mix' ? Promise.resolve(open(c)) : M.guard(playTarget(c.target, c.title))).catch(() => {}); },
  'best-play': async (b) => {
    const c = thing(b);
    if (c.kind === 'song') return M.guard(Pl.playRadio(c));
    if (c.kind !== 'artist') return acts['card-play'](b);
    const a = await M.guard(A.artist(c.target.id));
    M.guard(Pl.playMix(a.play ?? a.radio));
  },
  save: (b) => M.saveClick(b.closest('[data-i]') ? thing(b) : current(), b),
  menu: (b) => itemMenu(b, { anchor: b }), 'menu-now': (b) => M.songMenu(current(), { anchor: b }, { go }),
  'all-play': () => playAll(false), 'all-shuffle': () => playAll(true),
  'artist-play': () => M.guard(Pl.playMix(view.data.play)), 'artist-radio': () => M.guard(Pl.playMix(view.data.radio)),
  follow: async () => { if (M.needLogin()) return; await M.guard(A.subscribe(view.data.channel, !view.data.subscribed)); show(false, true); },
  'save-album': async () => { if (M.needLogin()) return; await M.guard(A.rateList(view.data.listId, !view.data.saved)); show(false, true); },
  rename: () => M.renamePlaylist({ id: view.data.id, title: view.data.title }, { changed: (_, name) => { $('#page h1').textContent = view.data.title = name; } }),
  'delete-playlist': () => M.removePlaylist({ id: view.data.id, title: view.data.title }, { deleted: () => go('library') }),
  'new-playlist': () => M.createPlaylist(),
  'home-chip': (b) => go('home', b.dataset.v ? { params: b.dataset.v } : {}),
  'search-chip': (b) => go('search', { q: here().args.q, params: b.dataset.v, chips: view.chips }),
  'lib-tab': (b) => go('library', { tab: b.dataset.v }),
  login: () => { welcomed(); invoke('engine_login'); }, guest: welcomed,
  logout: () => M.guard(M.signOut()),
  downloads: () => go('library', { tab: 'downloads' }),
  'dl-all': async () => {
    const { data } = view;
    const { done, busy: coming } = D.among(data.songs);
    if (coming) return D.remove(data.songs.filter((s) => D.active(D.stateOf(s.id))).map((s) => s.id));
    if (done && done >= data.songs.filter((s) => !s.unavailable).length) return M.removeDownloads(data.songs.filter((s) => D.stateOf(s.id)).map((s) => s.id), t('dlRemoveListAsk', data.title));
    if (M.cantDownload()) return;
    M.download(data.songs);
    // The part of a long list that the page has not shown yet.
    if (data.next) await M.guard((async () => { let first = true; for await (const songs of from(data)) { if (!first) D.download(songs); first = false; } })());
  },
  'dl-cancel': (b) => D.remove([thing(b).id]), 'dl-retry': (b) => M.download([thing(b)]),
  'dl-cancel-all': () => D.remove(D.unfinished().map((d) => d.id)),
  'dl-remove-all': () => M.removeDownloads(D.ready().map((d) => d.id), t('dlRemoveAllAsk')), engine: () => invoke('engine_show'),
  toggle: async (b) => {
    const k = b.dataset.k, on = b.getAttribute('aria-checked') !== 'true';
    if (k === 'autostart') await M.guard(invoke('set_autostart', { on })); else S.set(k, on);
    b.setAttribute('aria-checked', on);
  },
  accent: (b) => { S.set('accent', b.dataset.v); changeSettingsPage(); },
  theme: async (b) => { await Th.chooseTheme(b.dataset.v); changeSettingsPage(); },
  'theme-delete': async (b) => {
    const name = $('[data-act=theme]', b.parentElement).dataset.v;
    if (!(await ask({ title: t('themeRemoveAsk', name), ok: t('remove'), danger: true }))) return;
    if (S.get('theme') === name) await Th.chooseTheme('');
    await M.guard(invoke('theme_delete', { name }));
    await Th.loadThemes();
    changeSettingsPage();
  },
  'theme-found': async (b) => { const f = view.data.found.find((x) => x.name === b.dataset.v); await addTheme(f.name, f.ini); },
  'theme-import': pickTheme, 'themes-open': () => invoke('themes_open'), 'themes-reload': async () => { await Th.loadThemes(); changeSettingsPage(); },
  'upd-check': () => U.check(true), 'upd-get': () => U.download(), 'upd-install': () => U.install(), 'upd-notes': () => U.notes(),
};

async function addTheme(name, ini, css) {
  try { await invoke('theme_save', { name, ini, css }); } catch (e) { console.error(e); return toast(t('themeBad')); }
  await Th.loadThemes();
  await Th.chooseTheme(name);
  toast(t('themeAdded', name));
  changeSettingsPage();
}
function pickTheme() {
  const f = Object.assign(document.createElement('input'), { type: 'file', webkitdirectory: true });
  f.onchange = async () => {
    const top = [...f.files].filter((x) => x.webkitRelativePath.split('/').length === 2);
    const ini = top.find((x) => x.name.toLowerCase() === 'color.ini');
    if (!ini) return toast(t('themeBad'));
    const css = top.find((x) => x.name.toLowerCase() === 'user.css');
    const style = css && (await css.text());
    // Spicetify's own CSS is written for Spotify's page: take it only if the theme says it is for RustY.
    await addTheme(ini.webkitRelativePath.split('/')[0], await ini.text(), style?.includes('@rusty') ? style : undefined);
  };
  f.click();
}

function itemMenu(el, pos) {
  const o = thing(el);
  if (!o) return;
  if (o.kind === 'song') {
    const q = el.closest('[data-q]');
    const own = view.data?.own && !nowTab && el.closest('.rows.body');
    M.songMenu(o, pos, {
      go, queueIndex: q ? Number(q.dataset.q) : undefined, playlist: own ? view.data.id : undefined,
    });
  } else if (o.target && o.target.type !== 'browse') M.cardMenu(o, pos.anchor ? { x: pos.anchor.getBoundingClientRect().left, y: pos.anchor.getBoundingClientRect().bottom } : pos, { go, changed: () => show(false, true), deleted: () => show(false, true) });
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  if (b.tagName === 'A') e.preventDefault();
  if (!b.disabled) acts[b.dataset.act]?.(b);
});
document.addEventListener('pointerdown', (e) => { const b = e.target.closest?.('.go'); if (b) warm(thing(b)?.target); }, { passive: true });
document.addEventListener('dblclick', (e) => { const r = e.target.closest('[data-song-row]'); if (r && !e.target.closest('button,a')) playFrom(r); });
document.addEventListener('contextmenu', (e) => {
  if (e.target.closest('input')) return;
  e.preventDefault();
  const pl = e.target.closest('.pl');
  const pos = { x: e.clientX, y: e.clientY };
  if (pl) { const p = L.library.playlists.find((x) => x.id === pl.dataset.id); return M.cardMenu({ kind: 'playlist', title: p.title, target: { type: 'playlist', id: p.id } }, pos, { deleted: () => here().args.id === p.id && go('library'), changed: () => here().args.id === p.id && show(false, true) }); }
  if (e.target.closest('.pn,.nl') && current()) return M.songMenu(current(), pos, { go });
  itemMenu(e.target, pos);
});
document.addEventListener('input', (e) => {
  const r = e.target;
  if (r.dataset.r) r.style.setProperty('--p', `${(r.value / r.max) * 100}%`);
  if (r.dataset.r === 'volume') Pl.setVolume(Math.round(r.value));
  if (r.dataset.r === 'seek') { dragging = true; $$('.t0').forEach((x) => (x.textContent = time(r.value))); }
  if (r.dataset.k === 'accentColor') S.set('accentColor', r.value);
});
document.addEventListener('change', async (e) => {
  const r = e.target;
  if (r.dataset.r === 'seek') { dragging = false; Pl.seek(Number(r.value)); }
  if (r.tagName !== 'SELECT') return;
  if (r.dataset.k === 'scheme') { await Th.chooseTheme(S.get('theme'), r.value); return; }
  S.set(r.dataset.k, r.value);
});
document.addEventListener('wheel', (e) => { if (e.target.closest('#nowbody')) handScroll = Date.now(); if (e.target.closest('.pr')) Pl.setVolume(Math.max(0, Math.min(100, S.get('volume') - Math.sign(e.deltaY) * 5))); }, { passive: true });

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') return void (closePopup() || (nowTab && closeNow()));
  if (e.ctrlKey && (e.code === 'KeyK' || e.code === 'KeyF')) { e.preventDefault(); closeNow(); return $('#q').select(); }
  if (['F5', 'F3', 'F7'].includes(e.key) || (e.ctrlKey && ['KeyR', 'KeyP', 'KeyG', 'KeyJ', 'KeyU', 'KeyS'].includes(e.code))) return e.preventDefault();
  if (e.altKey && e.key === 'ArrowLeft') return step(-1);
  if (e.altKey && e.key === 'ArrowRight') return step(1);
  if (e.target.closest('input:not([type=range]),select,textarea,dialog')) return;
  const row = e.target.closest('[data-song-row]');
  if (e.key === 'Enter' && row === e.target) return playFrom(row);
  if (e.code === 'Space' && !e.target.closest('button')) { e.preventDefault(); return Pl.toggle(); }
  if (e.ctrlKey && e.key === 'ArrowRight') { e.preventDefault(); Pl.next(); }
  if (e.ctrlKey && e.key === 'ArrowLeft') { e.preventDefault(); Pl.prev(); }
});

// Drag a song onto a playlist in the sidebar, or reorder the queue.
let dragged = null;
document.addEventListener('dragstart', (e) => {
  const r = e.target.closest?.('[data-song-row]');
  dragged = r && { song: thing(r), q: r.dataset.q };
  if (dragged) e.dataTransfer.setData('text/plain', dragged.song.title);
});
const dropSpot = (e) => dragged && (e.target.closest?.('.pl') ?? (dragged.q !== undefined ? e.target.closest?.('[data-q]') : null));
document.addEventListener('dragover', (e) => { $$('.drop').forEach((x) => x.classList.remove('drop')); const d = dropSpot(e); if (d) { e.preventDefault(); d.classList.add('drop'); } });
document.addEventListener('drop', (e) => {
  e.preventDefault();
  const d = dropSpot(e);
  if (d?.dataset.q !== undefined) Pl.move(Number(dragged.q), Number(d.dataset.q));
  else if (d) M.dropOn(d.dataset.id, d.title, dragged.song);
});
document.addEventListener('dragend', () => { dragged = null; $$('.drop').forEach((x) => x.classList.remove('drop')); });

// ---------- events ----------
player.addEventListener('song', () => {
  const s = current();
  document.title = `${s.title} · RustY`;
  drawPlayer(); drawNow(); drawMini();
  Th.setCover(sized(s.image, 200));
  if (S.get('notify') && !document.hasFocus()) invoke('notify', { title: s.title, body: s.artists.map((a) => a.name).join(', ') });
});
player.addEventListener('state', drawState);
player.addEventListener('queue', drawQueue);
player.addEventListener('time', tick);
player.addEventListener('volume', () => {
  const v = S.get('volume');
  const r = $('[data-r=volume]');
  r.value = v;
  r.style.setProperty('--p', `${v}%`);
  $('[data-act=mute]').innerHTML = icon(v ? (v < 40 ? 'volume-1' : 'volume-2') : 'volume-x', 19);
});
player.addEventListener('cut', () => toast(t('cutList')));
player.addEventListener('unplayable', (e) => toast(t('cantPlay', e.detail.title)));
setInterval(() => player.playing && tick(), 250);

let lastActive = 0;
for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, () => { if (Date.now() - lastActive > 30000) { lastActive = Date.now(); send({ op: 'active' }); } });

L.library.addEventListener('entry', (e) => playlistChanged(view.data, e.detail));
const inDownloads = () => here().page === 'library' && here().args.tab === 'downloads';
D.downloads.addEventListener('list', () => { if (inDownloads()) show(false, true); else markDownloads(view.data); });
player.addEventListener('away', () => toast(t('offlineSong')));
net.addEventListener('change', () => { if (net.online) { if (failed) show(); } else if (D.ready().length) toast(t('offlineNow')); });
L.library.addEventListener('change', drawSide);
let who = null;
engine.addEventListener('ready', async (e) => {
  if (who === e.detail.loggedIn) { if (failed) show(); return; }
  const first = who === null;
  who = e.detail.loggedIn;
  L.library.account = who ? await A.account().catch(() => null) : null;
  if (who) welcomed();
  drawMe();
  drawSide();
  if (!first || failed || (who && ['library', 'playlist', 'settings'].includes(here().page))) show();
  L.loadLibrary();
});

const labels = () => invoke('set_tray_labels', { labels: ['trayOpen', 'trayToggle', 'prev', 'next', 'trayQuit'].map((k) => t(k)) });
S.onSetting((k, v) => {
  if (k === 'toTray') invoke('set_close_to_tray', { on: v });
  if (k === 'lang') { setLang(v); labels(); frame(); show(false); L.refreshPlaylists(); }
});

// ---------- start ----------
setLang(S.get('lang') || guessLang());
Pl.restore();
resumeWave();
await Th.initTheme();
frame();
if (current()) Th.setCover(sized(current().image, 200));
if (!S.get('welcomed')) welcome();
invoke('set_close_to_tray', { on: S.get('toTray') });
labels();
go('home');
document.fonts.ready.then(() => invoke('ui_ready'));
if (S.get('updCheck')) setTimeout(() => U.check(), 4000);
