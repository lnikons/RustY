// The same track can have several ids: the album version, the clip, a live take. Recognises them by title, artist and length.
// When in doubt two tracks count as the same: that only costs one recommendation.

const plain = (s) => String(s ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
const squeeze = (s) => plain(s).replace(/[^\p{L}\p{N}]+/gu, '');
const NOISE = /\b(official|video|audio|lyrics?|remaster(ed)?|live|acoustic|version|edit|remix|mix|mono|stereo|demo|visuali[sz]er|instrumental|karaoke|cover|session|explicit|clean|bonus|deluxe|hd|hq|4k|mv|sped|slowed|reverb|nightcore)\b|(^|[^\p{L}])(кліп|клип|офіц|официал|відео|видео|аудіо|аудио|текст|наживо|живий|живой|версія|версия|ремікс|ремикс|ремастер|акусти|прем.?єра|премьера|караоке)/iu;
const FEAT = /[\s([]+(feat|ft|featuring|за участю|при участии|уч)\b\.?.*$/iu;

function nameOf(name) {
  return squeeze(plain(name).replace(/\s+-\s+topic$/, '').replace(/vevo$/, '').replace(/^the\s+/, '').replace(/\s+(official|музика|music)$/, ''));
}
const names = (s) => plain(s).split(/\s*(?:,|&|;|\/|\+|\bfeat\b\.?|\bft\b\.?|\bfeaturing\b|\s+x\s+|\s+і\s+|\s+и\s+|\s+та\s+|\s+and\s+)\s*/u).map(nameOf).filter(Boolean);

function clean(title) {
  let t = plain(title).replace(FEAT, '');
  const bare = t.replace(/[([{【「][^)\]}】」]*[)\]}】」]?/g, ' ');
  if (squeeze(bare)) t = bare;
  // "Title - Remastered 2011", "Title - Live"
  for (let cut; (cut = t.match(/^(.*\S)\s+[-–—|]\s+([^-–—|]*)$/)) && NOISE.test(cut[2]);) t = cut[1];
  return t.replace(FEAT, '').trim();
}

/** What a track is called, in every way its title can be read. */
export function keys(song) {
  const artists = new Set((song.artists ?? []).flatMap((a) => [nameOf(a.name), ...names(a.name)]).filter(Boolean));
  const t = clean(song.title);
  const titles = new Set([squeeze(t)]);
  // A clip is often called "Artist - Title".
  const parts = t.split(/\s+[-–—|]\s+|:\s+/).filter((x) => squeeze(x));
  if (parts.length > 1) {
    names(parts[0]).forEach((n) => artists.add(n));
    for (const p of parts) if (!artists.has(squeeze(p)) || parts.length === 1) titles.add(squeeze(p));
    titles.add(squeeze(parts.slice(1).join(' ')));
  }
  titles.delete('');
  return { titles: [...titles], artists: [...artists], duration: Number(song.duration) || 0, script: /\p{Script=Cyrillic}/u.test(t) ? 'c' : /\p{Script=Latin}/u.test(t) ? 'l' : 'o' };
}

/** A set of tracks that can say whether it already has one, under whatever id. */
export class Tracks {
  #ids = new Set();
  #titles = new Map();
  #artists = new Map();
  constructor(songs = []) { songs.forEach((s) => this.add(s)); }
  add(song) {
    if (this.#ids.has(song.id)) return;
    this.#ids.add(song.id);
    const k = keys(song);
    const put = (map, key) => (map.get(key) ?? map.set(key, []).get(key)).push(k);
    k.titles.forEach((x) => put(this.#titles, x));
    k.artists.forEach((x) => put(this.#artists, x));
  }
  has(song) {
    if (this.#ids.has(song.id)) return true;
    const k = keys(song);
    const shares = (o) => o.artists.some((a) => k.artists.includes(a));
    const near = (o, by) => k.duration && o.duration && Math.abs(k.duration - o.duration) <= by;
    if (k.titles.some((x) => this.#titles.get(x)?.some((o) => !o.artists.length || !k.artists.length || shares(o) || near(o, 3)))) return true;
    // One title in Cyrillic, the other in Latin letters: only the artist and the length can tell.
    return k.artists.some((x) => this.#artists.get(x)?.some((o) => o.script !== k.script && near(o, 1)));
  }
}
