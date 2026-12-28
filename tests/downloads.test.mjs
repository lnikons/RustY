import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { site, song, tell } from './stand-in.mjs';

const sent = [];
const { invoke } = globalThis.window.__TAURI__.core;
globalThis.window.__TAURI__.core.invoke = async (cmd, args = {}) => { if (['download', 'undownload', 'fresh'].includes(args.msg?.op)) sent.push(args.msg); if (args.msg?.op === 'probe') return void setImmediate(() => tell('probe', site.reach !== false)); return invoke(cmd, args); };
const D = await import('../ui/js/downloads.js');
const { net, setOnline, engine } = await import('../ui/js/bridge.js');
const Pl = await import('../ui/js/player.js');
const S = await import('../ui/js/settings.js');
const { player } = Pl;

const s = (id) => ({ kind: 'song', id, title: 'Song ' + id, artists: [{ name: 'Someone' }], album: { id: 'a', name: 'Album' }, image: '', time: '3:00', duration: 180 });
const ids = (n) => Array.from({ length: n }, (_, i) => 'v' + i);
const ready = (more = {}) => tell('ready', { loggedIn: true, player: true, user: 'me', premium: true, kept: false, ...more });
const page = (list, { all = false, gone = [] } = {}) => tell('downloads', { all, gone, list: list.map(([id, state, part = 0]) => ({ id, state, part, size: 1000, title: 'From the page', by: 'Page', seconds: 65, image: '' })) });
const events = [];
D.downloads.addEventListener('failed', (e) => events.push('failed ' + e.detail.song.id));
player.addEventListener('away', () => events.push('away'));
const tick = () => new Promise((r) => setImmediate(() => setImmediate(() => setImmediate(r))));

beforeEach(() => {
  ready();
  setOnline(true);
  page([], { all: true, gone: [] });
  D.remove([...D.ready(), ...D.unfinished()].map((d) => d.id));
  page([], { all: true });
  sent.length = events.length = 0;
  site.reach = true;
  site.loaded = [];
  Object.assign(player, { queue: [], index: -1, playing: false, loading: false, repeat: 'off', shuffle: false, smart: false, wave: false, patient: false });
  S.set('autoplay', false);
});

test('only the live page of a signed-in user can say that there is no Premium', () => {
  assert.equal(D.blocked(), '');
  ready({ premium: false, kept: true }); // the kept page, without a connection
  assert.equal(D.blocked(), '');
  setOnline(false);
  assert.equal(D.blocked(), '');
  ready({ premium: null }); // the site didn't say
  assert.equal(D.blocked(), '');
  ready({ premium: false });
  assert.equal(D.blocked(), 'premium');
  setOnline(false);
  assert.equal(D.blocked(), 'premium');
  ready({ premium: false, user: 'other' });
  ready({ premium: true });
  assert.equal(D.blocked(), '');
  ready({ loggedIn: false, premium: false, user: '' });
  assert.equal(D.blocked(), 'login');
});

test('a song goes from asked to here, with progress on the way', () => {
  assert.equal(D.download([s('v1'), s('v2'), s('v1')]), 2);
  assert.deepEqual(sent, [{ op: 'download', ids: ['v1', 'v2'] }]);
  assert.equal(D.stateOf('v1').state, 'asked');
  page([], { all: true }); // the page's list doesn't have them yet
  assert.equal(D.unfinished().length, 2);
  page([['v1', 'loading', 0.4], ['v2', 'queued']]);
  assert.equal(D.stateOf('v1').part, 0.4);
  assert.deepEqual(D.among([s('v1'), s('v2'), s('v3')]), { done: 0, busy: 2 });
  page([['v1', 'done', 1]]);
  assert.ok(D.isHere('v1') && !D.isHere('v2'));
  assert.equal(D.ready()[0].song.album.name, 'Album'); // our own details, not the page's
  assert.equal(D.download([s('v1')]), 0);
});

test('canceled and removed songs don’t come back from a late answer', () => {
  D.download([s('v1')]);
  page([['v1', 'loading', 0.5]]);
  D.remove(['v1']);
  assert.deepEqual(sent.at(-1), { op: 'undownload', ids: ['v1'] });
  page([['v1', 'loading', 0.6]]);
  assert.equal(D.stateOf('v1'), undefined);
  page([], { gone: ['v1'] });
  D.download([s('v1')]);
  page([['v1', 'loading', 0.1]]);
  assert.equal(D.stateOf('v1').state, 'loading');
});

const wait = (ms) => new Promise((r) => { const end = Date.now() + ms; const look = () => (Date.now() < end ? setImmediate(look) : r()); look(); });
test('a failed one gets one more try, then says so once and can be asked for again', async () => {
  D.download([s('v1'), s('v2')]);
  page([['v1', 'loading', 0.5], ['v2', 'done', 1]]);
  tell('download-failed', { id: 'v1', reason: 'x' });
  page([['v1', 'failed']]);
  await wait(3100);
  assert.deepEqual(sent.filter((m) => m.op === 'download').map((m) => m.ids), [['v1', 'v2'], ['v1']]);
  assert.deepEqual(events, []);
  page([['v1', 'queued']]);
  page([['v1', 'failed']]);
  tell('download-failed', { id: 'v1', reason: 'x' });
  await tick();
  assert.deepEqual(events, ['failed v1']);
  assert.ok(D.isHere('v2'));
  assert.equal(D.download([s('v1')]), 1);
  assert.equal(D.stateOf('v1').state, 'asked');
});

test('a download cut by a lost connection goes on when it returns, without a complaint', async () => {
  D.download([s('v1')]);
  page([['v1', 'loading', 0.5]]);
  site.reach = false;
  page([['v1', 'failed']]);
  await tick();
  assert.equal(D.stateOf('v1').state, 'paused');
  assert.equal(net.online, false);
  site.reach = true;
  tell('probe', true);
  assert.equal(D.stateOf('v1').state, 'asked');
  assert.deepEqual(sent.at(-1), { op: 'download', ids: ['v1'] });
  page([['v1', 'done', 1]]);
  assert.ok(D.isHere('v1'));
  assert.deepEqual(events, []);
});

test('a queue that stands still is asked for again, a moving one is left alone', async () => {
  D.download([s('v1'), s('v2')]);
  page([['v1', 'loading', 0.5], ['v2', 'queued']]);
  D.nudge(Date.now() + 120e3);
  assert.equal(D.stateOf('v2').state, 'queued');
  page([['v1', 'done', 1]]);
  D.nudge(Date.now() + 30e3);
  assert.equal(D.stateOf('v2').state, 'queued');
  D.nudge(Date.now() + 120e3);
  await wait(3100);
  assert.deepEqual(sent.at(-1), { op: 'download', ids: ['v2'] });
  assert.equal(D.stateOf('v2').state, 'asked');
  assert.ok(D.isHere('v1'));
});

test('songs the page has and we forgot are taken from the page', () => {
  page([['x1', 'done', 1]], { all: true });
  const { song: x } = D.stateOf('x1');
  assert.deepEqual([x.title, x.artists[0].name, x.time], ['From the page', 'Page', '1:05']);
});

test('found by title, artist or album without a connection', () => {
  page([['v1', 'done']], { all: true });
  D.remove(['v1']); page([], { gone: ['v1'] });
  D.download([s('v1'), s('v2')]);
  page([['v1', 'done', 1], ['v2', 'loading', 0.1]]);
  assert.deepEqual(D.find('song album').map((x) => x.id), ['v1']);
  assert.deepEqual(D.find('nothing'), []);
});

const have = (...list) => { D.download(list.map(s)); page(list.map((id) => [id, 'done', 1])); };
test('without a connection the queue goes on with downloaded songs only, and nothing is lost', () => {
  have('v2', 'v5');
  setOnline(false);
  Pl.playSongs(ids(8).map(s), 2);
  assert.equal(Pl.current().id, 'v2');
  Pl.next();
  assert.equal(Pl.current().id, 'v5');
  Pl.prev();
  assert.equal(Pl.current().id, 'v2');
  assert.deepEqual(player.queue.map((x) => x.id), ids(8));
  Pl.next(); Pl.next();
  assert.equal(Pl.current().id, 'v5');
  assert.equal(player.playing, false);
  assert.deepEqual(events, ['away']);
});

test('a song that isn’t here is not started and doesn’t disturb what plays', () => {
  have('v2');
  setOnline(false);
  Pl.playSongs([s('v2')], 0);
  Pl.playSongs(ids(5).map(s), 3);
  assert.equal(Pl.current().id, 'v2');
  Pl.playSongs([s('v7'), s('v8')], null);
  assert.equal(Pl.current().id, 'v2');
  assert.deepEqual(events, ['away', 'away']);
});

test('shuffled without a connection: every order starts with a song that can play', () => {
  have('v2', 'v5', 'v6');
  setOnline(false);
  const firsts = new Set();
  for (let i = 0; i < 60; i++) {
    Pl.playSongs(ids(8).map(s), null, 'x', { shuffle: true });
    assert.ok(D.isHere(Pl.current().id));
    assert.deepEqual(player.queue.map((x) => x.id).sort(), ids(8));
    firsts.add(Pl.current().id);
  }
  assert.equal(firsts.size, 3);
});

test('an error because the connection is gone skips to a downloaded song, not to the next broken one', async () => {
  have('v3');
  Pl.playSongs(ids(5).map(s), 0);
  site.reach = false;
  tell('error', { id: 'v0', code: 5, own: false });
  await tick();
  assert.equal(net.online, false);
  assert.equal(Pl.current().id, 'v3');
});

test('back online the kept page gives way to the real one: at once for a song that isn’t here, never under a playing one', async () => {
  have('v1');
  ready({ kept: true });
  assert.equal(net.online, false);
  Pl.playSongs(ids(3).map(s), 1);
  assert.equal(site.loaded.at(-1), 'v1');
  tell('state', { id: 'v1', state: 1, time: 1, duration: 100 });
  tell('probe', true);
  assert.equal(net.online, true);
  assert.equal(sent.filter((m) => m.op === 'fresh').length, 0);
  Pl.next();
  assert.equal(sent.filter((m) => m.op === 'fresh').length, 1);
  assert.equal(engine.player, false);
  assert.equal(site.loaded.at(-1), 'v1');
  ready({ player: false });
  tell('player');
  assert.equal(site.loaded.at(-1), 'v2');
});
