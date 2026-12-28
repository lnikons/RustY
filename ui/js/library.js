// What the user has saved: liked songs, own playlists and which songs are in them.
import * as A from './api.js';
import { engine } from './bridge.js';
import { recount } from './i18n.js';
import { Tracks } from './same.js';
import * as Store from './store.js';

export const library = Object.assign(new EventTarget(), { liked: new Set(), playlists: [], loaded: false });
const changed = () => library.dispatchEvent(new Event('change'));

/** playlist id, also LM → { songs, count, at }: every song as it was last read. Kept between starts, so that nothing has to wait for it. */
const lists = new Map();
/** The user's own playlists: songs can be added there. */
const mine = new Set();
/** Likes given and taken back here: video id → { on, song, at }. */
const likes = new Map();
let session = 0; // grows with every sign-in and sign-out
let listedAt = 0; // when the site last told which playlists there are
/** playlist id → Map(video id → ids of its entries there). */
const contents = new Map();
/** playlist id → its songs being read right now. */
const loading = new Map();
/**
 * Songs added here since the start, oldest first. `state`: 'adding' → 'checking' (looking for an older copy) → 'done'.
 * `gone`: taken out again; `twin`: the older copy because of which it was.
 */
let adds = [];
/** Entries removed here: a slow answer from the site may still list them. */
const gone = new Set();

const copies = (m, id) => [...(m?.get(id) ?? [])].filter((x) => !gone.has(x));
const has = (playlist, id) => copies(contents.get(playlist), id).length > 0
  || adds.some((a) => a.playlist === playlist && a.id === id && (a.gone ? a.twin && !gone.has(a.twin) : !(a.setId && gone.has(a.setId))));
/** Is the song in Liked songs or in one of the user's own playlists? */
export const isSaved = (id) => library.liked.has(id) || [...mine].some((p) => has(p, id)) || adds.some((a) => a.id === id && has(a.playlist, id));

/** Tells open pages that a song came to a playlist (`on`), left it, or got its entry id (`on` undefined). `back`: it returns to its old place. */
function tell(on, playlist, song, back = false) {
  const p = on !== undefined && library.playlists.find((x) => x.id === playlist);
  if (p) p.subtitle = recount(p.subtitle, on ? 1 : -1);
  if (p && lists.has(playlist)) lists.get(playlist).count = digits(p.subtitle);
  if (on) tracks?.add(song);
  keep(playlist);
  library.dispatchEvent(new CustomEvent('entry', { detail: { on, playlist, song, back } }));
  changed();
}

export function noteSongs(songs) {
  let fresh = false;
  for (const s of songs) if (s?.liked && !library.liked.has(s.id) && likes.get(s.id)?.on !== false) { library.liked.add(s.id); tracks?.add(s); fresh = true; }
  if (fresh) changed();
}

export async function loadLibrary() {
  const my = ++session;
  library.liked.clear();
  library.playlists = [];
  for (const x of [contents, loading, lists, mine, likes]) x.clear();
  adds = [];
  tracks = null;
  listedAt = 0;
  library.loaded = false;
  if (!engine.loggedIn) {
    Store.clear('list ');
    return changed();
  }
  await remembered();
  if (my !== session) return;
  changed();
  await refreshPlaylists();
  if (my !== session) return;
  library.loaded = true;
  changed();
  resumeChecks();
  readAll(STALE, true).then(() => my === session && library.dispatchEvent(new Event('known')));
}

/** True when the site has really told all the playlists. */
export async function refreshPlaylists() {
  const my = session;
  let whole = false;
  try {
    const g = await A.generic('FEmusic_liked_playlists');
    const items = g.sections.flatMap((s) => s.items);
    let next = g.sections.find((s) => s.next)?.next;
    try {
      for (let i = 0; next && i < 100; i++) { const c = await A.more(next); items.push(...c.items); next = c.next; }
      whole = g.sections.length > 0;
    } catch { /* show at least the first ones */ }
    if (my !== session) return false;
    if (whole || !library.playlists.length) {
      library.playlists = items.filter((i) => i.kind === 'playlist' && !['LM', 'SE'].includes(i.target.id))
        .map((i) => ({ id: i.target.id, title: i.title, image: i.image, subtitle: i.subtitle }));
    }
  } catch { /* keep what we had */ }
  if (whole) {
    listedAt = Date.now();
    const there = new Set(library.playlists.map((p) => p.id));
    // Deleted elsewhere: its songs are no longer saved.
    for (const id of lists.keys()) if (id !== 'LM' && !there.has(id)) forget(id);
    Store.put('list-names', library.playlists.map(({ id, title, image, subtitle }) => ({ id, title, image, subtitle })));
    library.dispatchEvent(new Event('listed'));
  }
  changed();
  return whole;
}

/** `song` or only its id. */
export async function setLiked(song, on) {
  const id = song.id ?? song;
  const was = library.liked.has(id);
  const old = likes.get(id);
  const now = { on, song: song.id ? song : null, at: Date.now() };
  likes.set(id, now);
  on ? library.liked.add(id) : library.liked.delete(id);
  if (on && song.id) tracks?.add(song);
  changed();
  library.dispatchEvent(new CustomEvent('liked', { detail: { id, on } }));
  try { await A.rate(id, on); } catch (e) {
    if (likes.get(id) === now) {
      old ? likes.set(id, old) : likes.delete(id);
      was ? library.liked.add(id) : library.liked.delete(id);
      changed();
    }
    throw e;
  }
  keep('LM');
}

// ---------- every song of every playlist ----------
const STALE = 6 * 3600e3;
const digits = (s) => String(s ?? '').replace(/\D/g, '');
const slim = ({ kind, id, title, artists, album, image, time, duration, setId, unavailable, talk }) => ({ kind, id, title, artists, album, image, time, duration, setId, unavailable, talk });

/** What was read at an earlier start, if it was the same account. */
async function remembered() {
  if ((await Store.get('list-user')) !== engine.user) {
    await Store.clear('list ');
    await Store.del('list-names');
    return void Store.put('list-user', engine.user);
  }
  library.playlists = (await Store.get('list-names')) ?? [];
  for (const l of await Store.list('list ')) {
    fill(l.id, l.songs);
    lists.set(l.id, { songs: l.songs, count: l.count, at: l.at, old: true });
    if (l.own) mine.add(l.id);
    if (l.id === 'LM') for (const s of l.songs) library.liked.add(s.id);
  }
}
function fill(playlist, songs) {
  const m = new Map();
  for (const s of songs) m.set(s.id, (m.get(s.id) ?? new Set()).add(s.setId ?? ''));
  if (playlist) contents.set(playlist, m);
  return m;
}
const keeping = new Map();
/** Writes a list down a little later, with what was changed here. */
function keep(playlist) {
  if (!lists.has(playlist)) return;
  clearTimeout(keeping.get(playlist));
  const my = session;
  keeping.set(playlist, setTimeout(() => {
    const l = lists.get(playlist);
    if (l && my === session) Store.put('list ' + playlist, { id: playlist, own: mine.has(playlist), count: l.count, at: l.at, songs: songsOf(playlist).map(slim) });
  }, 800));
}
function forget(playlist) {
  for (const x of [lists, contents, mine]) x.delete(playlist);
  tracks = null;
  Store.del('list ' + playlist);
}

/** All songs of a playlist as far as we know, with what was changed here; null when it was never read. */
export function songsOf(playlist) {
  const l = lists.get(playlist);
  if (!l) return null;
  if (playlist === 'LM') {
    const there = new Set(l.songs.map((s) => s.id));
    return [...[...likes.values()].filter((x) => x.on && x.song && !there.has(x.song.id)).map((x) => x.song).reverse(), ...l.songs.filter((s) => likes.get(s.id)?.on !== false)];
  }
  const there = new Set(l.songs.map((s) => s.setId).filter(Boolean));
  return [...l.songs.filter((s) => !(s.setId && gone.has(s.setId))), ...adds.filter((a) => a.playlist === playlist && !a.gone && !a.resumed && !(a.setId && there.has(a.setId))).map((a) => a.song)];
}
export const isOwn = (playlist) => mine.has(playlist);

/** Reads a playlist anew. */
function read(playlist, onPage) {
  const began = Date.now();
  let own = false;
  const job = A.wholePlaylist(playlist, (songs, p) => { own ||= !!p.editable; onPage?.(songs); }).then((songs) => {
    // After signing out or in, an old answer is no longer ours to keep.
    if (loading.get(playlist) !== job) return fill('', songs);
    const before = lists.get(playlist)?.songs ?? [];
    lists.set(playlist, { songs: songs.map(slim), count: digits(library.playlists.find((p) => p.id === playlist)?.subtitle), at: Date.now() });
    if (own) mine.add(playlist);
    if (playlist === 'LM') {
      // Likes taken back elsewhere go; likes the list never had (videos can be kept out of it) stay.
      const there = new Set(songs.map((s) => s.id));
      for (const s of before) if (!there.has(s.id) && !likes.get(s.id)?.on) library.liked.delete(s.id);
      for (const s of songs) if (likes.get(s.id)?.on !== false) library.liked.add(s.id);
      // The site's answer now has them; a moment's grace, as it may be a little behind.
      for (const [id, x] of likes) if (x.at < began - 120e3) likes.delete(id);
    } else adds = adds.filter((a) => !(a.playlist === playlist && a.state === 'done' && a.at < began - 120e3));
    tracks = null;
    keep(playlist);
    const m = fill(playlist, songs);
    changed();
    library.dispatchEvent(new Event('reread'));
    return m;
  }).finally(() => { if (loading.get(playlist) === job) loading.delete(playlist); });
  loading.set(playlist, job);
  return job;
}
/** A long playlist takes a while to read, so every menu that asks meanwhile shares one reading. */
const entries = async (playlist) => contents.get(playlist) ?? loading.get(playlist) ?? read(playlist);

const isDue = (playlist, age) => {
  const l = lists.get(playlist);
  if (!l || Date.now() - l.at > age) return true;
  return playlist !== 'LM' && l.count !== digits(library.playlists.find((p) => p.id === playlist)?.subtitle);
};
/** Reads liked songs and every playlist of the library that is older than `age` or has changed. True when all of them are known. */
async function readAll(age, gently = false) {
  const my = session;
  const due = ['LM', ...library.playlists.map((p) => p.id)].filter((id) => isDue(id, age));
  let all = true;
  const worker = async () => {
    for (let id; my === session && (id = due.shift());) {
      try { await (loading.get(id) ?? read(id)); } catch (e) { all = false; if (e.offline) return; }
      if (gently) await new Promise((r) => setTimeout(r, 150)); // what the user asks for goes first
    }
  };
  await Promise.all([worker(), worker()]);
  return all && my === session;
}
/** Brings one list up to date and returns its songs; null when it was read a moment ago. */
export async function reread(playlist) {
  if (Date.now() - (lists.get(playlist)?.at ?? 0) < 60e3) return null;
  await (loading.get(playlist) ?? read(playlist));
  return songsOf(playlist);
}

let tracks = null;
let gathering = null;
/** Every track the user has saved, whatever its id. Null when that can't be told for sure right now. */
export function allTracks() {
  return (gathering ??= gather().finally(() => { gathering = null; }));
}
async function gather() {
  if (!engine.loggedIn) return new Tracks(); // nobody's playlists
  const my = session;
  if (Date.now() - listedAt > 5 * 60e3 && !(await refreshPlaylists())) return null;
  // New likes are at the top of the list, so its first page tells about them.
  const lm = lists.get('LM');
  if (lm && Date.now() - lm.at > 5 * 60e3) {
    try { (await A.playlist('LM'))?.tracks.forEach((s) => noteSongs([{ ...s, liked: true }])); } catch { return null; }
  }
  if (!(await readAll(45 * 60e3))) return null;
  if (my !== session) return null;
  if (!tracks) {
    tracks = new Tracks();
    for (const id of lists.keys()) songsOf(id).forEach((s) => tracks.add(s));
    for (const id of library.liked) tracks.add({ id, title: '' });
    for (const x of likes.values()) if (x.on && x.song) tracks.add(x.song);
  }
  return tracks;
}
/** Saved by hand since the start: liked or added to a playlist in this app. */
export const savedHere = (id) => !!likes.get(id)?.on || adds.some((a) => a.id === id && !a.gone);
/** The same without waiting: is the track saved, as far as we know? */
export const isTrackSaved = (song) => library.liked.has(song.id) || !!tracks?.has(song);

/** Has a playlist been deleted? Only a clear answer from the site counts, never a missing connection. */
export async function isLost(playlist) {
  if (playlist === 'LM' || !(await refreshPlaylists()) || library.playlists.some((p) => p.id === playlist)) return false;
  try { return !(await A.playlist(playlist)); } catch (e) { return [400, 403, 404].includes(e.status); }
}
export function removedPlaylist(playlist) {
  library.playlists = library.playlists.filter((p) => p.id !== playlist);
  forget(playlist);
  changed();
}

/** Playlists for the menu. `has` may arrive later through `onKnown` when the site doesn't tell it. */
export async function options(videoId, onKnown) {
  const list = (await A.addToOptions(videoId)).filter((p) => p.id !== 'LM');
  for (const p of list) mine.add(p.id);
  for (const p of list) if (has(p.id, videoId)) p.has = true;
  const unknown = list.filter((p) => p.has === undefined);
  const worker = async () => {
    for (let p; (p = unknown.shift());) {
      const m = await entries(p.id).catch(() => null); // unknown counts as "no"
      p.has = has(p.id, videoId) || copies(m, videoId).length > 0;
      onKnown(p);
    }
  };
  for (let i = 0; i < 4; i++) worker();
  return list;
}

// ---------- adding and removing ----------
const busy = new Map();
/** Changes to one playlist reach the site one after another: songs keep their order, and it may refuse two changes at once. */
function inTurn(playlist, job) {
  const p = (busy.get(playlist) ?? Promise.resolve()).then(job);
  busy.set(playlist, p.catch(() => {}));
  return p;
}

const fresh = (playlist, id) => adds.find((a) => a.playlist === playlist && a.id === id && a.state !== 'done' && !a.gone);
/** Was the song added a moment ago, and we are still busy with it? */
export const isFresh = (playlist, id) => !!fresh(playlist, id);

/** The song counts as added at once. Whether the playlist already had it is found out afterwards, see `check`. */
function add(playlist, song, title) {
  const same = fresh(playlist, song.id);
  if (same) return same.job;
  const a = { playlist, title, id: song.id, song: { ...song, setId: '' }, setId: '', state: 'adding', gone: false, twin: '', at: Date.now() };
  mine.add(playlist);
  adds.push(a);
  a.job = inTurn(playlist, async () => {
    let r;
    try { r = await A.addToPlaylist(playlist, a.id); } catch (e) {
      Object.assign(a, { state: 'done', failed: true });
      if (a.gone) return; // the user has taken it back meanwhile: nothing is missing
      a.gone = true;
      tell(false, playlist, a.song);
      throw e;
    }
    if (r.already) {
      Object.assign(a, { state: 'done', failed: true, twin: 'some' });
      if (!a.gone) { a.gone = true; tell(false, playlist, a.song); repeated(a); }
      return;
    }
    a.setId = a.song.setId = r.setId;
    a.state = r.setId ? 'checking' : 'done';
    if (a.gone) return void gone.add(r.setId);
    tell(undefined, playlist, a.song);
    save();
    check(playlist);
  });
  tell(true, playlist, a.song);
  return a.job;
}

/** Takes one entry out: the `row` the user pointed at, else the one just added, else the last copy. */
async function takeOut(playlist, song, row) {
  let id = row ? song.setId : '';
  if (id && gone.has(id)) return; // already on its way out
  const mine = row ? adds.find((a) => !a.gone && (a.song === song || (id && a.setId === id))) : fresh(playlist, song.id);
  id ||= mine?.setId || (mine ? '' : copies(contents.get(playlist), song.id).at(-1));
  // Marked right away: a check that is running must not take this entry for the older copy.
  if (id) gone.add(id);
  const entry = mine ? mine.song : row ? song : { id: song.id, setId: id };
  const told = !!(mine || id);
  if (mine) mine.gone = true;
  if (told) tell(false, playlist, entry);
  try {
    if (mine) {
      await mine.job.catch(() => {});
      if (mine.failed) return;
      id ||= mine.setId;
    }
    id ||= copies(await read(playlist), song.id).at(-1);
    if (id === '') throw new Error('the site gave no entry id');
    if (id) {
      gone.add(id);
      try { await inTurn(playlist, () => A.removeFromPlaylist(playlist, song.id, id)); } catch (e) {
        // The entry may be known from an earlier start and have changed since.
        if (row || mine || e.offline || !lists.get(playlist)?.old) throw e;
        const now = copies(await read(playlist), song.id).at(-1);
        if (!now) throw e;
        gone.delete(id);
        gone.add(id = now);
        await inTurn(playlist, () => A.removeFromPlaylist(playlist, song.id, id));
      }
    }
  } catch (e) {
    gone.delete(id);
    if (mine) {
      mine.gone = false;
      tell(true, playlist, entry);
      if (mine.state === 'checking') check(playlist);
    } else if (told) tell(true, playlist, entry, true);
    throw e;
  } finally { save(); }
  if (mine) mine.state = 'done';
  if (!told && id) tell(false, playlist, { id: song.id, setId: id });
}

export async function setInPlaylist(playlist, song, on, title = '') {
  if (playlist === 'LM') return setLiked(song, on);
  return on ? add(playlist, song, title) : takeOut(playlist, song);
}
/** Removes exactly the row the user pointed at. */
export const removeRow = (playlist, song) => (playlist === 'LM' ? setLiked(song, false) : takeOut(playlist, song, true));

/** A page of the playlist as it really is: the site's answer may be older than what was done here. */
export function patch(playlist, songs, whole, before = []) {
  const now = songs.filter((s) => !gone.has(s.setId));
  if (!whole) return now;
  const shown = [...before, ...now];
  return [...now, ...adds.filter((a) => a.playlist === playlist && a.state !== 'done' && !a.gone && !a.resumed
    && !shown.some((s) => s === a.song || (a.setId && s.setId === a.setId))).map((a) => a.song)];
}

// ---------- repeats ----------
const repeated = (a) => library.dispatchEvent(new CustomEvent('repeat', { detail: { song: a.song.title, playlist: library.playlists.find((p) => p.id === a.playlist)?.title ?? a.title } }));

/** Removes the entry we have just added, never the older one. If that fails, the song simply stays twice. */
async function drop(a, twin) {
  Object.assign(a, { gone: true, twin });
  gone.add(a.setId);
  try {
    await inTurn(a.playlist, () => {
      if (gone.has(twin)) throw new Error('the older copy has just been removed');
      return A.removeFromPlaylist(a.playlist, a.id, a.setId);
    });
  } catch (e) {
    console.warn('a repeat stays', e);
    Object.assign(a, { gone: false, twin: '' });
    gone.delete(a.setId);
    return;
  }
  tell(false, a.playlist, a.song);
  repeated(a);
}

const checking = new Set();
/** Looks for older copies of the songs just added. One reading serves all that were added before it began. */
async function check(playlist) {
  if (checking.has(playlist)) return;
  checking.add(playlist);
  for (let batch; (batch = adds.filter((a) => a.playlist === playlist && a.state === 'checking')).length;) {
    const drops = [];
    const look = (a, songs) => {
      const twin = !a.gone && songs.find((s) => s.id === a.id && s.setId && s.setId !== a.setId && !gone.has(s.setId));
      if (twin) drops.push(drop(a, twin.setId));
    };
    const seen = [];
    try {
      await read(playlist, (songs) => { seen.push(...songs); for (const a of batch) if (!a.resumed) look(a, songs); });
      // After a restart our entry may be long gone, so first see that it is there.
      for (const a of batch) if (a.resumed && seen.some((s) => s.setId === a.setId)) look(a, seen);
    } catch (e) { console.warn('could not check for repeats', e); }
    await Promise.all(drops);
    for (const a of batch) a.state = 'done';
    save();
  }
  checking.delete(playlist);
}

/** Checks not finished when the app closes are finished at the next start. */
function save() {
  const list = adds.filter((a) => a.state === 'checking' && (!a.gone || a.twin)).map((a) => ({ playlist: a.playlist, title: a.title, id: a.id, setId: a.setId, song: a.song.title }));
  try { localStorage.checks = JSON.stringify(list); } catch { /* storage full */ }
}
function resumeChecks() {
  let list = [];
  try { list = JSON.parse(localStorage.checks ?? '[]'); } catch { /* nothing to finish */ }
  for (const c of list) adds.push({ playlist: c.playlist, title: c.title, id: c.id, setId: c.setId, song: { id: c.id, setId: c.setId, title: c.song }, state: 'checking', gone: false, twin: '', resumed: true, at: Date.now(), job: Promise.resolve() });
  for (const c of list) mine.add(c.playlist);
  for (const p of new Set(list.map((c) => c.playlist))) check(p);
}
