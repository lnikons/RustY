import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';
import { later, site, song, tell } from './stand-in.mjs';

// The smart shuffle: what it adds is never in any playlist of the user, however the site calls it, and never twice.
const L = await import('../ui/js/library.js');
const Pl = await import('../ui/js/player.js');
const { Tracks } = await import('../ui/js/same.js');
await import('../ui/js/smart.js');
const { startWave } = await import('../ui/js/wave.js');
const { player } = Pl;

const wait = (ms) => new Promise((r) => later(r, ms));
const calm = async () => { for (let n = -1; n !== site.asked.length || n < 0;) { n = site.asked.length; await wait(25); } };
const load = async () => { const all = new Promise((r) => L.library.addEventListener('known', r, { once: true })); await L.loadLibrary(); await all; };
const own = (n, name = 'own') => Array.from({ length: n }, (_, i) => ({ kind: 'song', id: `${name}${i}`, title: `Own ${name} ${i}`, artists: [{ name: 'Me' }], duration: 200 + i }));
const upcoming = () => player.queue.slice(player.index + 1);
const recs = () => player.queue.filter((s) => s.rec);
let n = 0;
/** Every radio offers saved songs under all kinds of names, and a few new ones. */
const tempting = (seed) => [
  song('l1'), song('a5'), song('o3'), song('z1'), // the very same ids: liked, own, somebody's saved playlist, last page
  song('clip-a4', 'A4 (Official Video)', 'Someone'), song('live-l2', 'L2 - Live at Wembley 2019', 'Someone'), song('mv-b1', 'Someone - B1 [MV]', 'SomeoneVEVO'), song('rem-o2', 'O2 (Remastered 2011)', 'Someone'),
  ...Array.from({ length: 6 }, () => song(`new${++n}`, `Brand new ${n} for ${seed}`, `Band ${n % 9}`)),
  { ...song(`talk${n}`, `An episode ${n}`, 'Somebody talks'), talk: true },
  song('hit', 'The same hit', 'Star'), song('hit-clip', 'Star - The same hit (Official Music Video)', 'Star'),
];
const everything = () => new Tracks(Object.values(site.lists).flatMap((p) => p.songs).map((s) => ({ id: s.id, title: s.title ?? s.id, artists: [{ name: s.by ?? 'Someone' }], duration: 200 })));

beforeEach(async () => {
  Pl.setShuffle('off');
  site.radio = tempting;
  await load();
});

test('songs from playlists never become recommendations: 200 queues', async () => {
  const mine = everything();
  let total = 0;
  for (let i = 0; i < 200; i++) {
    Pl.setShuffle('off');
    Pl.playSongs(own(20, `q${i}_`), 0, 'List');
    Pl.setShuffle('smart');
    await wait(1);
    for (let k = 0; k < 40 && !recs().length; k++) await wait(2);
    await wait(2);
    for (const s of recs()) { total++; assert.equal(mine.has(s), false, `${s.id} ${s.title} is in a playlist`); assert.ok(!s.id.startsWith('talk'), 'a podcast'); }
    assert.equal(new Set(player.queue.map((s) => s.id)).size, player.queue.length);
  }
  assert.ok(total > 300, `only ${total} recommendations`);
});

test('now and then, not one after another; marked; own songs all stay', async () => {
  Pl.playSongs(own(30), 0, 'List');
  Pl.setShuffle('smart');
  await calm();
  for (let i = 0; i < 26; i++) { Pl.next(true); await calm(); }
  const line = player.queue.map((s) => (s.rec ? 'R' : 'o')).join('');
  assert.ok(!line.slice(0, 30).includes('RR'), line);
  assert.ok(recs().length >= 6, line);
  assert.equal(player.queue.filter((s) => !s.rec).length, 30);
  assert.equal(new Tracks(recs()).has({ id: '-', title: 'The same hit', artists: [{ name: 'Star' }] }) && recs().filter((s) => s.id.startsWith('hit')).length > 1, false, 'the hit came twice');
});

test('nothing is recommended while the playlists are not known', async () => {
  site.lists.PLa.songs.push(song('x'));
  site.down = true;
  await load();
  site.radio = () => { throw new Error('no'); };
  Pl.playSongs(own(12), 0, 'List');
  Pl.setShuffle('smart');
  await calm();
  assert.equal(recs().length, 0);
});

test('a song that turns up in a playlist later leaves the queue; one saved by hand becomes the user’s own', async () => {
  Pl.playSongs(own(24), 0, 'List');
  Pl.setShuffle('smart');
  await calm();
  const [a, b] = upcoming().filter((s) => s.rec);
  await L.setLiked(b, true);
  assert.equal(player.queue.find((s) => s.id === b.id)?.rec, undefined);
  site.lists.PLa.songs.push(song(a.id, a.title, a.artists[0].name)); // added on another device
  await load();
  await wait(450);
  await calm();
  assert.equal(player.queue.some((s) => s.id === a.id), false);
});

test('off removes what was recommended and is still to come', async () => {
  Pl.playSongs(own(24), 0, 'List');
  Pl.setShuffle('smart');
  await calm();
  assert.ok(recs().length);
  Pl.setShuffle('off');
  assert.deepEqual(player.queue.map((s) => s.id), own(24).map((s) => s.id));
});

test('when the list ends, only new songs go on', async () => {
  const mine = everything();
  Pl.playSongs(own(3), 0, 'List');
  Pl.setShuffle('smart');
  await calm();
  for (let i = 0; i < 6; i++) { Pl.next(true); await calm(); }
  assert.ok(player.queue.length > 6);
  for (const s of player.queue.slice(3)) { assert.equal(s.rec, true); assert.equal(mine.has(s), false, s.title); }
});

test('the stream: starts by itself, goes on for 100 songs without a repeat, and skipping an artist takes them away', async () => {
  site.radio = (seed) => Array.from({ length: 25 }, (_, i) => ({ ...song(i % 5 ? `w${++n}` : `talk${++n}`, `Wave ${n} ${seed}`, `Group ${n % 12}`), talk: !(i % 5) }));
  await startWave();
  assert.equal(player.wave, true);
  assert.ok(site.loaded.at(-1), 'plays at once');
  for (let i = 0; i < 100; i++) { await calm(); assert.ok(upcoming().length > 0, `ran dry at ${i}`); Pl.next(true); }
  assert.equal(new Set(player.queue.map((s) => s.id)).size, player.queue.length);
  assert.equal(player.queue.slice(1).some((s) => s.id.startsWith('talk')), false, 'a podcast in the stream');
  const names = player.queue.map((s) => s.artists[0].name);
  assert.equal(names.slice(1).some((x, i) => x === names[i]), false, 'the same artist twice in a row');
  await calm();
  const now = Pl.current();
  for (const time of [0.5, 1.5]) tell('state', { id: now.id, state: 1, time, duration: 200 });
  Pl.next();
  assert.equal(upcoming().some((s) => s.artists[0].name === now.artists[0].name), false);
});
