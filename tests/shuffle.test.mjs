import assert from 'node:assert/strict';
import test, { after, beforeEach } from 'node:test';

// A stand-in for the app and the site: lists of songs that come in parts of 100, with answers slow enough to overlap.
const later = setTimeout;
globalThis.setTimeout = (f, ms, ...a) => later(f, Math.min(ms, 20), ...a).unref();
const every = setInterval;
globalThis.setInterval = (...a) => every(...a).unref();
// The app's timers don't hold the process, so this one does until the last test is over (Node 22 leaves at once otherwise).
const alive = every(() => {}, 1000);
after(() => clearInterval(alive));
console.error = () => {};
const store = globalThis.localStorage = {};
globalThis.document = { documentElement: {}, hidden: false, addEventListener() {}, querySelectorAll: () => [] };
let on;
const site = { size: 0, fail: () => false, asked: [], radio: [] };
const row = (i) => ({ musicResponsiveListItemRenderer: { playlistItemData: { videoId: `s${i}`, playlistSetVideoId: `e${i}` }, flexColumns: [{ musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: `s${i}` }] } } }] } });
const part = (from) => [...Array.from({ length: Math.min(100, site.size - from) }, (_, i) => row(from + i)), ...(from + 100 < site.size ? [{ continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: String(from + 100) } } } }] : [])];
function answer({ ep, body }) {
  site.asked.push(body.browseId ?? body.continuation ?? ep);
  if (site.fail(body)) return { error: 'HTTP 500' };
  if (body.continuation) return { data: { onResponseReceivedActions: [{ appendContinuationItemsAction: { continuationItems: part(Number(body.continuation)) } }] } };
  if (body.browseId === 'VLPL' || body.browseId === 'MPREbig') return { data: { musicResponsiveHeaderRenderer: { title: { simpleText: 'x' } }, [body.browseId === 'VLPL' ? 'musicPlaylistShelfRenderer' : 'musicShelfRenderer']: { contents: part(0) } } };
  if (ep === 'next') return { data: { playlistPanelRenderer: { contents: site.radio.map((id) => ({ playlistPanelVideoRenderer: { videoId: id, title: { simpleText: id } } })) } } };
  return { data: {} };
}
globalThis.window = { __TAURI__: {
  window: { getCurrentWindow: () => ({}) },
  event: { listen: async (n, fn) => { if (n === 'engine') on = (kind, payload) => fn({ payload: { kind, payload } }); } },
  core: { invoke: async (_, { msg } = {}) => {
    if (msg?.op === 'hello') on('ready', { loggedIn: true, player: true });
    if (msg?.op === 'api') setImmediate(() => on('reply', { id: msg.id, ...answer(msg) }));
  } },
} };
const O = await import('../ui/js/order.js');
const H = await import('../ui/js/history.js');
const S = await import('../ui/js/settings.js');
const A = await import('../ui/js/api.js');
const Pl = await import('../ui/js/player.js');
const { playPage, playTarget } = await import('../ui/js/start.js');
const { player } = Pl;

const song = (i) => ({ kind: 'song', id: `s${i}`, title: `s${i}`, artists: [{ name: 'x' }] });
const list = (n, from = 0) => Array.from({ length: n }, (_, i) => song(from + i));
const ids = () => player.queue.map((s) => s.id);
const whole = (n) => list(n).map((s) => s.id).sort();
const same = (n) => assert.deepEqual(ids().sort(), whole(n));
const TARGETS = [{ type: 'playlist', id: 'PL' }, { type: 'album', id: 'MPREbig' }];
const open = async (target) => { const c = target.type === 'album' ? await A.album(target.id) : await A.playlist(target.id); return { ...c, id: target.id, kind: target.type, songs: c.tracks }; };

beforeEach(() => { Object.assign(site, { size: 0, fail: () => false, asked: [], radio: [] }); player.repeat = 'off'; S.set('fair', 'small'); S.set('autoplay', false); Pl.setShuffle('off'); });

test('every press gives a new order of all songs, none lost, none twice', () => {
  for (const n of [2, 3, 5, 12, 100]) {
    const songs = list(n);
    let before = '';
    for (let i = 0; i < 60; i++) {
      Pl.playSongs(songs, null, 'x', { shuffle: true });
      same(n);
      assert.notEqual(ids().join(), before);
      before = ids().join();
    }
  }
  Pl.playSongs(list(1), null, 'x', { shuffle: true });
  assert.deepEqual(ids(), ['s0']);
});

test('long lists that come in parts: complete, and shuffled all the way through', async () => {
  site.size = 730;
  for (const target of TARGETS) {
    const page = await open(target);
    const orders = [];
    for (let i = 0; i < 5; i++) { await playPage(page, null, { shuffle: true }); same(730); orders.push(ids()); }
    for (let i = 0; i < 5; i++) { await playTarget(target, 'x', { shuffle: true }); same(730); orders.push(ids()); }
    assert.equal(new Set(orders.map(String)).size, 10);
    // In 0.1.4 everything after the first part came in the same order every time.
    assert.equal(new Set(orders.map((o) => o.slice(100).join())).size, 10);
    for (const o of orders) assert.notDeepEqual(o.slice(100), o.slice(100).sort((a, b) => a.slice(1) - b.slice(1)));
    // Songs of later parts are spread over the whole queue, not kept for the end.
    const late = orders.flatMap((o) => o.slice(1, 101)).filter((id) => Number(id.slice(1)) >= 100).length / (100 * orders.length);
    assert.ok(late > 0.75, `${late} of the first hundred come from later parts, 0.86 expected`);
  }
});

test('more parts loaded by scrolling meanwhile: still nothing lost or twice', async () => {
  site.size = 430;
  const page = await open(TARGETS[0]);
  const playing = playPage(page, null, { shuffle: true });
  const c = await A.more(page.next); // the page itself loads its next part
  page.songs.push(...c.items); page.next = c.next;
  await playing;
  same(430);
  await playPage(page, null, { shuffle: true }); // and now it starts with two parts
  same(430);
});

test('songs already played stay, the current one goes on while parts arrive', async () => {
  site.size = 300;
  let n = 0;
  player.addEventListener('queue', () => { if (player.arriving && n++ < 2) Pl.next(); });
  await playTarget(TARGETS[0], 'x', { shuffle: true });
  assert.equal(player.index, 2);
  same(300);
});

test('a part that fails is asked for again; if it never comes the user hears about it', async () => {
  site.size = 350;
  let left = 2;
  site.fail = (b) => b.continuation === '200' && left-- > 0;
  await playTarget(TARGETS[0], 'x', { shuffle: true });
  same(350);
  let cut = 0;
  player.addEventListener('cut', () => cut++);
  site.fail = (b) => b.continuation === '200';
  await playTarget(TARGETS[0], 'x', { shuffle: true });
  assert.deepEqual([cut, ids().length], [1, 200]);
  site.fail = () => true;
  await assert.rejects(playTarget(TARGETS[0], 'x', { shuffle: true }));
});

test('starting something else stops the parts of the first list', async () => {
  site.size = 500;
  const first = playTarget(TARGETS[0], 'x', { shuffle: true });
  await new Promise((r) => player.addEventListener('song', r, { once: true }));
  Pl.playSongs(list(3, 1000), 0, 'y');
  await first;
  await new Promise((r) => later(r, 30));
  assert.equal(player.queue.length, 3);
});

test('off brings back the order of the list; songs added by hand survive', async () => {
  site.size = 250;
  await playTarget(TARGETS[0], 'x', { shuffle: true });
  Pl.playNext(song(9001));
  Pl.enqueue([song(9002)]);
  const now = Pl.current().id;
  Pl.setShuffle('off');
  assert.equal(Pl.current().id, now);
  assert.deepEqual(ids().filter((x) => !/900/.test(x)), list(250).map((s) => s.id));
  assert.equal(ids().filter((x) => /9001|9002/.test(x)).length, 2);
  Pl.setShuffle('on');
  assert.equal(Pl.current().id, now);
  assert.equal(new Set(ids()).size, 252);
});

test('picked song first; without shuffle the list keeps its order', async () => {
  site.size = 230;
  const page = await open(TARGETS[0]);
  await playPage(page, 7, { shuffle: true });
  assert.equal(ids()[0], 's7'); same(230);
  await playPage(page, 7, { shuffle: false });
  assert.deepEqual([ids(), player.index], [list(230).map((s) => s.id), 7]);
});

test('repeating a shuffled list: a new order each round, and not the same song twice in a row', () => {
  player.repeat = 'all';
  Pl.playSongs(list(6), null, 'x', { shuffle: true });
  for (let round = 0; round < 40; round++) {
    const before = ids();
    for (let i = 0; i < 6; i++) Pl.next(true);
    assert.equal(player.index, 0);
    assert.notEqual(ids()[0], before.at(-1));
    assert.notDeepEqual(ids(), before);
    same(6);
  }
});

test('a list started from memory is brought up to date', () => {
  for (const shuffle of [true, false]) {
    Pl.playSongs(list(150), null, 'x', { shuffle, origin: 'PL' });
    const now = Pl.current().id;
    const fresh = [song(777), ...list(150).filter((s) => s.id !== 's140' || now === 's140'), song(888)];
    Pl.refreshed(fresh, 'PL');
    assert.equal(Pl.current().id, now);
    assert.deepEqual(ids().sort(), fresh.map((s) => s.id).sort());
    if (!shuffle) assert.deepEqual(ids(), fresh.map((s) => s.id));
  }
});

const setHistory = (hours) => { for (const [id, h] of Object.entries(hours)) { H.heard({ id, artists: [] }); H.ofSong(id)[0] -= Math.round(h * 3600); } };
/** The odds between two songs in one draw are exactly the ratio of their weights. */
const odds = (runs, a, b, songs) => {
  let first = 0;
  for (let i = 0; i < runs; i++) { Pl.playSongs(songs, null, 'x', { shuffle: true }); if (ids().indexOf(a) < ids().indexOf(b)) first++; }
  return first / (runs - first);
};

test('the advantage of songs not heard for long matches each of the four choices', () => {
  // s0 has just played, s1 half an hour ago … s4 never. 120 000 orders: the odds are known to about ±2 % (3 sigma).
  setHistory({ s0: 0, s1: 5, s2: 24 * 5, s3: 24 * 60 });
  assert.deepEqual([H.hoursSince('s0') < 0.01, H.hoursSince('s4')], [true, Infinity]);
  const songs = list(5);
  const RANGE = { off: [0, 0], small: [0.20, 0.25], medium: [0.50, 0.60], full: [0.90, 1.00] };
  for (const [mode, [low, high]] of Object.entries(RANGE)) {
    S.set('fair', mode);
    assert.ok(O.CAPS[mode] >= low && O.CAPS[mode] <= high);
    const gain = odds(120000, 's4', 's0', songs) - 1; // never played against just played: the full advantage
    assert.ok(Math.abs(gain - O.CAPS[mode]) < 0.03 + 0.02 * O.CAPS[mode], `${mode}: +${(gain * 100).toFixed(1)} %`);
    console.log(`  ${mode}: chances of a song never played +${(gain * 100).toFixed(1)} % (allowed ${low * 100}–${high * 100} %)`);
  }
});

test('the longer ago, the bigger the advantage, up to the limit', () => {
  const w = [0, 1, 5, 24, 24 * 7, 24 * 30, 24 * 365, Infinity].map((h) => O.weight(h, O.CAPS.full));
  assert.equal(w[0], 1);
  for (let i = 1; i < 6; i++) assert.ok(w[i] > w[i - 1]);
  assert.deepEqual(w.slice(5), [1.95, 1.95, 1.95]);
  assert.ok([0, 5, Infinity].every((h) => O.weight(h, O.CAPS.off) === 1));
});

test('songs that arrive later get the same chances as those of the first part', async () => {
  // 101 songs in two parts. The last one, alone in the second part, must be equally likely in every quarter of the queue.
  site.size = 101;
  S.set('fair', 'off');
  const page = await open(TARGETS[0]);
  const quarter = [0, 0, 0, 0];
  for (let i = 0; i < 1500; i++) { await playPage(page, null, { shuffle: true }); const at = ids().indexOf('s100'); if (at > 0) quarter[Math.floor((at - 1) / 25)]++; }
  for (const n of quarter) assert.ok(Math.abs(n - 375) < 75, String(quarter));
});

test('history: what counts as heard, and it survives a restart', async () => {
  Pl.playSongs([{ ...song(501), duration: 200 }, { ...song(502), duration: 200 }], 0, 'x');
  const play = (id, from, to) => { for (let t = from; t <= to; t += 0.5) on('state', { id, ad: false, state: 1, time: t, duration: 200 }); };
  play('s501', 0, 8);
  assert.equal(H.hoursSince('s501'), Infinity);
  Pl.next(); // left after 8 seconds
  assert.deepEqual(H.ofSong('s501').slice(1), [0, 1]);
  on('state', { id: 's502', ad: false, state: 1, time: 0, duration: 200 });
  on('state', { id: 's502', ad: false, state: 1, time: 150, duration: 200 }); // a jump by hand is not listening
  assert.equal(H.hoursSince('s502'), Infinity);
  play('s502', 150, 170);
  assert.ok(H.hoursSince('s502') < 0.01);
  assert.equal(H.ofSong('s502')[1], 1);
  const again = await import('../ui/js/history.js?restart');
  assert.deepEqual(again.ofSong('s502'), H.ofSong('s502'));
  assert.deepEqual(again.ofArtist('x').slice(1), H.ofArtist('x').slice(1));
});

test('a restart keeps the queue, the song and the shuffle', async () => {
  site.size = 900;
  await playTarget(TARGETS[0], 'My list', { shuffle: true });
  Pl.setShuffle('smart');
  Pl.next();
  const before = [ids(), player.index, player.source, Pl.shuffleMode()];
  Object.assign(player, { queue: [], index: -1, shuffle: false, smart: false, source: '' });
  Pl.restore();
  assert.deepEqual([ids(), player.index, player.source, Pl.shuffleMode()], before);
  Pl.setShuffle('off');
  assert.deepEqual(ids(), list(900).map((s) => s.id));
});

test('settings and queue left by 0.1.4 are taken over', async () => {
  store.queue = JSON.stringify({ queue: list(4), index: 2, source: 'old' });
  Pl.restore();
  assert.deepEqual([ids(), player.index, player.wave], [['s0', 's1', 's2', 's3'], 2, false]);
  Pl.setShuffle('on'); same(4);
  Pl.setShuffle('off');
  assert.deepEqual(ids(), ['s0', 's1', 's2', 's3']);
  store.settings = JSON.stringify({ lang: 'ru', accent: 'own', welcomed: true });
  const s = await import('../ui/js/settings.js?old');
  assert.deepEqual([s.get('lang'), s.get('accent'), s.get('fair')], ['ru', 'own', 'small']);
});
