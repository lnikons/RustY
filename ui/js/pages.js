// Page contents. Each page returns { html, after?(el), more? } for the router in app.js.
import * as A from './api.js';
import { engine, invoke, net } from './bridge.js';
import * as D from './downloads.js';
import { getLang, LANGS, recount, songCount, t } from './i18n.js';
import { isOwn, library, noteSongs, patch } from './library.js';
import * as S from './settings.js';
import * as Th from './theme.js';
import * as U from './update.js';
import { $, $$, air, big, btn, card, cover, dlMark, dlText, esc, head, icon, markPlaying, note, quick, ref, row, shelf, thing } from './ui.js';
import { sized } from './art.js';

const pad = (html) => `<div class="pad">${html}</div>`;
const pills = (list, act) => `<div class="pills">${list.map((c) => `<button class="pill${c.on ? ' on' : ''}" data-act="${act}" data-v="${esc(c.v)}" aria-pressed="${!!c.on}">${esc(c.name)}</button>`).join('')}</div>`;
const songsIn = (list) => list.flatMap((s) => s.items).filter((x) => x.kind === 'song');
const loginNote = (msg) => note(msg, big('login', t('loginGoogle'), '', 'prim'));

/** Loads the next part of a page when its end comes into view. */
const endless = (next, load, append) => {
  let busy = false;
  return async () => {
    if (busy || !next) return;
    busy = true;
    try {
      const c = await load(next);
      next = c.next;
      noteSongs([...c.items, ...songsIn(c.sections)]);
      append(c);
    } catch { next = null; }
    busy = false;
  };
};
const addShelves = (c) => $('#page .pad').insertAdjacentHTML('beforeend', c.sections.map((s) => shelf(s)).join(''));

const libraryTabs = (tab) => pills(['playlists', 'downloads', 'albums', 'songs', 'artists', 'history'].map((k) => ({ name: t(k), v: k, on: k === tab })), 'lib-tab');

export const pages = {
  async home({ params = '' }) {
    const h = await A.home(params);
    noteSongs(songsIn(h.sections));
    const chips = [{ name: t('all'), v: '', on: !params }, ...h.chips.map((c) => ({ name: c.name, v: c.params, on: c.params === params || (params && c.selected) }))];
    return { html: pad(pills(chips, 'home-chip') + (params ? '' : air()) + (h.sections.map((s) => shelf(s)).join('') || note(t('empty')))), more: endless(h.next, A.more, addShelves) };
  },

  async search({ q = '', params = '', chips }) {
    if (!q) return { html: note(t('searchStart')) };
    let r;
    try { r = await A.search(q, params); } catch (e) {
      const own = e.offline || !net.online ? D.find(q) : [];
      if (!own.length) throw e;
      return { html: pad(shelf({ title: t('dlFound'), items: own, list: true })) };
    }
    chips ??= r.chips;
    const bar = pills([{ name: t('all'), v: '', on: !params }, ...chips.map((c) => ({ name: c.name, v: c.params, on: c.params === params }))], 'search-chip');
    let top = '';
    if (r.top) {
      const x = r.top;
      const songs = x.songs.filter((s) => s.kind === 'song');
      top = `<div class="top"><section class="shelf">${head(t('topResult'))}<div class="best" data-i="${ref(x)}"><button class="open${x.kind === 'artist' ? ' round' : ''}" data-act="open" aria-label="${esc(x.title)}">${cover(x.image, 116)}</button><div><a href="#" class="name" data-act="open">${esc(x.title)}</a><span class="su">${esc(x.subtitle)}</span></div><div class="acts">${big('best-play', t('play'), 'play-fill', 'prim')}</div></div></section>
        ${songs.length ? `<section class="shelf">${head(t('songs'))}<div class="mixed" data-list="${ref(songs)}">${songs.map((s, i) => quick(s, i)).join('')}</div></section>` : ''}</div>`;
    }
    const body = r.sections.map((s) => (params ? { ...s, title: '', more: null } : s)).map((s) => shelf(s.list ? { ...s, loose: true, list: s.items.every((i) => i.kind === 'song') } : s)).join('');
    const nothing = !r.top && !r.sections.length;
    const next = params ? r.sections.at(-1)?.next : null;
    return {
      html: pad(bar + top + (nothing ? note(t('nothing', q)) : body)), chips,
      more: endless(next, A.searchMore, (c) => $('#page .pad').insertAdjacentHTML('beforeend', shelf({ title: '', items: c.items, loose: true, list: c.items.every((i) => i.kind === 'song') }))),
    };
  },

  async library({ tab = 'playlists' }) {
    if (tab === 'downloads') return downloadsTab();
    if (!engine.loggedIn) return { html: loginNote(t('libraryLogin')) };
    const ids = { playlists: 'FEmusic_liked_playlists', albums: 'FEmusic_liked_albums', songs: 'FEmusic_liked_videos', artists: 'FEmusic_library_corpus_track_artists', history: 'FEmusic_history' };
    const g = await A.generic(ids[tab]);
    noteSongs(songsIn(g.sections));
    const bar = libraryTabs(tab);
    const list = g.sections.map((s) => ({ ...s, items: s.items.filter((i) => i.kind !== 'browse' && i.target?.id !== 'SE') }));
    // Library artists come as rows; show them as round cards like everything else.
    const cards = ['playlists', 'albums', 'artists'].includes(tab);
    const body = list.some((s) => s.items.length) ? list.map((s) => (cards ? `<section class="shelf"><div class="grid">${s.items.map(card).join('')}</div></section>` : shelf({ ...s, list: true }, { wrap: true }))).join('') : note(t('empty'));
    return {
      html: pad(`<div class="ph"><h1>${t('library')}</h1>${big('new-playlist', t('newPlaylist'), 'plus')}</div>${bar}${body}`),
      more: endless(g.sections[0]?.next, A.more, (c) => (cards ? $('#page .grid').insertAdjacentHTML('beforeend', c.items.map(card).join('')) : addShelves({ sections: [{ title: '', items: c.items, list: true }] }))),
    };
  },

  album: ({ id }) => collection(id, 'album'),
  playlist: ({ id }) => collection(id, 'playlist'),

  async artist({ id }) {
    const a = await A.artist(id);
    noteSongs(songsIn(a.sections));
    const col = await Th.coverColors(sized(a.image, 200));
    return {
      data: a,
      html: `<header class="hero artist" style="${Th.headerStyle(col)}"><div class="info"><h1>${esc(a.title)}</h1>${a.listeners ? `<p>${esc(a.listeners)}</p>` : ''}
        <div class="acts">${a.play ? big('artist-play', t('play'), 'play-fill', 'solid') : ''}${a.radio ? big('artist-radio', t('radio'), 'radio', 'soft') : ''}${a.channel ? big('follow', a.subscribed ? t('following') : t('follow'), a.subscribed ? 'check' : 'plus', 'soft') : ''}</div></div>${a.image ? `<img src="${esc(a.image)}" alt="">` : ''}</header>
        ${pad(a.sections.map((s) => shelf(s)).join('') + (a.description ? `<section class="shelf">${head(t('about'))}<p class="bio">${esc(a.description)}</p></section>` : ''))}`,
    };
  },

  async browse({ id, params, title }) {
    const g = await A.generic(id, params);
    return { html: pad(`<h1>${esc(g.title || title || '')}</h1>${g.sections.map((s) => shelf({ ...s, more: null }, { wrap: true })).join('') || note(t('empty'))}`), more: endless(g.sections[0]?.next, A.more, (c) => $('#page .grid')?.insertAdjacentHTML('beforeend', c.items.map(card).join(''))) };
  },

  settings,
};

const megabytes = (n) => { const mb = n / 1048576; return mb < 1000 ? t('mb', mb < 10 ? mb.toFixed(1) : Math.round(mb)) : t('gb', (mb / 1024).toFixed(1)); };
const dlWhy = () => ({ login: t('dlNeedLogin'), premium: t('dlNoPremium') })[D.blocked()];
/** Works without a connection: everything here is already on this device. */
function downloadsTab() {
  const songs = D.ready().map((d) => d.song);
  const rest = D.unfinished();
  const why = dlWhy();
  const waiting = (d, i) => quick(d.song, i, D.active(d) ? btn('dl-cancel', t('dlCancel'), 'x', 18) : btn('dl-retry', t('dlRetry'), 'repeat', 18) + btn('dl-cancel', t('dlRemove'), 'x', 18))
    .replace(/<span class="su">.*?<\/span><\/div>/s, () => `<span class="su">${dlMark(d.id)}<span data-dl-text="${esc(d.id)}">${esc(dlText(d.id))}</span></span></div>`);
  const box = rest.map((d) => d.song);
  return {
    data: { kind: 'downloads', id: 'downloads', title: t('downloads'), songs },
    html: pad(`<div class="ph"><h1>${t('library')}</h1></div>${libraryTabs('downloads')}
      ${why ? `<p class="bio">${esc(why)}</p>` : ''}
      ${rest.length ? `<section class="shelf"><div class="sh"><h2>${t('dlOnTheWay')}</h2><button class="link" data-act="dl-cancel-all">${t('dlCancelAll')}</button></div><div class="mixed dlq" data-list="${ref(box)}">${rest.map(waiting).join('')}</div></section>` : ''}
      ${songs.length ? `<section class="shelf"><p class="bio">${esc(songCount(songs.length))} · ${esc(megabytes(D.size()))}</p><div class="acts">${big('all-play', t('play'), 'play-fill', 'prim')}${big('all-shuffle', t('shuffle'), 'shuffle')}${big('dl-remove-all', t('dlRemoveAll'), 'trash-2')}</div></section>` : rest.length || why ? '' : `<p class="bio">${t('dlEmpty')}</p>`}`) + (songs.length ? `<div class="rows body" data-list="${ref(songs)}">${songs.map((s, i) => row(s, i, { album: true })).join('')}</div>` : ''),
  };
}
/** "Download" on the page of an album or playlist, with what is already here under it. */
const dlAll = (songs) => {
  const { done, busy } = D.among(songs);
  const all = done && done >= songs.filter((s) => !s.unavailable).length;
  return `<button class="ib soft dla${all ? ' on' : ''}${D.blocked() ? ' dim' : ''}" data-act="dl-all" aria-label="${esc(busy ? t('dlCancel') : all ? t('dlRemove') : t('dl'))}" title="${esc(busy ? t('dlCancel') : all ? t('dlRemove') : t('dl'))}">${icon(busy ? 'x' : 'download', 18)}</button>`;
};
const dlLine = (songs) => { const { done, busy } = D.among(songs); return done || busy ? esc(t('dlOf', done, songs.filter((s) => !s.unavailable).length)) : ''; };
export function markDownloads(data) {
  const b = $('#page .hero [data-act=dl-all]');
  if (!b || !data?.songs) return;
  const now = dlAll(data.songs);
  if (b.outerHTML !== now) b.outerHTML = now;
  $('#page .hero [data-dls]').textContent = dlLine(data.songs);
}
/** The same line in the settings of both apps. */
export const downloadsLine = () => { const n = D.ready().length; return line(t('downloads'), dlWhy() ?? (n ? `${songCount(n)} · ${megabytes(D.size())}` : t('dlNote')), big('downloads', t('open'), '')); };

const playButtons = () => big('all-play', t('play'), 'play-fill', 'solid') + big('all-shuffle', t('shuffle'), 'shuffle', 'soft');

/** A song came to a playlist or left it: brings what is on the screen up to date without loading it again. */
export function playlistChanged(data, { on, playlist, song, back }) {
  const by = on ? 1 : -1;
  if (on !== undefined) for (const el of $$('#page .card')) {
    const c = thing(el);
    if (c?.target?.type === 'playlist' && c.target.id === playlist) $('.su', el).textContent = c.subtitle = recount(c.subtitle, by);
  }
  if (data?.kind !== 'playlist' || data.id !== playlist) return;
  const box = $('#page .rows.body');
  const count = () => { data.info = data.info.map((x) => recount(x, by)); $('#page [data-info]').innerHTML = data.line(); };
  const number = () => $$('.row', box).forEach((r, i) => { r.dataset.n = i; $('.num b', r).textContent = i + 1; });
  const take = (s) => {
    const at = data.songs.indexOf(s);
    data.songs.splice(at, 1);
    (data.taken ??= []).push({ s, at });
    $$('.row', box).find((r) => thing(r) === s)?.remove();
    number();
    if (!data.songs.length) box.innerHTML = note(t('empty'));
  };
  if (on === undefined) {
    // The site's list was loaded in the moment before we learned the id: the same entry is shown twice.
    if (data.songs.includes(song) && data.songs.some((s) => s !== song && s.setId === song.setId)) { take(song); count(); }
    return;
  }
  count();
  if (on && back) {
    // Taking it out has failed: the row returns to where it was.
    const x = data.taken?.find(({ s }) => s === song || s.setId === song.setId);
    if (!x) return;
    data.taken.splice(data.taken.indexOf(x), 1);
    if (!data.songs.length) box.replaceChildren();
    data.songs.splice(x.at, 0, x.s);
    const next = $$('.row', box)[x.at];
    const html = row(x.s, x.at, { album: true });
    next ? next.insertAdjacentHTML('beforebegin', html) : box.insertAdjacentHTML('beforeend', html);
    number();
    return markPlaying();
  }
  if (on) {
    if (!data.whole) return; // comes with the last part of the list
    if (!data.songs.length) box.replaceChildren();
    data.songs.push(song);
    box.insertAdjacentHTML('beforeend', row(song, data.songs.length - 1, { album: true }));
    if (!$('#page [data-act=all-play]')) $('#page .hero .acts').insertAdjacentHTML('afterbegin', playButtons());
    return markPlaying();
  }
  const s = data.songs.find((x) => x === song || (song.setId && x.setId === song.setId));
  if (s) take(s);
}

async function collection(id, kind) {
  if (id === 'LM' && !engine.loggedIn) return { html: loginNote(t('libraryLogin')) };
  const c = kind === 'album' ? await A.album(id) : await A.playlist(id);
  if (!c) return { html: note(t('empty')) };
  noteSongs(c.tracks);
  if (id === 'LM') { c.title = t('liked'); c.tracks.forEach((s) => (s.liked = true)); noteSongs(c.tracks); }
  const own = kind === 'playlist' && library.playlists.find((p) => p.id === id && c.editable);
  const col = id === 'LM' ? { main: { l: 0.45, c: 0.14, h: 28 } } : await Th.coverColors(sized(c.image, 200));
  const by = c.artists.length ? c.artists.map((a) => `<a href="#" data-act="artist" data-id="${esc(a.id)}">${esc(a.name)}</a>`).join(', ') : esc(c.author);
  const opts = { album: kind === 'playlist', cover: kind === 'playlist' };
  const n = ref(c.tracks);
  if (kind === 'playlist' && id !== 'LM') {
    const now = patch(id, c.tracks, !c.next);
    c.info = c.info.map((x) => recount(x, now.length - c.tracks.length));
    c.tracks.splice(0, Infinity, ...now);
  }
  const data = { ...c, id, kind, own, songs: c.tracks, whole: !c.next, line: () => [by, ...data.info.map(esc)].filter(Boolean).join(' · ') };
  return {
    data,
    html: `<header class="hero" style="${Th.headerStyle(col)}">${id === 'LM' ? `<span class="cv big heart">${icon('heart-fill', 72)}</span>` : cover(c.image, 188, 'big')}<div class="info">${c.subtitle.length ? `<p class="kind">${esc(c.subtitle.join(' · '))}</p>` : ''}<h1>${esc(c.title)}</h1><p data-info>${data.line()}</p>
      <div class="acts">${c.tracks.length ? playButtons() : ''}${kind === 'album' && c.listId ? big('save-album', c.saved ? t('savedAlbum') : t('saveAlbum'), c.saved ? 'check' : 'plus', 'soft') : ''}${own ? btn('rename', t('rename'), 'pencil', 18, 'soft') + btn('delete-playlist', t('remove'), 'trash-2', 18, 'soft') : ''}${c.tracks.length ? dlAll(c.tracks) : ''}</div><p class="dls" data-dls>${dlLine(c.tracks)}</p></div></header>
      <div class="rows body${opts.cover ? '' : ' plain'}" data-list="${n}">${c.tracks.map((s, i) => row(s, i, opts)).join('') || note(t('empty'))}</div>${c.related.length ? pad(c.related.map((s) => shelf(s)).join('')) : ''}`,
    more: endless(c.next, A.more, (m) => {
      data.whole = !m.next;
      data.next = m.next;
      const songs = patch(id, c.fill(m.items.filter((s) => s.kind === 'song')), data.whole, c.tracks);
      const from = c.tracks.length;
      c.tracks.push(...songs);
      $('#page .rows.body').insertAdjacentHTML('beforeend', songs.map((s, i) => row(s, from + i, opts)).join(''));
      markDownloads(data);
    }),
  };
}

const toggle = (key, on, label) => `<button class="tog" role="switch" aria-checked="${!!on}" aria-label="${esc(label)}" data-act="toggle" data-k="${key}"></button>`;
const line = (label, sub, control) => `<div class="set"><div><b>${esc(label)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}</div>${control}</div>`;
const onOff = (key, label, sub) => line(t(label), sub ? t(sub) : '', toggle(key, S.get(key), t(label)));
const select = (key, label, value, options) => `<select data-k="${key}" aria-label="${esc(label)}">${Object.entries(options).map(([v, n]) => `<option value="${esc(v)}"${v === value ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select>`;
/** Settings that both apps show the same way. */
export const fairLine = () => line(t('fair'), t('fairNote'), select('fair', t('fair'), S.get('fair'), { off: t('fairOff'), small: t('fairSmall'), medium: t('fairMedium'), full: t('fairFull') }));
const saveToOptions = () => {
  const now = S.get('saveTo');
  const own = library.playlists.filter((p) => isOwn(p.id) || p.id === now);
  return [['LM', t('liked')], ...own.map((p) => [p.id, p.title]), ...(now !== 'LM' && !own.some((p) => p.id === now) ? [[now, S.get('saveToTitle')]] : [])];
};
const saveToSelect = () => select('saveTo', t('saveTo'), S.get('saveTo'), Object.fromEntries(saveToOptions()));
/** Where the plus puts a song. */
export const saveToLine = () => line(t('saveTo'), t('saveToNote'), saveToSelect());
S.onSetting((k, v) => k === 'saveTo' && S.set('saveToTitle', v === 'LM' ? '' : library.playlists.find((p) => p.id === v)?.title ?? ''));
library.addEventListener('change', () => {
  const s = $('#page select[data-k=saveTo]');
  if (!s || s === document.activeElement) return;
  if (JSON.stringify([...s.options].map((o) => [o.value, o.text])) !== JSON.stringify(saveToOptions()) || s.value !== S.get('saveTo')) s.outerHTML = saveToSelect();
});
const group = (title, body) => `<section class="shelf">${head(title)}<div>${body}</div></section>`;

async function settings() {
  const [autostart, version, found] = await Promise.all([invoke('get_autostart'), invoke('app_version'), invoke('spicetify_list').catch(() => [])]);
  const themes = Th.getThemes();
  const active = Th.activeTheme();
  const accents = { song: t('accSong'), windows: t('accWin'), own: t('accOwn'), ...(active ? { theme: t('accTheme') } : {}) };
  const swatch = (s) => ['main', 'sidebar', 'button', 'text'].map((k) => `<i style="background:${esc(s[k] ?? s.main ?? '#888888')}"></i>`).join('');
  const themeCard = (name, title, colors) => `<div class="theme${(active?.name ?? '') === name ? ' on' : ''}"><button data-act="theme" data-v="${esc(name)}" aria-pressed="${(active?.name ?? '') === name}"><span class="sw">${colors}</span><b>${esc(title)}</b></button>${name ? btn('theme-delete', t('remove'), 'trash-2', 16) : ''}</div>`;
  const fresh = found.filter((f) => !themes.some((x) => x.name === f.name));
  return {
    data: { found },
    html: pad(`<h1>${t('settings')}</h1><div id="update">${U.panel()}</div><div class="cols"><div>
      ${group(t('look'), line(t('language'), '', select('lang', t('language'), getLang(), LANGS))
        + (active ? (active.schemes.length > 1 ? line(t('scheme'), active.name, select('scheme', t('scheme'), S.get('scheme') || active.schemes[0][0], Object.fromEntries(active.schemes.map(([n]) => [n, n])))) : '')
          : line(t('mode'), '', select('mode', t('mode'), S.get('mode'), { dark: t('dark'), light: t('light'), system: t('system') })) + onOff('tint', 'tint', 'tintNote'))
        + `<div class="set tall"><b>${t('accent')}</b><div class="seg" role="radiogroup" aria-label="${t('accent')}">${Object.entries(accents).map(([k, n]) => `<button role="radio" aria-checked="${S.get('accent') === k}" data-act="accent" data-v="${k}">${esc(n)}</button>`).join('')}</div>${S.get('accent') === 'own' ? `<label class="color"><input type="color" value="${esc(S.get('accentColor'))}" data-k="accentColor">${t('pickColor')}</label>` : ''}</div>`)}
      ${group(t('playback'), fairLine() + saveToLine() + onOff('autoplay', 'autoplay', 'autoplayNote') + downloadsLine() + line(t('openEngine'), t('openEngineNote'), big('engine', t('open'), '')))}</div><div>
      ${group(t('account'), line(engine.loggedIn ? library.account?.name || t('signedIn') : t('notSigned'), '', engine.loggedIn ? big('logout', t('logout'), 'log-out') : big('login', t('login'), '', 'prim')))}
      ${group(t('updates'), onOff('updCheck', 'updCheck', 'updCheckNote') + onOff('updAuto', 'updAuto') + line(t('version', version), '', big('upd-check', t('updNow'), '')))}
      ${group('Windows', line(t('autostart'), '', toggle('autostart', autostart, t('autostart'))) + onOff('toTray', 'toTray', 'toTrayNote') + onOff('notify', 'notifySongs', 'notifyNote'))}</div></div>
      <section class="shelf">${head(t('themes'))}<p class="bio">${t('themesNote')}</p><div class="themes">${themeCard('', t('standard'), '<i style="background:#12302c"></i><i style="background:#1b3b36"></i><i style="background:#ffb454"></i><i style="background:#eef6f2"></i>')}${themes.map((x) => themeCard(x.name, x.name, swatch(x.schemes[0][1]))).join('')}</div>
      <div class="acts">${big('theme-import', t('importTheme'), 'download')}${big('themes-open', t('openFolder'), 'folder')}${big('themes-reload', t('reload'), 'repeat')}</div>
      ${fresh.length ? `<h3>${t('fromSpicetify')}</h3><div class="pills">${fresh.map((f) => `<button class="pill" data-act="theme-found" data-v="${esc(f.name)}">${esc(f.name)}</button>`).join('')}</div>` : ''}</section>`),
  };
}
