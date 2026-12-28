import assert from 'node:assert/strict';
import test, { after, beforeEach } from 'node:test';

// A stand-in for Tauri with a small YouTube Music behind it: playlists with entry ids, read page by page.
// The app's own long timeouts must not keep the test run alive.
const later = setTimeout;
globalThis.setTimeout = (...a) => later(...a).unref();
const every = setInterval;
globalThis.setInterval = (...a) => every(...a).unref();
// The app's timers don't hold the process, so this one does until the last test is over (Node 22 leaves at once otherwise).
const alive = every(() => {}, 1000);
after(() => clearInterval(alive));
console.warn = () => {};
const store = {};
globalThis.localStorage = store;
let onEngine;
const site = {};
const ok = { status: 'STATUS_SUCCEEDED' };
const refusal = { status: 'STATUS_FAILED', actions: [{ button: { playlistEditEndpoint: { actions: [{ action: 'ACTION_ADD_VIDEO', dedupeOption: 'DEDUPE_OPTION_SKIP' }] } } }] };
const row = (e) => ({ musicResponsiveListItemRenderer: { playlistItemData: { videoId: e.id, playlistSetVideoId: e.set }, flexColumns: [{ musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: e.id }] } } }] } });
const part = (list, from) => [...list.slice(from, from + site.page).map(row), ...(from + site.page < list.length ? [{ continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: from + site.page } } } }] : [])];

async function answer({ ep, body }) {
  if (ep.includes('get_add_to')) return { a: Object.keys(site.lists).map((id) => ({ playlistAddToOptionRenderer: { playlistId: id, title: { simpleText: id } } })) };
  if (ep === 'browse') {
    if (body.browseId && !body.browseId.startsWith('VLPL')) return {};
    if (body.browseId) site.reading = { id: body.browseId.slice(2), list: [...site.lists[body.browseId.slice(2)]] };
    const { list } = site.reading;
    site.reads.push(body.browseId ?? body.continuation);
    await site.slowRead?.(body);
    if (site.failRead?.(body)) throw new Error('HTTP 500');
    if (body.continuation) return { onResponseReceivedActions: [{ appendContinuationItemsAction: { continuationItems: part(list, body.continuation) } }] };
    return { musicResponsiveHeaderRenderer: { title: { simpleText: 'x' } }, musicPlaylistShelfRenderer: { contents: part(list, 0) } };
  }
  const list = site.lists[body.playlistId];
  const [a] = body.actions;
  site.edits.push([a.action === 'ACTION_ADD_VIDEO' ? 'add' : 'remove', a.addedVideoId ?? a.removedVideoId, bare(a.setVideoId ?? '')].filter(Boolean).join(' '));
  assert.equal(site.editing, 0, 'one change to a playlist at a time');
  site.editing++;
  try {
    await site.slowEdit?.(a);
    if (site.failEdit?.(a)) throw new Error('HTTP 500');
  } finally { site.editing--; }
  if (a.action === 'ACTION_ADD_VIDEO') {
    if (site.refuse || (!a.dedupeOption && list.some((e) => e.id === a.addedVideoId))) return refusal;
    const e = { id: a.addedVideoId, set: k(`new${++site.n}`) };
    list.push(e);
    return { ...ok, playlistEditResults: [{ playlistEditVideoAddedResultData: { videoId: e.id, setVideoId: e.set } }] };
  }
  const i = list.findIndex((e) => e.set === a.setVideoId);
  if (i < 0) return { status: 'STATUS_FAILED' };
  list.splice(i, 1);
  return ok;
}
globalThis.window = { __TAURI__: {
  window: { getCurrentWindow: () => ({}) },
  event: { listen: async (_, fn) => { onEngine = (payload) => fn({ payload }); } },
  core: { invoke: async (cmd, { msg } = {}) => {
    if (msg?.op === 'hello') onEngine({ kind: 'ready', payload: { loggedIn: true, player: true } });
    if (msg?.op !== 'api') return;
    answer(msg).then((data) => ({ data }), (e) => ({ error: e.message })).then((r) => onEngine({ kind: 'reply', payload: { id: msg.id, ...r } }));
  } },
} };
const L = await import('../ui/js/library.js');
const { recount, setLang } = await import('../ui/js/i18n.js').then((m) => { globalThis.document = { documentElement: {} }; return m; });

const song = (id) => ({ kind: 'song', id, title: id.toUpperCase(), artists: [] });
// Entry ids are unique on the site, so each test gets its own: "old-a" is really "old-a#7".
let run = 0;
const k = (set) => `${set}#${run}`;
const bare = (x) => x.replace(/#\d+/g, '');
const e = (id, set = `old-${id}`) => ({ id, set: k(set) });
const sets = (p = 'PL') => bare(site.lists[p].map((x) => x.set).join(' '));
const gate = () => { let open; const p = new Promise((r) => (open = r)); return Object.assign(() => p, { open }); };
const until = async (what) => { for (let i = 0; !what(); i++) { if (i > 400) throw new Error(`never: ${what}`); await new Promise((r) => later(r, 5)); } };
const idle = async () => { await new Promise((r) => later(r, 15)); await until(() => JSON.parse(store.checks ?? '[]').length === 0 && !site.editing); await new Promise((r) => later(r, 15)); };
let news, repeats;
L.library.addEventListener('entry', ({ detail: d }) => { if (d.on !== undefined) news.push((d.on ? '+' : '-') + d.song.id); });
L.library.addEventListener('repeat', ({ detail: d }) => repeats.push(`${d.song} in ${d.playlist}`));

beforeEach(async () => {
  delete store.checks;
  run++;
  Object.assign(site, { lists: { PL: [e('a'), e('b'), e('c')] }, page: 2, reads: [], edits: [], n: 0, editing: 0, slowRead: null, slowEdit: null, failRead: null, failEdit: null, refuse: false });
  await L.loadLibrary();
  await new Promise((r) => later(r, 5));
  Object.assign(site, { reads: [], edits: [] });
  news = []; repeats = [];
});

test('a new song is there at once, although the check is slow, and stays', async () => {
  site.slowEdit = gate(); site.slowRead = gate();
  const job = L.setInPlaylist('PL', song('x'), true, 'My list');
  assert.deepEqual(news, ['+x']);
  assert.equal(L.isSaved('x'), true);
  site.slowEdit.open();
  await job; // settles while the check has not got a single answer
  assert.equal(sets(), 'old-a old-b old-c new1');
  site.slowRead.open();
  await idle();
  assert.equal(sets(), 'old-a old-b old-c new1');
  assert.deepEqual([news, repeats, site.edits], [['+x'], [], ['add x']]);
});

test('a repeat: only the entry just added goes, the older one keeps its place', async () => {
  site.slowRead = gate();
  await L.setInPlaylist('PL', song('b'), true, 'My list');
  assert.equal(sets(), 'old-a old-b old-c new1');
  assert.deepEqual(news, ['+b']);
  site.slowRead.open();
  await idle();
  assert.equal(sets(), 'old-a old-b old-c');
  assert.deepEqual([news, repeats], [['+b', '-b'], ['B in My list']]);
  assert.equal(L.isSaved('b'), true);
});

test('repeats that were there before stay', async () => {
  site.lists.PL = [e('b', 's1'), e('a'), e('b', 's2'), e('a', 's3')];
  await L.setInPlaylist('PL', song('b'), true);
  await idle();
  assert.equal(sets(), 's1 old-a s2 s3');
  assert.deepEqual(site.edits, ['add b', 'remove b new1']);
});

test('a repeat goes as soon as the older copy is found, before the whole list is read', async () => {
  site.lists.PL = [e('b'), ...Array.from({ length: 20 }, (_, i) => e(`s${i}`))];
  const end = gate();
  site.slowRead = (body) => (body.continuation >= 6 ? end() : undefined);
  await L.setInPlaylist('PL', song('b'), true);
  await until(() => repeats.length);
  assert.equal(site.lists.PL.filter((x) => x.id === 'b').length, 1);
  assert.equal(L.isSaved('b'), true);
  end.open();
  await idle();
});

test('the check fails, at once or halfway: the song stays', async () => {
  for (const failRead of [() => true, (b) => !!b.continuation]) {
    site.failRead = failRead;
    await L.setInPlaylist('PL', song('c'), true);
    await idle();
  }
  assert.equal(sets(), 'old-a old-b old-c new1 new2');
  assert.deepEqual([news, repeats], [['+c', '+c'], []]);
  site.failRead = null;
});

test('removing the repeat fails: it stays in the playlist and in the list', async () => {
  site.failEdit = (a) => a.action === 'ACTION_REMOVE_VIDEO';
  await L.setInPlaylist('PL', song('b'), true);
  await idle();
  assert.equal(sets(), 'old-a old-b old-c new1');
  assert.deepEqual([news, repeats], [['+b'], []]);
  site.failEdit = null;
  await L.setInPlaylist('PL', song('z'), true); // and later additions still work
  await idle();
  assert.match(sets(), /new2$/);
});

test('adding fails: the song no longer looks added and the caller hears about it', async () => {
  site.failEdit = () => true;
  const job = L.setInPlaylist('PL', song('x'), true);
  assert.equal(L.isSaved('x'), true);
  await assert.rejects(job);
  assert.equal(L.isSaved('x'), false);
  assert.deepEqual([news, site.reads], [['+x', '-x'], []]);
  site.failEdit = null;
  await L.setInPlaylist('PL', song('x'), true);
  await idle();
  assert.equal(sets(), 'old-a old-b old-c new1');
});

test('the site refuses a repeat by itself: same message, nothing added', async () => {
  site.refuse = true;
  await L.setInPlaylist('PL', song('a'), true, 'My list');
  assert.deepEqual([news, repeats], [['+a', '-a'], ['A in My list']]);
  assert.equal(sets(), 'old-a old-b old-c');
});

test('the same new song twice in a row: exactly one stays', async () => {
  site.slowEdit = () => new Promise((r) => later(r, 10));
  await Promise.all([1, 2, 3].map(() => L.setInPlaylist('PL', song('x'), true)));
  await L.setInPlaylist('PL', song('x'), true); // the check is still running
  await idle();
  await L.setInPlaylist('PL', song('x'), true); // and after it
  await idle();
  assert.deepEqual(site.lists.PL.filter((x) => x.id === 'x'), [e('x', 'new1')]);
});

test('several songs one after another: kept in order, repeats go, few readings', async () => {
  site.slowEdit = () => new Promise((r) => later(r, 3));
  site.slowRead = () => new Promise((r) => later(r, 10));
  await Promise.all(['x', 'a', 'y', 'c', 'z'].map((id) => L.setInPlaylist('PL', song(id), true)));
  await idle();
  assert.equal(site.lists.PL.map((x) => x.id).join(''), 'abcxyz');
  assert.equal(sets().startsWith('old-a old-b old-c'), true);
  assert.equal(repeats.length, 2);
  assert.ok(site.reads.filter((x) => x === 'VLPL').length <= 5);
});

test('the user removes the new song before the check ends', async () => {
  site.slowRead = gate();
  await L.setInPlaylist('PL', song('b'), true);
  await L.setInPlaylist('PL', song('b'), false);
  site.slowRead.open();
  await idle();
  assert.equal(sets(), 'old-a old-b old-c');
  assert.deepEqual([news, repeats, site.edits], [['+b', '-b'], [], ['add b', 'remove b new1']]);
});

test('the user removes it even before it has reached the site, then adds it again', async () => {
  site.slowEdit = gate();
  const jobs = [L.setInPlaylist('PL', song('x'), true), L.setInPlaylist('PL', song('x'), false), L.setInPlaylist('PL', song('x'), true)];
  assert.deepEqual(news, ['+x', '-x', '+x']);
  site.slowEdit.open();
  await Promise.all(jobs);
  await idle();
  assert.equal(sets(), 'old-a old-b old-c new2');
});

test('the user removes the older copy during the check: the new one must stay', async () => {
  site.slowRead = gate();
  await L.setInPlaylist('PL', song('b'), true);
  await L.removeRow('PL', { ...song('b'), setId: k('old-b') });
  site.slowRead.open(); // this answer still lists the older copy
  await idle();
  assert.equal(sets(), 'old-a old-c new1');
  assert.deepEqual(repeats, []);
});

test('taking the new song back fails: it is shown again and still checked', async () => {
  site.slowEdit = gate();
  site.failEdit = (a) => a.action === 'ACTION_REMOVE_VIDEO' && !site.edits.includes('add q');
  const added = L.setInPlaylist('PL', song('b'), true);
  const removed = L.setInPlaylist('PL', song('b'), false);
  site.slowEdit.open();
  await added;
  await assert.rejects(removed);
  assert.deepEqual(news.slice(0, 3), ['+b', '-b', '+b']);
  await idle();
  assert.equal(L.isFresh('PL', 'b'), false);
});

test('removing a row removes that very entry', async () => {
  site.lists.PL = [e('b', 's1'), e('a'), e('b', 's2')];
  await L.removeRow('PL', { ...song('b'), setId: k('s1') });
  assert.equal(sets(), 'old-a s2');
});

test('taking an old song out shows at once, and it comes back if the site refuses', async () => {
  await L.setInPlaylist('PL', song('x'), true);
  await idle();
  assert.equal(L.isSaved('x'), true);
  news = [];
  site.slowEdit = gate();
  let job = L.setInPlaylist('PL', song('x'), false);
  assert.deepEqual([news, L.isSaved('x')], [['-x'], false]);
  site.slowEdit.open();
  await job;
  assert.deepEqual([news, L.isSaved('x'), sets()], [['-x'], false, 'old-a old-b old-c']);
  site.failEdit = (a) => a.action === 'ACTION_REMOVE_VIDEO';
  job = L.setInPlaylist('PL', song('a'), false);
  assert.equal(L.isSaved('a'), false);
  await assert.rejects(job);
  assert.deepEqual([news, L.isSaved('a')], [['-x', '-a', '+a'], true]);
});

test('a list loaded while a song is on its way shows the song, and never a removed repeat', async () => {
  site.slowEdit = gate(); site.slowRead = gate();
  const job = L.setInPlaylist('PL', song('b'), true);
  const old = [{ id: 'b', setId: k('old-b') }];
  assert.deepEqual(L.patch('PL', old, true).map((s) => s.id), ['b', 'b']);
  assert.equal(L.patch('PL', old, false).length, 1); // more parts to come: it belongs to the end
  site.slowEdit.open();
  await job;
  const both = [...old, { id: 'b', setId: k('new1') }];
  assert.equal(L.patch('PL', both, true).length, 2);
  site.slowRead.open();
  await idle();
  assert.deepEqual(L.patch('PL', both, true), old);
});

test('closed before the check ended: the next start finishes it, but never removes the only copy', async () => {
  site.slowRead = gate();
  await L.setInPlaylist('PL', song('b'), true, 'My list');
  await L.setInPlaylist('PL', song('x'), true, 'My list');
  const left = store.checks;
  assert.equal(JSON.parse(left).length, 2);
  site.slowRead.open();
  await idle();
  // The same state as after a restart: both entries on the site, nothing in memory.
  site.lists.PL = [e('a'), e('b'), e('b', 'r1'), e('x', 'r2')];
  store.checks = left.replace('new1', 'r1').replace('new2', 'r2');
  news = []; repeats = [];
  await L.loadLibrary();
  await idle();
  assert.equal(sets(), 'old-a old-b r2');
  assert.deepEqual(repeats, ['B in My list']);
  // Someone has removed our entry meanwhile: the other two copies are not ours to touch.
  site.lists.PL = [e('b', 's1'), e('b', 's2')];
  store.checks = left.replace('new1', 'r9');
  await L.loadLibrary();
  await idle();
  assert.equal(sets(), 's1 s2');
});

test('a playlist is read once for all menus, and a song on its way counts as there', async () => {
  site.slowRead = gate();
  const known = (id) => new Promise((r) => { L.options(id, r).then((l) => l[0].has && r(l[0])); });
  const [a, zzz] = [known('a'), known('zzz')];
  site.slowEdit = gate();
  const job = L.setInPlaylist('PL', song('new'), true);
  assert.equal((await known('new')).has, true);
  assert.equal(site.reads.length, 1);
  site.slowRead.open(); site.slowEdit.open();
  assert.deepEqual([(await a).has, (await zzz).has], [true, false]);
  await job;
  await idle();
});

test('the number of songs follows, in all three languages', () => {
  setLang('uk');
  assert.equal(recount('Плейлист · 11 пісень', 1), 'Плейлист · 12 пісень');
  assert.equal(recount('1 пісня', 1), '2 пісні');
  assert.equal(recount('21 трек', -1), '20 треків');
  assert.equal(recount('45 хвилин', 1), '45 хвилин');
  setLang('ru');
  assert.equal(recount('5 песен', -1), '4 песни');
  setLang('en');
  assert.equal(recount('1,000 songs', -1), '999 songs');
  assert.equal(recount('2 songs', -1), '1 song');
  assert.equal(recount('5K songs', 1), '5K songs');
});
