// The phone's shell: router, bottom bar, mini player, "Now playing", sheets and what Android needs to know.
// Pages, player, library and menus are shared with the Windows app (see /ui/js).
import './words.js';
import { engine, hello, invoke, listen, net, send, setOnline } from './bridge.js';
import * as D from './downloads.js';
import * as A from './api.js';
import { getLang, guessLang, LANGS, setLang, t } from './i18n.js';
import * as L from './library.js';
import * as M from './menus.js';
import { markDownloads, pages, playlistChanged } from './pages.js';
import { sized } from './art.js';
import * as Pl from './player.js';
import * as S from './settings.js';
import './smart.js';
import { from as partsFrom, playPage, playTarget, warm } from './start.js';
import * as Th from './theme.js';
import * as U from './update.js';
import { resumeWave, startWave } from './wave.js';
import { gestures } from './gestures.js';
import { settingsPage } from './phone-settings.js';
import { $, $$, artists, ask, big, btn, busy, closePopup, cover, esc, forget, icon, listOf, markAir, markPlaying, markShuffle, note, quick, recMark, saveBtn, setAway, shuffleBtn, skeleton, thing, time, toast } from './ui.js';

const { player, current } = Pl;
const LOGO = '<svg aria-hidden="true" width="26" height="26" viewBox="0 0 22 22"><circle cx="11" cy="11" r="11" fill="var(--acc)"/><path d="M7 8v6M11 5.5v11M15 8v6" stroke="var(--on)" stroke-width="2.2" stroke-linecap="round"/></svg>RustY';
pages.settings = settingsPage;

const recall = (key, fallback) => { try { return JSON.parse(localStorage[key]) ?? fallback; } catch { return fallback; } };
const store = (key, value) => { try { localStorage[key] = JSON.stringify(value); } catch { /* storage full */ } };

// ---------- router ----------
const trail = [];
let at = -1;
let view = {};
let turn = 0;
let failed = false;
let visible = true;
const here = () => trail[at] ?? { page: '', args: {} };

function go(page, args = {}) {
  closeNow();
  const h = here();
  if (h.page === page && JSON.stringify(h.args) === JSON.stringify(args)) return show();
  if (h.page) h.scroll = $('#page').scrollTop;
  trail.splice(at + 1, Infinity, { page, args });
  at = trail.length - 1;
  show();
}
/** The bottom bar: "Back" from a section leads to Home, and from Home to the home screen. */
function tab(page) {
  closeNow();
  if (here().page === page && at === (page === 'home' ? 0 : 1)) {
    if (page === 'search') return $('#q').focus();
    return $('#page').scrollTo({ top: 0, behavior: 'smooth' });
  }
  trail.splice(0, Infinity, { page: 'home', args: {} });
  if (page !== 'home') trail.push({ page, args: {} });
  at = trail.length - 1;
  show();
  if (page === 'search') $('#q').focus(); // right in the tap: later the keyboard would not open
}
async function show(back = false, quiet = false) {
  const h = here();
  const my = ++turn;
  const el = $('#page');
  if (!quiet) { el.innerHTML = skeleton(); el.scrollTop = 0; }
  drawTop();
  drawTabs();
  syncBack();
  failed = false;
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
  $('#top').classList.toggle('over', el.scrollTop > 4);
  if (view.more && el.scrollHeight - el.scrollTop - el.clientHeight < 1200) {
    const before = el.scrollHeight;
    const v = view;
    v.more().then(() => { if (v === view && el.scrollHeight > before) fill(); });
  }
}
function open(o) {
  if (o.kind === 'song') return play(() => Pl.playRadio(o));
  const g = o.target;
  if (g.type === 'mix') return play(() => Pl.playMix(g), o);
  if (g.type === 'browse') return go('browse', { id: g.id, params: g.params, title: o.title });
  if (g.type === 'playlist' && /^RD(?!CLAK|AMPL)/.test(g.id)) return play(() => Pl.playMix({ type: 'mix', id: g.id }), o);
  go(g.type, { id: g.id });
}

// ---------- the "Back" gesture ----------
const isOpen = () => !!$('dialog[open]') || !!$('#layer').firstChild || !$('#sugg').hidden || !!nowTab;
let told = null;
function syncBack() {
  const on = isOpen() || at > 0;
  if (on !== told) { told = on; invoke('can_back', { on }); }
}
function goBack() {
  const d = $('dialog[open]');
  if (d) d.close();
  else if (closePopup()) { /* closed */ } else if (!$('#sugg').hidden && !(here().page === 'search' && !here().args.q && at > 0)) hideSugg();
  else if (nowTab && nowTab !== 'player') openNow('player');
  else if (nowTab) closeNow();
  else if (at > 0) { hideSugg(); at--; trail.length = at + 1; show(true); }
  syncBack();
}

// ---------- frame ----------
function drawTop() {
  const h = here();
  const me = `<button id="me" data-act="settings" aria-label="${t('settings')}"></button>`;
  const back = at > (['search', 'library'].includes(h.page) ? 1 : 0) ? btn('back', t('back'), 'chevron-left', 26) : '';
  if (h.page === 'search') {
    if ($('#q') && !!$('#top [data-act=back]') === !!back) { if (document.activeElement !== $('#q')) $('#q').value = h.args.q ?? ''; } else {
      $('#top').innerHTML = `${back}<label class="find">${icon('search', 18)}<input id="q" type="search" enterkeyhint="search" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="${t('search')}" placeholder="${t('searchHint')}" value="${esc(h.args.q)}">${btn('clear-q', t('clear'), 'x', 18)}</label>${me}`;
      bindSearch();
    }
  } else $('#top').innerHTML = h.page === 'home' ? `<div class="logo">${LOGO}</div><div class="gap"></div>${me}` : `${back}<div class="gap"></div>${h.page === 'settings' ? '' : me}`;
  drawMe();
}
function drawMe() {
  const el = $('#me');
  if (!el) return;
  const a = L.library.account;
  el.innerHTML = a?.image ? `<img src="${esc(sized(a.image, 96))}" alt="">` : icon('user-round', 20);
}
function drawTabs() {
  const p = here().page;
  const root = ['search', 'library'].includes(trail[1]?.page) ? trail[1].page : 'home';
  $('#tabs').innerHTML = [['home', 'house'], ['search', 'search'], ['library', 'library']].map(([k, ic]) => `<button data-act="tab" data-v="${k}"${(p === k || root === k) && p !== 'settings' ? ' class="on" aria-current="page"' : ''}>${icon(ic, 22)}<span>${t(k)}</span></button>`).join('');
}

// ---------- search ----------
const hideSugg = () => { $('#sugg').hidden = true; $('#q')?.blur(); syncBack(); };
function runSearch(text) {
  text = text.trim();
  $('#q').value = text;
  hideSugg();
  if (!text) return;
  store('searches', [text, ...recall('searches', []).filter((x) => x !== text)].slice(0, 10));
  // A new search replaces the old one, so "Back" doesn't walk through every try.
  if (here().page === 'search') { trail[at] = { page: 'search', args: { q: text } }; show(); } else go('search', { q: text });
}
function bindSearch() {
  const q = $('#q'), box = $('#sugg');
  let timer;
  const list = (title, items, ic) => {
    box.innerHTML = (title && items.length ? `<div class="sh"><h3>${title}</h3><button class="link" data-act="clear-searches">${t('clear')}</button></div>` : '') + items.map((s) => `<button class="mi" data-act="suggest">${icon(ic, 19)}<span>${esc(s)}</span></button>`).join('');
    box.hidden = !items.length;
    syncBack();
  };
  const update = () => {
    clearTimeout(timer);
    const text = q.value.trim();
    if (!text) return list(t('recentSearch'), recall('searches', []), 'clock');
    timer = setTimeout(async () => {
      const found = await A.suggest(text).catch(() => []);
      if (q.value.trim() === text && document.activeElement === q) list('', found.slice(0, 8), 'search');
    }, 180);
  };
  q.oninput = update;
  q.onfocus = update;
  q.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(timer); runSearch(q.value); } };
}

// ---------- mini player ----------
let coming = null; // the card just pressed, until its first song is known
function drawDock() {
  if (coming) {
    $('#dock').hidden = false;
    $('#dock').innerHTML = `<div class="pn">${coming.target?.id === 'LM' ? `<span class="cv heart">${icon('heart-fill', 20)}</span>` : cover(coming.image, 46)}<div class="tt"><span class="ti">${esc(coming.title)}</span><span class="su">${t('starting')}</span></div></div><span class="ib"><i class="wait"></i></span>`;
    return;
  }
  const s = current();
  $('#dock').hidden = !s;
  if (!s) return;
  $('#dock').innerHTML = `<div class="pn" data-act="now" role="button" aria-label="${t('openNow')}">${cover(s.image, 46)}<div class="tt"><span class="ti">${esc(s.title)}</span><span class="su">${recMark(s)}${esc(s.artists.map((a) => a.name).join(', '))}</span></div></div><button class="skip" data-act="skip-ad" aria-label="${t('skipAd')}" hidden>${t('skip')}</button>${saveBtn(s)}<button class="ib play" data-act="toggle-play"></button>${btn('next', t('next'), 'skip-forward', 22)}<i class="bar"></i>`;
  drawState();
}
function playIcon(size) {
  return player.loading && !player.ad ? '<i class="wait"></i>' : icon(player.playing ? 'pause-fill' : 'play-fill', size);
}

// ---------- now playing ----------
let nowTab = null; // 'player', 'lyrics' or 'queue'
let words = { id: null, data: undefined };
const range = (max, value) => `<input type="range" data-r="seek" min="0" max="${Number(max) || 1}" step="any" value="${Number(value) || 0}" aria-label="${t('seek')}">`;
const controls = () => `<div class="ctl">${shuffleBtn(22)}${btn('prev', t('prev'), 'skip-back', 30)}<button class="pp" data-act="toggle-play" aria-label="${player.playing ? t('pause') : t('play')}">${playIcon(30)}</button>${btn('next', t('next'), 'skip-forward', 30)}${btn('repeat', t('repeat'), player.repeat === 'one' ? 'repeat-1' : 'repeat', 22, player.repeat !== 'off' ? 'act' : '')}</div>`;

function openNow(which) {
  if (!current()) return;
  nowTab = which;
  drawNow();
  syncBack();
}
function closeNow() {
  if (!nowTab) return;
  nowTab = null;
  $('#now').hidden = true;
  $('#now').innerHTML = '';
  syncBack();
}
function drawNow() {
  const s = current();
  if (!nowTab || !s) return;
  const el = $('#now');
  const was = !el.hidden;
  el.hidden = false;
  el.className = `${nowTab === 'player' ? 'full' : 'panel'}${was ? ' still' : ''}`;
  const title = `<div class="nt"><div class="tt"><h1>${esc(s.title)}</h1><span class="su">${recMark(s)}${artists(s)}</span></div>${saveBtn(s)}</div>`;
  el.innerHTML = `<header>${btn('now-close', t('collapse'), 'chevron-down', 26)}<span class="from">${esc(player.source && player.source !== player.queue[0].title ? player.source : t('nowPlaying'))}</span>${btn('menu-now', t('more'), 'ellipsis', 24)}</header>
    <div class="nb"><div class="nl">${s.image ? `<img class="art" src="${esc(sized(s.image, 720))}" alt="" draggable="false">` : `<span class="art none">${icon('music', 96)}</span>`}${title}</div>
    ${nowTab === 'player' ? '' : '<div id="nowbody"></div>'}
    <div class="nc"><div class="adr"><span class="adn" hidden>${t('ad')}</span><button class="skip" data-act="skip-ad" hidden>${t('skipAd')}</button></div><div class="tl">${range(player.duration, Pl.position())}<span class="t0">0:00</span><span class="t1">${time(player.duration)}</span></div>${controls()}
    <div class="more">${['lyrics', 'queue'].map((k) => `<button class="ib${nowTab === k ? ' on' : ''}" data-act="now-tab" data-v="${k}" aria-pressed="${nowTab === k}">${icon(k === 'lyrics' ? 'mic-vocal' : 'list-music', 20)}<span>${t(k)}</span></button>`).join('')}</div></div></div>`;
  if (nowTab === 'queue') drawQueue(); else if (nowTab === 'lyrics') drawLyrics();
  drawState();
}
function drawQueue() {
  const el = $('#nowbody');
  if (!el || nowTab !== 'queue') return;
  const y = el.dataset.k === 'queue' ? el.scrollTop : null;
  el.dataset.k = 'queue';
  el.innerHTML = player.queue.map((s, i) => quick(s, i, `<span class="grip" aria-label="${t('drag')}">${icon('grip', 20)}</span>`)).join('');
  $$('.quick', el).forEach((q, i) => { q.dataset.q = i; q.classList.toggle('cur', i === player.index); });
  if (y === null) { const c = $('.cur', el); if (c) el.scrollTop = c.offsetTop - 14; } else el.scrollTop = y;
}
async function drawLyrics() {
  const s = current();
  if (words.id !== s.id) {
    words = { id: s.id, data: undefined };
    $('#nowbody').innerHTML = '<div class="wait"></div>';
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
  if (Date.now() - handScroll > 4000) (all[i] ?? all[0])?.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

function drawState() {
  for (const b of $$('[data-act=toggle-play]')) {
    b.innerHTML = playIcon(b.classList.contains('pp') ? 30 : 26);
    b.setAttribute('aria-label', player.playing ? t('pause') : t('play'));
  }
  const sh = $('.ctl [data-act=shuffle]');
  if (sh) sh.outerHTML = shuffleBtn(22);
  const r = $('.ctl [data-act=repeat]');
  if (r) { r.classList.toggle('act', player.repeat !== 'off'); r.innerHTML = icon(player.repeat === 'one' ? 'repeat-1' : 'repeat', 22); }
  for (const a of $$('.adn')) a.hidden = !player.ad;
  for (const b of $$('.skip')) b.hidden = !(player.ad && canSkip);
  mark();
  tick();
}
// YouTube decides when an ad may be skipped and takes the press only on its own page: RustY opens it.
let canSkip = false;
engine.addEventListener('skip', (e) => { canSkip = !!e.detail?.on; drawState(); });
let dragging = false;
function tick() {
  if (!visible) return;
  const p = Pl.position();
  const part = player.duration ? (p / player.duration) * 100 : 0;
  $('#dock .bar')?.style.setProperty('--p', `${part}%`);
  const r = $('[data-r=seek]');
  if (r && !dragging) {
    r.max = player.duration || 1;
    r.value = p;
    r.style.setProperty('--p', `${part}%`);
    r.disabled = player.ad || !player.duration;
    $('.t0').textContent = time(p);
    $('.t1').textContent = time(player.duration);
  }
  followLyrics(p);
}

// ---------- welcome ----------
function welcome() {
  const el = $('#welcome');
  el.hidden = false;
  const art = [4, 1, 6, 10, 12, 5, 2, 9, 7].map((n) => `<img src="art/c${n}.svg" alt="">`).join('');
  el.innerHTML = `<div class="wr" aria-hidden="true">${art}</div><div class="wc"><div class="logo">${LOGO}</div><h1>${t('welcome')}</h1><p>${t('welcomeText')}</p>${big('login', t('loginGoogle'), '', 'prim')}${big('guest', t('guest'), '')}<small>${t('welcomeNote')}</small></div>`;
}
function welcomed() { S.set('welcomed', true); $('#welcome').hidden = true; $('#welcome').innerHTML = ''; tellBars(); }

// ---------- what was played recently, for the widgets ----------
let from = null; // the album or playlist the queue came from
const plain = (o) => ({ kind: o.kind, id: o.id, title: o.title, image: o.image, artists: o.artists, album: o.album, time: o.time, duration: o.duration, target: o.target, round: o.round });
const keyOf = (o) => (o.kind === 'song' ? o.id : o.target?.id);
const tileOf = (o) => ({ title: o.title, image: o.image ?? '', round: o.kind === 'artist' || !!o.round, heart: o.target?.id === 'LM', o: plain(o) });
function remember(o) {
  const old = recall('recent', []);
  if (old[0] && keyOf(old[0]) === keyOf(o)) return;
  store('recent', [plain(o), ...old.filter((x) => keyOf(x) !== keyOf(o))].slice(0, 20));
  tellTiles();
}
/** `origin` is the card behind the songs, if any. */
async function play(run, origin = null) {
  from = origin;
  wantsPause = false;
  if (origin) { coming = origin; drawDock(); }
  try { await run(); } catch (e) { from = null; M.guard(Promise.reject(e)).catch(() => {}); }
  if (origin && coming === origin) { coming = null; drawDock(); }
}

// ---------- what Android shows: notification, lock screen, widgets ----------
let sent = '';
let sentAt = { time: 0, at: 0, playing: false };
function tellNow() {
  const s = current();
  const p = Pl.position();
  const n = {
    id: s?.id ?? '', title: s?.title ?? '', artist: s?.artists.map((a) => a.name).join(', ') ?? '', image: s?.image ?? '',
    playing: player.playing && (!player.loading || player.ad), loading: player.loading && !player.ad, ad: player.ad, liked: !!s && L.library.liked.has(s.id),
    duration: player.duration, next: player.index + 1 < player.queue.length, loggedIn: engine.loggedIn, lang: getLang(),
  };
  const key = JSON.stringify(n);
  // Android counts the seconds by itself: tell it only when its guess would be wrong.
  const guess = sentAt.time + (sentAt.playing ? (performance.now() - sentAt.at) / 1000 : 0);
  if (key === sent && Math.abs(guess - p) < 1.5) return;
  sent = key;
  sentAt = { time: p, at: performance.now(), playing: n.playing };
  invoke('now', { ...n, time: p });
}
const lists = () => (engine.loggedIn ? [{ kind: 'playlist', title: t('liked'), image: '', target: { type: 'playlist', id: 'LM' } }, ...L.library.playlists.map((p) => ({ kind: 'playlist', title: p.title, image: p.image, target: { type: 'playlist', id: p.id } }))] : []);
let tilesSent = '';
function tellTiles() {
  // Until the library is read, keep the playlists the widget already has.
  if (engine.loggedIn && !L.library.loaded) return;
  if (engine.loggedIn === null) return;
  const v = { recent: recall('recent', []).slice(0, 10).map(tileOf), shelf: lists().slice(0, 10).map(tileOf) };
  const key = JSON.stringify(v);
  if (key !== tilesSent) { tilesSent = key; invoke('tiles', v); }
}
const tellBars = () => invoke('bars', { dark: !$('#welcome').hidden || document.documentElement.dataset.mode !== 'light' });
new MutationObserver(tellBars).observe(document.documentElement, { attributeFilter: ['data-mode'] });

let saved = 0;
function keepPlace() {
  if (Date.now() - saved < 4000 && player.playing) return;
  saved = Date.now();
  const s = current();
  if (s) store('place', { id: s.id, time: Math.floor(Pl.position()), duration: player.duration, from });
}

// ---------- connection ----------
let wantsPause = false; // the user paused: a returning connection must not start the music again
let cut = false; // the music stopped, or is about to, because the connection went away
let good = { time: 0, at: 0 }; // last moment the song really moved
let loadingSince = 0;
const reload = () => { const s = current(); if (s) { loadingSince = Date.now(); send({ op: 'load', video: s.id, start: Math.max(0, good.id === s.id ? good.time : player.time) }); } };
player.addEventListener('time', () => { if (player.playing && !player.loading && !player.ad && player.time !== good.time) good = { id: current()?.id, time: player.time, at: Date.now() }; });
function network(on) {
  if (!on) { cut ||= player.playing || player.loading; return; }
  if (failed) show();
  if (!cut && !player.playing) return;
  const song = current();
  const check = () => {
    if (wantsPause || !net.online || current() !== song || Date.now() - good.at < 2500 || (player.ad && player.playing)) return;
    reload();
  };
  setTimeout(check, 3000);
  setTimeout(() => { check(); cut = false; }, 9000);
}
// A song that never starts: try once more, then say so instead of spinning forever.
setInterval(() => {
  if (!player.loading || player.ad) { loadingSince = 0; return; }
  loadingSince ||= Date.now();
  const s = (Date.now() - loadingSince) / 1000;
  if (s > 20 && !player.retried && net.online && engine.player) { player.retried = true; send({ op: 'load', video: current().id, start: player.time }); }
  if (s > 45) { giveUp(); toast(t('stuck')); invoke('needs_app'); }
}, 1000);
function giveUp() {
  Object.assign(player, { playing: false, loading: false, retried: false });
  loadingSince = 0;
  send({ op: 'pause' });
  player.dispatchEvent(new Event('state'));
}

// ---------- taps ----------
const playFrom = (el) => {
  const song = thing(el);
  if (!song || song.unavailable) return;
  if (el.closest('[data-q]')) return Pl.jump(Number(el.closest('[data-q]').dataset.q));
  if (song.id === current()?.id) return toggle();
  const list = listOf(el);
  if (!list) return play(() => Pl.playRadio(song));
  const inPage = view.data?.kind && el.closest('.rows.body');
  if (list === view.data?.songs) return play(() => playPage(view.data, list.indexOf(song)), pageCard());
  play(() => Pl.playSongs(list, Math.max(0, list.indexOf(song)), inPage ? view.data.title : ''), inPage ? pageCard() : null);
};
const pageCard = () => (view.data.kind === 'downloads' ? null : { kind: view.data.kind, title: view.data.title, image: view.data.image, target: { type: view.data.kind, id: view.data.id } });
const playAll = (shuffle) => play(() => playPage(view.data, null, { shuffle }), pageCard());
const playCard = (c) => play(() => playTarget(c.target, c.title), c);
function toggle(on) {
  if (on !== undefined && on === player.playing) return tellNow();
  wantsPause = player.playing;
  if (wantsPause) cut = false;
  Pl.toggle();
}
const refreshSettings = () => { if (here().page === 'settings') return show(false, true); };

const acts = {
  back: goBack, retry: () => show(), tab: (b) => tab(b.dataset.v), settings: () => go('settings'),
  playlist: (b) => go('playlist', { id: b.dataset.id }), album: (b) => go('album', { id: b.dataset.id }), artist: (b) => go('artist', { id: b.dataset.id }),
  'clear-q': () => { $('#q').value = ''; $('#q').focus(); $('#q').oninput(); },
  'clear-searches': () => { store('searches', []); $('#sugg').hidden = true; syncBack(); },
  suggest: (b) => runSearch(b.textContent),
  'toggle-play': () => toggle(), next: () => Pl.next(), prev: () => Pl.prev(), shuffle: () => { Pl.cycleShuffle(); if (Pl.shuffleMode() === 'smart') toast(t('smartOn')); }, repeat: () => Pl.cycleRepeat(),
  now: () => openNow('player'), 'now-close': () => (nowTab === 'player' ? closeNow() : openNow('player')), 'now-tab': (b) => openNow(nowTab === b.dataset.v ? 'player' : b.dataset.v),
  lrc: (b) => { handScroll = 0; Pl.seek(Number(b.dataset.t)); },
  open: (b) => open(thing(b)), more: (b) => { const m = thing(b); open({ kind: m.type, target: m, title: m.title }); },
  wave: (b) => { if (player.wave && current()) toggle(); else busy($('.ap', b), play(startWave)); },
  'row-play': playFrom,
  'card-play': (b) => { const c = thing(b); busy($('.go', b.closest('.card') ?? b) ?? null, c.kind === 'song' || c.target.type === 'mix' ? open(c) : playCard(c)); },
  'best-play': async (b) => {
    const c = thing(b);
    if (c.kind !== 'artist') return acts['card-play'](b);
    play(async () => { const a = await A.artist(c.target.id); await Pl.playMix(a.play ?? a.radio); });
  },
  save: (b) => M.saveClick(b.closest('#dock, .nl') ? current() : thing(b), b),
  'skip-ad': () => invoke('ad_skip'),
  menu: (b) => itemMenu(b), 'menu-now': () => songSheet(current(), {}),
  'all-play': () => playAll(false), 'all-shuffle': () => playAll(true),
  'artist-play': () => play(() => Pl.playMix(view.data.play)), 'artist-radio': () => play(() => Pl.playMix(view.data.radio)),
  follow: async () => { if (M.needLogin()) return; await M.guard(A.subscribe(view.data.channel, !view.data.subscribed)); show(false, true); },
  'save-album': async () => { if (M.needLogin()) return; await M.guard(A.rateList(view.data.listId, !view.data.saved)); show(false, true); },
  rename: () => M.renamePlaylist({ id: view.data.id, title: view.data.title }, { changed: (_, name) => { $('#page h1').textContent = view.data.title = name; } }),
  'delete-playlist': () => M.removePlaylist({ id: view.data.id, title: view.data.title }, { deleted: () => tab('library') }),
  'new-playlist': () => M.createPlaylist(),
  'home-chip': (b) => { trail[at] = { page: 'home', args: b.dataset.v ? { params: b.dataset.v } : {} }; show(); },
  'search-chip': (b) => { trail[at] = { page: 'search', args: { q: here().args.q, params: b.dataset.v, chips: view.chips } }; show(); },
  'lib-tab': (b) => { trail[at] = { page: 'library', args: { tab: b.dataset.v } }; show(); },
  login: () => { welcomed(); invoke('engine_login'); }, guest: welcomed,
  logout: () => M.guard(M.signOut()),
  downloads: () => { tab('library'); acts['lib-tab']({ dataset: { v: 'downloads' } }); },
  'dl-all': async () => {
    const { data } = view;
    const { done, busy: coming } = D.among(data.songs);
    if (coming) return D.remove(data.songs.filter((s) => D.active(D.stateOf(s.id))).map((s) => s.id));
    if (done && done >= data.songs.filter((s) => !s.unavailable).length) return M.removeDownloads(data.songs.filter((s) => D.stateOf(s.id)).map((s) => s.id), t('dlRemoveListAsk', data.title));
    if (M.cantDownload()) return;
    M.download(data.songs);
    // The part of a long list that the page has not shown yet.
    if (data.next) await M.guard((async () => { let first = true; for await (const songs of partsFrom(data)) { if (!first) D.download(songs); first = false; } })());
  },
  'dl-cancel': (b) => D.remove([thing(b).id]), 'dl-retry': (b) => M.download([thing(b)]),
  'dl-cancel-all': () => D.remove(D.unfinished().map((d) => d.id)),
  'dl-remove-all': () => M.removeDownloads(D.ready().map((d) => d.id), t('dlRemoveAllAsk')), engine: () => invoke('engine_show'),
  share: () => { const o = sheetFor; closePopup(); invoke('share', { text: M.linkOf(o) }); },
  toggle: (b) => { const on = b.getAttribute('aria-checked') !== 'true'; S.set(b.dataset.k, on); b.setAttribute('aria-checked', on); },
  accent: (b) => { S.set('accent', b.dataset.v); refreshSettings(); },
  theme: async (b) => { await Th.chooseTheme(b.dataset.v); refreshSettings(); },
  'theme-delete': async (b) => {
    const name = $('[data-act=theme]', b.parentElement).dataset.v;
    if (!(await ask({ title: t('themeRemoveAsk', name), ok: t('remove'), danger: true }))) return;
    if (S.get('theme') === name) await Th.chooseTheme('');
    await M.guard(invoke('theme_delete', { name }));
    await Th.loadThemes();
    refreshSettings();
  },
  'theme-import': async () => {
    const f = await M.guard(invoke('theme_pick'));
    if (!f) return;
    if (!f.name) return toast(t('themeBad'));
    // Spicetify's own CSS is written for Spotify's page: take it only if the theme says it is for RustY.
    try { await invoke('theme_save', { name: f.name, ini: f.ini, css: f.css?.includes('@rusty') ? f.css : null }); } catch (e) { console.error(e); return toast(t('themeBad')); }
    await Th.loadThemes();
    await Th.chooseTheme(f.name);
    toast(t('themeAdded', f.name));
    refreshSettings();
  },
  widget: async (b) => { if (!(await invoke('widget_pin', { name: b.dataset.v }))) toast(t('widgetNo')); },
  battery: () => invoke('battery_ask'), 'app-info': () => invoke('app_settings'),
  'upd-check': () => U.check(true), 'upd-get': () => U.download(), 'upd-install': () => U.install(), 'upd-notes': () => U.notes(),
};

// ---------- sheets ----------
let sheetFor = null;
const ctx = (extra) => ({ go, ...extra });
/** The shared menu, as a sheet from the bottom with the song or playlist on top. */
function withHead(o, openMenu) {
  sheetFor = o;
  openMenu();
  const p = $('#layer .pop');
  if (!p) return;
  const sub = o.kind === 'song' ? o.artists.map((a) => a.name).join(', ') : o.subtitle ?? '';
  p.insertAdjacentHTML('afterbegin', `<div class="sheet-head">${o.target?.id === 'LM' ? `<span class="cv heart">${icon('heart-fill', 20)}</span>` : cover(o.image, 48, o.kind === 'artist' ? 'round' : '')}<div class="tt"><span class="ti">${esc(o.title)}</span><span class="su">${esc(sub)}</span></div></div>`);
  p.insertAdjacentHTML('beforeend', `<button class="mi2" data-act="share">${icon('share', 20)}${t('share')}</button>`);
}
new MutationObserver(() => {
  const p = $('#layer .saver');
  if (p && !$('.sheet-head', p)) p.insertAdjacentHTML('afterbegin', `<div class="sheet-head"><b>${t('addTo')}</b></div>`);
  syncBack();
}).observe($('#layer'), { childList: true, subtree: false });
new MutationObserver(syncBack).observe(document.body, { childList: true });

const songSheet = (s, extra) => withHead(s, () => M.songMenu(s, { x: 0, y: 0 }, ctx(extra)));
function itemMenu(el) {
  const o = thing(el);
  if (!o) return;
  if (o.kind === 'song') {
    const q = el.closest('[data-q]');
    const own = view.data?.own && !nowTab && el.closest('.rows.body');
    songSheet(o, {
      queueIndex: q ? Number(q.dataset.q) : undefined, playlist: own ? view.data.id : undefined,
    });
  } else if (o.target && o.target.type !== 'browse') {
    from = o; // "Play" in this menu starts this card
    withHead(o, () => M.cardMenu(o, { x: 0, y: 0 }, ctx({ changed: () => show(false, true), deleted: () => show(false, true) })));
  }
}

gestures({
  menu: (el) => { invoke('haptic'); el.matches('#dock, .nl') ? songSheet(current(), {}) : itemMenu(el); },
  queue: (row) => { invoke('haptic'); Pl.enqueue([thing(row)]); toast(t('queued')); },
  unqueue: (row) => { Pl.removeAt(Number(row.dataset.q)); toast(t('removedQueue')); },
  move: (a, b) => (a === b ? drawQueue() : Pl.move(a, b)),
  skip: (by) => (by > 0 ? Pl.next() : Pl.prev()),
  openNow: () => openNow('player'),
  closeNow: () => (nowTab === 'player' ? closeNow() : openNow('player')),
});

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (b?.tagName === 'A') e.preventDefault();
  if (b) return void (!b.disabled && acts[b.dataset.act]?.(b));
  // On a phone the whole row is the button.
  const r = e.target.closest('[data-song-row], .quick[data-i], .best');
  if (r && !e.target.closest('button, .grip')) r.dataset.songRow ? playFrom(r) : open(thing(r));
});
document.addEventListener('touchstart', (e) => { const b = e.target.closest?.('.go'); if (b) warm(thing(b)?.target); }, { passive: true });
document.addEventListener('input', (e) => {
  const r = e.target;
  if (r.dataset.r === 'seek') { dragging = true; r.style.setProperty('--p', `${(r.value / r.max) * 100}%`); $('.t0').textContent = time(r.value); }
  if (r.dataset.k === 'accentColor') S.set('accentColor', r.value);
});
document.addEventListener('change', async (e) => {
  const r = e.target;
  if (r.dataset.r === 'seek') { dragging = false; Pl.seek(Number(r.value)); }
  if (r.tagName !== 'SELECT') return;
  if (r.dataset.k === 'scheme') return void Th.chooseTheme(S.get('theme'), r.value);
  S.set(r.dataset.k, r.value);
});
document.addEventListener('touchmove', (e) => { if (e.target.closest?.('#nowbody')) handScroll = Date.now(); }, { passive: true });
$('#page').addEventListener('scroll', fill, { passive: true });
$('#sugg').addEventListener('touchmove', () => $('#q')?.blur(), { passive: true });

// ---------- player events ----------
player.addEventListener('song', () => {
  const s = current();
  player.retried = false;
  loadingSince = 0;
  coming = null;
  good = { id: s.id, time: player.time, at: 0 };
  drawDock();
  drawNow();
  Th.setCover(sized(s.image, 200));
  remember(from && player.source === from.title ? from : s);
  offerBattery();
});
player.addEventListener('state', () => { drawState(); tellNow(); keepPlace(); });
player.addEventListener('queue', () => { drawQueue(); tellNow(); });
player.addEventListener('time', () => { tick(); tellNow(); keepPlace(); });
player.addEventListener('cut', () => toast(t('cutList')));
player.addEventListener('unplayable', (e) => toast(t('cantPlay', e.detail.title)));
setInterval(() => player.playing && tick(), 250);

let lastActive = 0;
function active() { if (Date.now() - lastActive > 30000) { lastActive = Date.now(); send({ op: 'active' }); } }
addEventListener('pointerdown', active);

L.library.addEventListener('entry', (e) => playlistChanged(view.data, e.detail));
const inDownloads = () => here().page === 'library' && here().args.tab === 'downloads';
D.downloads.addEventListener('list', () => { if (inDownloads()) show(false, true); else markDownloads(view.data); });
player.patient = true; // the music goes on by itself when the connection returns
player.addEventListener('held', () => { cut = true; });
player.addEventListener('away', () => toast(t('offlineSong')));
net.addEventListener('change', () => { network(net.online); if (!net.online && D.ready().length) toast(t('offlineNow')); });
L.library.addEventListener('change', () => { tellNow(); tellTiles(); });
let who = null;
engine.addEventListener('ready', async (e) => {
  if (who === e.detail.loggedIn) { if (failed) show(); return; }
  const first = who === null;
  who = e.detail.loggedIn;
  L.library.account = who ? await A.account().catch(() => null) : null;
  if (who) welcomed();
  drawMe();
  if (!first || failed || (who && ['library', 'playlist', 'settings'].includes(here().page))) show();
  tellNow();
  await L.loadLibrary();
  tellTiles();
  if (who) seedRecent();
});
engine.addEventListener('consent', () => { if (!visible && player.loading) giveUp(); });

/** A fresh phone knows nothing about earlier listening, but the account's history does. */
async function seedRecent() {
  const have = recall('recent', []);
  if (have.length >= 10) return;
  try {
    const g = await A.generic('FEmusic_history');
    const seen = new Set(have.map(keyOf));
    const more = g.sections.flatMap((s) => s.items).filter((s) => s.kind === 'song' && !seen.has(s.id) && seen.add(s.id));
    store('recent', [...recall('recent', []), ...more.map(plain)].slice(0, 20));
    tellTiles();
  } catch { /* the widget fills up while listening */ }
}

/** Once, when music first plays: Samsung's battery saving is the usual reason music stops in the background. */
async function offerBattery() {
  if (localStorage.batteryAsked || !visible) return;
  if (await invoke('battery').catch(() => true)) return;
  localStorage.batteryAsked = 1;
  setTimeout(() => toast(t('batteryAsk'), { label: t('allow'), run: () => invoke('battery_ask') }), 4000);
}

// ---------- from Android ----------
/** A widget tile comes back the way we sent it, but other apps can open our window too: check the shape. */
function fromTile(v) {
  const o = v?.o;
  const id = (x) => typeof x === 'string' && /^[\w-]{2,200}$/.test(x);
  if (o?.kind === 'song') return id(o.id) && Array.isArray(o.artists) ? { ...o, title: String(o.title ?? ''), image: String(o.image ?? ''), artists: o.artists.map((a) => ({ id: id(a?.id) ? a.id : undefined, name: String(a?.name ?? '') })), album: id(o.album?.id) ? { id: o.album.id, name: String(o.album.name ?? '') } : null } : null;
  if (!o || !id(o.target?.id) || !['album', 'playlist', 'mix', 'artist'].includes(o.target.type)) return null;
  return { kind: String(o.kind), title: String(o.title ?? ''), image: String(o.image ?? ''), target: { type: o.target.type, id: o.target.id, list: id(o.target.list) ? o.target.list : undefined } };
}
const commands = {
  toggle: () => toggle(), play: () => toggle(true), pause: () => toggle(false),
  next: () => { wantsPause = false; Pl.next(); }, prev: () => { wantsPause = false; Pl.prev(); if (!player.playing) Pl.toggle(); },
  seek: (s) => Pl.seek(Number(s) || 0),
  like: () => { const s = current(); if (s && engine.loggedIn) M.like(s, !L.library.liked.has(s.id)); },
  tile: (v) => {
    const o = fromTile(v);
    if (!o) return;
    if (o.kind === 'song' && o.id === current()?.id) return toggle(true);
    o.kind === 'song' || ['mix', 'artist'].includes(o.target.type) ? open(o) : playCard(o);
  },
  open: (v) => {
    if (v === 'now') return openNow('player');
    if (v === 'login') return acts.login();
    const o = fromTile(v);
    if (o) { closePopup(); hideSugg(); open(o); }
  },
  // The same connection as before may have moved from Wi-Fi to mobile data.
  back: goBack, network: (on) => (net.online === on ? network(on) : setOnline(on)),
};
listen('android', ({ cmd, arg }) => { if (!['back', 'network'].includes(cmd)) active(); commands[cmd]?.(arg); });
listen('visible', (on) => { visible = on; setAway(!on); if (on) { tick(); refreshSettings(); } else keepPlace(); });
listen('insets', (i) => {
  const st = document.documentElement.style;
  for (const k of ['top', 'bottom', 'left', 'right']) st.setProperty(`--i-${k}`, `${Number(i[k]) || 0}px`);
  document.body.classList.toggle('kb', !!i.keyboard);
});

S.onSetting((k, v) => {
  if (k !== 'lang') return;
  setLang(v);
  $('#top').innerHTML = '';
  drawDock();
  show();
  L.refreshPlaylists();
  tellNow();
});

// ---------- start ----------
hello(); // everyone listens now: the first answer may have come while the scripts were loading
setLang(S.get('lang') || guessLang());
S.set('volume', 100); // the phone's own buttons set the volume
Pl.restore();
resumeWave();
const place = recall('place', null);
if (place && place.id === current()?.id) { player.time = Number(place.time) || 0; player.duration = Number(place.duration) || player.duration; from = place.from ?? null; }
await Th.initTheme();
if (current()) Th.setCover(sized(current().image, 200));
if (!S.get('welcomed')) welcome();
tellBars();
drawDock();
tab('home');
tellNow();
document.fonts.ready.then(() => invoke('ui_ready'));
if (S.get('updCheck')) setTimeout(() => U.check(), 6000);
export { LANGS };
