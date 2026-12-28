import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';
import { later, site, song } from './stand-in.mjs';

// What the app knows about the user's playlists: the check mark, starting without waiting, and which tracks are "already mine".
const L = await import('../ui/js/library.js');
const { keys, Tracks } = await import('../ui/js/same.js');

const known = () => new Promise((r) => L.library.addEventListener('known', r, { once: true }));
beforeEach(async () => {
  const all = known();
  await L.loadLibrary();
  await all;
});

test('every playlist is known, also those behind the first page, and every song of each', () => {
  assert.deepEqual(L.library.playlists.map((p) => p.id), ['PLa', 'PLb', 'PLother', 'PLlast']);
  assert.deepEqual(L.songsOf('PLa').map((x) => x.id), ['a1', 'a2', 'a3', 'a4', 'a5']);
  assert.equal(L.isOwn('PLlast'), true);
  assert.equal(L.isOwn('PLother'), false);
});

test('check mark: in any own playlist or liked; not for somebody else’s playlist in the library', () => {
  for (const id of ['a5', 'b1', 'z1', 'l3']) assert.equal(L.isSaved(id), true, id);
  for (const id of ['o1', 'x']) assert.equal(L.isSaved(id), false, id);
});

test('the mark follows adding and removing at once, and comes back when the site refuses', async () => {
  const job = L.setLiked({ id: 'x', title: 'X' }, true);
  assert.equal(L.isSaved('x'), true);
  await job;
  assert.deepEqual(L.songsOf('LM').map((x) => x.id), ['x', 'l1', 'l2', 'l3']);
  site.failLike = true;
  const bad = L.setLiked({ id: 'y', title: 'Y' }, true);
  assert.equal(L.isSaved('y'), true);
  await assert.rejects(bad);
  assert.equal(L.isSaved('y'), false);
  const off = L.setLiked({ id: 'x' }, false);
  assert.equal(L.isSaved('x'), false);
  await assert.rejects(off);
  assert.equal(L.isSaved('x'), true);
});

test('a deleted playlist is told apart from a missing connection', async () => {
  delete site.lists.PLb;
  assert.equal(await L.isLost('PLb'), true);
  assert.equal(L.isSaved('b1'), false); // its songs are not saved any more
  assert.equal(await L.isLost('PLa'), false);
  site.down = true;
  assert.equal(await L.isLost('PLlast'), false);
  assert.equal(await L.isLost('PLb'), false);
  assert.equal(await L.isLost('LM'), false);
});

test('all tracks: from own and saved playlists and liked songs, whatever the id', async () => {
  const mine = await L.allTracks();
  for (const id of ['a5', 'b1', 'o3', 'l1', 'z1']) assert.equal(mine.has({ id, title: '?', artists: [] }), true, id);
  assert.equal(mine.has({ id: 'new', title: 'A3 (Official Video)', artists: [{ name: 'Someone' }] }), true);
  assert.equal(mine.has({ id: 'new', title: 'Something else', artists: [{ name: 'Someone' }], duration: 100 }), false);
  await L.setLiked({ id: 'q', title: 'Fresh like', artists: [{ name: 'Band' }] }, true);
  assert.equal(L.isTrackSaved({ id: 'other', title: 'Fresh like', artists: [{ name: 'Band' }] }), true);
});

test('when a playlist can’t be read, nobody claims to know all tracks', async () => {
  site.down = true;
  const all = known();
  await L.loadLibrary();
  await all;
  assert.equal(await L.allTracks(), null);
});

test('a playlist of the library starts at once, whole and shuffled, before the site answers; then it is brought up to date', async () => {
  const Pl = await import('../ui/js/player.js');
  const { playTarget } = await import('../ui/js/start.js');
  const ids = () => Pl.player.queue.map((s) => s.id);
  // Changed on another device since it was read, which was a while ago.
  site.lists.PLa.songs = [song('a1'), song('a2'), song('a4'), song('a5'), song('a6')];
  const now = Date.now;
  Date.now = () => now() + 10 * 60e3;
  site.asked.length = 0;
  site.loaded.length = 0;
  const orders = new Set();
  const job = playTarget({ type: 'playlist', id: 'PLa' }, 'A', { shuffle: true });
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  assert.deepEqual([...ids()].sort(), ['a1', 'a2', 'a3', 'a4', 'a5']);
  assert.equal(site.loaded.length, 1);
  assert.equal(Pl.current().id, site.loaded[0]);
  await job;
  await new Promise((r) => later(r, 60));
  Date.now = now;
  const left = ids().filter((id) => id !== Pl.current().id || id !== 'a3').sort();
  assert.deepEqual(left, ['a1', 'a2', 'a4', 'a5', 'a6']);
  for (let i = 0; i < 12; i++) { await playTarget({ type: 'playlist', id: 'PLa' }, 'A', { shuffle: true }); orders.add(ids().join()); }
  assert.ok(orders.size > 9);
  Pl.setShuffle('off');
});

test('the same track under other names', () => {
  const t = (title, by, duration) => ({ id: title + by, title, artists: [].concat(by).map((name) => ({ name })), duration });
  const mine = new Tracks([
    t('Bohemian Rhapsody - Remastered 2011', 'Queen', 354), t('Обійми', 'Океан Ельзи', 224), t('Get Lucky (feat. Pharrell Williams & Nile Rodgers)', 'Daft Punk', 369),
    t('Hello', 'Adele', 295), t('Плакала', 'KAZKA', 227), t('(I Can’t Get No) Satisfaction', 'The Rolling Stones', 223), t('Café del Mar', 'Energy 52', 400),
  ]);
  const same = [t('Queen – Bohemian Rhapsody (Official Video Remastered)', 'Queen Official', 360), t('Океан Ельзи - Обійми (official video)', 'Океан Ельзи', 260), t('Get Lucky', 'Daft Punk', 248),
    t('Hello (Live at the Royal Albert Hall)', 'AdeleVEVO', 310), t('KAZKA — ПЛАКАЛА [OFFICIAL VIDEO]', 'Best Music', 230), t('Plakala', 'KAZKA', 227), t('Satisfaction', 'Rolling Stones', 250), t('Cafe Del Mar (Three \'N One Remix)', 'Energy 52', 500)];
  const other = [t('Hello', 'Lionel Richie', 250), t('Someone Like You', 'Adele', 285), t('Свята', 'KAZKA', 200), t('Radio Ga Ga', 'Queen', 343)];
  for (const x of same) assert.equal(mine.has(x), true, x.title + ' ' + JSON.stringify(keys(x)));
  for (const x of other) assert.equal(mine.has(x), false, x.title);
});
