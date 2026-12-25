// Run with: node --test "tests/*.test.mjs"
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as P from '../ui/js/parse.js';
import { _all } from '../ui/js/i18n.js';

const load = (n) => JSON.parse(readFileSync(new URL(`./fixtures/${n}.json`, import.meta.url)));

test('home: chips, shelves and the next page', () => {
  const h = P.home(load('home'));
  assert.ok(h.chips.length > 2 && h.chips.every((c) => c.name && c.params));
  assert.ok(h.sections.length >= 3 && h.sections.every((s) => s.title && s.items.length));
  assert.ok(h.next.token);
});
test('search: best match and songs with artists', () => {
  const s = P.search(load('search'));
  assert.equal(s.top.kind, 'artist');
  assert.equal(s.top.songs[0].artists[0].name, s.top.title);
  const songs = P.search(load('songs')).sections[0].items;
  assert.ok(songs.every((x) => x.kind === 'song' && x.id && x.artists.length && x.duration > 30 && x.album));
});
test('album: songs inherit the cover and the artist', () => {
  const a = P.collection(load('album'));
  assert.ok(a.title && a.listId.startsWith('OLAK'));
  assert.ok(a.tracks.length && a.tracks.every((t) => t.image && t.artists[0].id.startsWith('UC') && t.duration));
});
test('playlist: every entry has its own id, needed for removing it', () => {
  const p = P.collection(load('playlist'));
  assert.ok(p.tracks.length && p.tracks.every((t) => t.setId && t.duration));
});
test('artist: sections, radio and channel', () => {
  const a = P.artist(load('artist'));
  assert.ok(a.title && a.channel.startsWith('UC') && a.radio.list && a.sections.length >= 3);
});
test('radio queue and suggestions', () => {
  const w = P.watch(load('next'));
  assert.ok(w.tracks.length > 2 && w.tracks.every((t) => t.id && t.duration && t.artists[0].name));
  assert.ok(w.lyrics.startsWith('MPLY'));
  assert.ok(P.suggestions(load('sugg')).length);
});
test('add-to-playlist options: unknown membership stays unknown', () => {
  const o = P.addTo({ a: [{ playlistAddToOptionRenderer: { playlistId: 'A', title: { simpleText: 'a' } } }, { playlistAddToOptionRenderer: { playlistId: 'B', title: { simpleText: 'b' }, containsSelectedVideos: 'ALL' } }] });
  assert.deepEqual(o.map((x) => x.has), [undefined, true]);
});
test('synced lyrics', () => {
  assert.deepEqual(P.lrc('[00:10.50]b\n[00:02.00][01:00.00]a\n[ar:x]'), [{ time: 2, text: 'a' }, { time: 10.5, text: 'b' }, { time: 60, text: 'a' }]);
});
test('every text exists in Ukrainian, Russian and English', () => {
  for (const [k, v] of Object.entries(_all)) {
    assert.equal(v.length, 3, k);
    const holes = v.map((s) => (s.match(/\{\d\}/g) ?? []).sort().join());
    assert.ok(v.every(Boolean) && holes.every((h) => h === holes[0]), k);
  }
});

test('songs in the phone layout: artists and albums without links', () => {
  const col = (...t) => ({ musicResponsiveListItemFlexColumnRenderer: { text: { runs: t.map((text) => ({ text })) } } });
  const song = (cols, ids = []) => P.row({ playlistItemData: { videoId: 'v' }, flexColumns: [col('Title'), ...cols],
    menu: { items: ids.map((browseId) => ({ navigationEndpoint: { browseEndpoint: { browseId } } })) } });
  const names = (...cols) => song(cols).artists.map((a) => a.name).join('|');
  for (const n of ['134 млн відтворень', '884 тис. відтворень', '1,2 млрд прослушиваний', '4.9M views', '134M plays', '950 переглядів'])
    assert.equal(names(col('30 Seconds to Mars', ' • ', n), col('Album')), '30 Seconds to Mars', n);
  assert.equal(names(col('Пісня', ' • ', 'Daft Punk', ', ', 'Pharrell Williams', ' і ', 'Nile Rodgers'), col('1,9 млрд відтворень')), 'Daft Punk|Pharrell Williams|Nile Rodgers');
  assert.equal(names(col('Відео', ' • ', 'Daft Punk', ' • ', '630 млн переглядів')), 'Daft Punk');
  assert.equal(names(col('Daft Punk'), col('3:48')), 'Daft Punk');
  assert.equal(names(col('Пісня', ' • ', '5:38'), col('1,2 млрд відтворень')), '');
  assert.equal(names(col('Song')), 'Song'); // an artist can be called that
  const s = song([col('Daft Punk'), col('3:48')], ['MPREb_1', 'UC1', 'MPTC1']);
  assert.deepEqual([s.artists, s.album.id, s.duration], [[{ id: 'UC1', name: 'Daft Punk' }], 'MPREb_1', 228]);
});
