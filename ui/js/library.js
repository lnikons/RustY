// What the user has saved: liked songs, own playlists and which songs are in them.
import * as A from './api.js';
import { engine } from './bridge.js';
import { recount } from './i18n.js';

export const library = Object.assign(new EventTarget(), { liked: new Set(), playlists: [], loaded: false });
const changed = () => library.dispatchEvent(new Event('change'));

/** playlist id → Map(video id → ids of its entries there). Filled when first needed. */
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
  || adds.some((a) => a.playlist === playlist && a.id === id && (!a.gone || (a.twin && !gone.has(a.twin))));
export const isSaved = (id) => library.liked.has(id) || [...contents.keys()].some((p) => has(p, id)) || adds.some((a) => a.id === id && has(a.playlist, id));

/** Tells open pages that a song came to a playlist (`on`), left it, or got its entry id (`on` undefined). */
function tell(on, playlist, song) {
  const p = on !== undefined && library.playlists.find((x) => x.id === playlist);
  if (p) p.subtitle = recount(p.subtitle, on ? 1 : -1);
  library.dispatchEvent(new CustomEvent('entry', { detail: { on, playlist, song } }));
  changed();
}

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
  adds = [];
  library.loaded = false;
  if (!engine.loggedIn) return changed();
  await refreshPlaylists();
  library.loaded = true;
  changed();
  const add = (songs) => { songs.forEach((s) => library.liked.add(s.id)); changed(); };
  A.wholePlaylist('LM', add).catch(() => {});
  resumeChecks();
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

/** Reads a playlist anew. */
function read(playlist, onPage) {
  const job = A.wholePlaylist(playlist, onPage).then((songs) => {
    const m = new Map();
    for (const s of songs) m.set(s.id, (m.get(s.id) ?? new Set()).add(s.setId ?? ''));
    // After signing out or in, an old answer is no longer ours to keep.
    if (loading.get(playlist) === job) contents.set(playlist, m);
    return m;
  }).finally(() => { if (loading.get(playlist) === job) loading.delete(playlist); });
  loading.set(playlist, job);
  return job;
}
/** A long playlist takes a while to read, so every menu that asks meanwhile shares one reading. */
const entries = async (playlist) => contents.get(playlist) ?? loading.get(playlist) ?? read(playlist);

/** Playlists for the menu. `has` may arrive later through `onKnown` when the site doesn't tell it. */
export async function options(videoId, onKnown) {
  const list = (await A.addToOptions(videoId)).filter((p) => p.id !== 'LM');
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
  const a = { playlist, title, id: song.id, song: { ...song, setId: '' }, setId: '', state: 'adding', gone: false, twin: '' };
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
  id ||= mine?.setId;
  // Marked right away: a check that is running must not take this entry for the older copy.
  if (id) gone.add(id);
  if (mine) { mine.gone = true; tell(false, playlist, mine.song); }
  try {
    if (mine) {
      await mine.job.catch(() => {});
      if (mine.failed) return;
      id ||= mine.setId;
    }
    id ||= copies(contents.get(playlist), song.id).at(-1) || copies(await read(playlist), song.id).at(-1);
    if (id === '') throw new Error('the site gave no entry id');
    if (id) {
      gone.add(id);
      await inTurn(playlist, () => A.removeFromPlaylist(playlist, song.id, id));
    }
  } catch (e) {
    gone.delete(id);
    if (mine) {
      mine.gone = false;
      tell(true, playlist, mine.song);
      if (mine.state === 'checking') check(playlist);
    }
    throw e;
  } finally { save(); }
  if (mine) mine.state = 'done';
  if (!mine && id) tell(false, playlist, row ? song : { id: song.id, setId: id });
}

export async function setInPlaylist(playlist, song, on, title = '') {
  if (playlist === 'LM') return setLiked(song.id, on);
  return on ? add(playlist, song, title) : takeOut(playlist, song);
}
/** Removes exactly the row the user pointed at. */
export const removeRow = (playlist, song) => (playlist === 'LM' ? setLiked(song.id, false) : takeOut(playlist, song, true));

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
  for (const c of list) adds.push({ playlist: c.playlist, title: c.title, id: c.id, setId: c.setId, song: { id: c.id, setId: c.setId, title: c.song }, state: 'checking', gone: false, twin: '', resumed: true, job: Promise.resolve() });
  for (const p of new Set(list.map((c) => c.playlist))) check(p);
}
