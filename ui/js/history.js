// What was listened to in RustY and when. It stays in this device's local storage.
const MAX = 15000;
const now = () => Math.round(Date.now() / 1000);
/** video id → [last played (seconds), plays, skips]; artist name → the same. */
let songs = new Map();
let artists = new Map();
try {
  const d = JSON.parse(localStorage.history ?? 'null');
  if (d) { songs = new Map(Object.entries(d.songs)); artists = new Map(Object.entries(d.artists)); }
} catch { /* damaged: start anew */ }

function save() {
  // The songs heard longest ago weigh the same as those never heard: they can go first.
  if (songs.size > MAX) songs = new Map([...songs].sort((a, b) => b[1][0] - a[1][0]).slice(0, MAX * 0.9));
  if (artists.size > MAX / 5) artists = new Map([...artists].sort((a, b) => b[1][0] - a[1][0]).slice(0, MAX / 6));
  try { localStorage.history = JSON.stringify({ songs: Object.fromEntries(songs), artists: Object.fromEntries(artists) }); } catch { /* storage full */ }
}
export const nameOf = (a) => String(a?.name ?? '').trim().toLowerCase();
function note(song, played) {
  const add = (map, key) => {
    if (!key) return;
    const [last, plays, skips] = map.get(key) ?? [0, 0, 0];
    map.set(key, played ? [now(), plays + 1, skips] : [last, plays, skips + 1]);
  };
  add(songs, song.id);
  for (const a of song.artists ?? []) add(artists, nameOf(a));
  save();
}
export const heard = (song) => note(song, true);
export const skipped = (song) => note(song, false);
export const ofSong = (id) => songs.get(id) ?? [0, 0, 0];
export const ofArtist = (name) => artists.get(name) ?? [0, 0, 0];
/** Hours since the song last played here; Infinity if it never did. */
export const hoursSince = (id) => { const [last] = ofSong(id); return last ? Math.max(0, now() - last) / 3600 : Infinity; };
/** The songs played most, as [id, record]. */
export const favourites = (n) => [...songs].filter(([, r]) => r[1] > r[2]).sort((a, b) => (b[1][1] - b[1][2]) - (a[1][1] - a[1][2])).slice(0, n);
