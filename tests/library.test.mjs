import assert from 'node:assert/strict';
import test from 'node:test';

// A stand-in for Tauri: answers each request like YouTube Music would.
// The app's own long timeouts must not keep the test run alive.
const wait = setTimeout;
globalThis.setTimeout = (...a) => wait(...a).unref();
let onEngine;
let calls = [];
let reply = () => ({});
globalThis.window = { __TAURI__: {
  window: { getCurrentWindow: () => ({}) },
  event: { listen: async (_, fn) => { onEngine = (payload) => fn({ payload }); } },
  core: { invoke: async (cmd, { msg } = {}) => {
    if (msg?.op === 'hello') onEngine({ kind: 'ready', payload: { loggedIn: true, player: true } });
    if (msg?.op !== 'api') return;
    calls.push(msg);
    const data = await reply(msg);
    onEngine({ kind: 'reply', payload: { id: msg.id, data } });
  } },
} };
const L = await import('../ui/js/library.js');

const songs = (...ids) => ({ musicResponsiveHeaderRenderer: { title: { simpleText: 'x' } }, musicPlaylistShelfRenderer: { contents: ids.map((id) => ({ musicResponsiveListItemRenderer: {
  playlistItemData: { videoId: id, playlistSetVideoId: 'SET_' + id }, flexColumns: [{ musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: id }] } } }] } })) } });
const menu = (id) => ({ playlistAddToOptionRenderer: { playlistId: id, title: { simpleText: id } } });
const refusal = { status: 'STATUS_FAILED', actions: [{ button: { playlistEditEndpoint: { actions: [{ action: 'ACTION_ADD_VIDEO', dedupeOption: 'DEDUPE_OPTION_SKIP' }] } } }] };
const edits = () => calls.filter((c) => c.ep === 'browse/edit_playlist').map((c) => c.body.actions[0]);
const known = (video) => new Promise((r) => { L.options(video, r); });

test('adding asks the site to check for duplicates, and a duplicate is not an error', async () => {
  calls = [];
  reply = () => ({ status: 'STATUS_SUCCEEDED', playlistEditResults: [{ playlistEditVideoAddedResultData: { setVideoId: 'S' } }] });
  assert.deepEqual(await L.setInPlaylist('PL1', 'v', true), { already: false });
  assert.deepEqual(edits(), [{ action: 'ACTION_ADD_VIDEO', addedVideoId: 'v' }]);
  reply = () => refusal;
  assert.deepEqual(await L.setInPlaylist('PL1', 'v', true), { already: true });
  reply = () => ({ status: 'STATUS_FAILED' });
  await assert.rejects(L.setInPlaylist('PL1', 'v', true));
});

test('a playlist is read once for all menus, and keeps changes made meanwhile', async () => {
  calls = [];
  let finish;
  const slow = new Promise((r) => (finish = r));
  reply = (m) => (m.ep.includes('get_add_to') ? { a: [menu('PL2')] } : m.ep === 'browse' ? slow.then(() => songs('a', 'b')) : { status: 'STATUS_SUCCEEDED', x: { setVideoId: 'NEW' } });
  const first = known('new');
  const second = known('a');
  await new Promise((r) => wait(r, 20));
  await L.setInPlaylist('PL2', 'new', true);
  finish();
  assert.equal((await first).has, true);
  assert.equal((await second).has, true);
  assert.equal((await known('zzz')).has, false);
  assert.equal(calls.filter((c) => c.ep === 'browse').length, 1);
  await L.setInPlaylist('PL2', 'new', false);
  assert.equal(edits().at(-1).setVideoId, 'NEW');
});
