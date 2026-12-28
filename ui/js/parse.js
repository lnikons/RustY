// Turns YouTube Music's raw page data into plain objects. Pure functions, tested in tests/parse.test.mjs.

/** Every value stored under `key`, in document order. Doesn't look inside a match. */
export function all(o, key, out = []) {
  if (!o || typeof o !== 'object') return out;
  for (const k in o) {
    if (k === key) out.push(o[k]);
    else all(o[k], key, out);
  }
  return out;
}
export const first = (o, key) => all(o, key)[0];
export const text = (t) => t?.runs?.map((r) => r.text).join('') ?? t?.simpleText ?? '';

const pageId = (ep) => ep?.browseEndpoint?.browseId ?? '';
const isTime = (s) => /^\d{1,2}(:\d{2}){1,2}$/.test(s.trim());
const isCount = (s) => /^\d[\d\s.,]*(тис|тыс|млн|млрд|[KMB]\b|відтвор|перегл|прослух|воспр|просмотр|прослуш|plays?\b|views?\b)/iu.test(s);
const isKind = (s) => /^(Пісня|Відео|Епізод|Песня|Трек|Композиция|Видео|Эпизод|Выпуск|Song|Video|Episode)$/i.test(s);
export const seconds = (s) => s.split(':').reduce((a, b) => a * 60 + Number(b), 0);

export function thumb(o) {
  const list = first(o, 'thumbnails');
  return list?.length ? list[list.length - 1].url.replace(/^\/\//, 'https://') : '';
}
/** Asks Google's image server for the size we need; other hosts are left alone. */
export function sized(url, px) {
  if (!url) return '';
  return /googleusercontent\.com|ggpht\.com/.test(url) ? url.replace(/=(w\d+-h\d+|s\d+)[^=]*$/, `=w${px}-h${px}-l90-rj`) : url;
}

function people(runs = []) {
  const linked = runs.filter((r) => /^(UC|MPLAUC)/.test(pageId(r.navigationEndpoint)));
  return linked.map((r) => ({ id: pageId(r.navigationEndpoint).replace(/^MPLA/, ''), name: r.text }));
}
/** Artists named without links: "Song • Artist, Artist", "Artist • 134M plays" or just "Artist". */
function named(runs = []) {
  const groups = [[]];
  for (const r of runs) r.text.trim() === '•' ? groups.push([]) : groups.at(-1).push(r.text);
  const all = groups.filter((g) => g.join('').trim());
  let left = all.filter((g) => !isTime(g.join('')));
  if (all.length > 1 && isKind(left[0]?.join('').trim() ?? '')) left = left.slice(1);
  const names = left.find((g) => !isCount(g.join('').trim())) ?? [];
  return names.map((x) => x.trim()).filter((x) => x && !/^(,|&|і|й|та|и|and)$/.test(x));
}
const parts = (runs = []) => runs.map((r) => r.text).join('').split(' • ').map((s) => s.trim()).filter(Boolean);

/** What a link leads to. */
export function target(ep) {
  if (!ep) return null;
  const id = pageId(ep);
  if (id) {
    const params = ep.browseEndpoint.params;
    if (id.startsWith('MPRE')) return { type: 'album', id };
    if (id.startsWith('UC') || id.startsWith('MPLAUC')) return { type: 'artist', id: id.replace(/^MPLA/, '') };
    if (id.startsWith('VL')) return { type: 'playlist', id: id.slice(2) };
    return { type: 'browse', id, params };
  }
  const watch = ep.watchEndpoint ?? ep.watchPlaylistEndpoint;
  if (watch?.videoId) return { type: 'video', id: watch.videoId, list: watch.playlistId };
  if (watch?.playlistId) return { type: 'mix', id: watch.playlistId };
  return null;
}

/** An episode of a podcast: it may play like a song, but is no music to recommend. */
const talk = (r) => first(r, 'musicVideoType') === 'MUSIC_VIDEO_TYPE_PODCAST_EPISODE' || undefined;

/** A row: a song, or an album / artist / playlist in search results. */
export function row(r) {
  const cols = r.flexColumns?.map((c) => c.musicResponsiveListItemFlexColumnRenderer?.text) ?? [];
  const title = text(cols[0]);
  if (!title) return null;
  const rest = cols.slice(1).flatMap((c) => c?.runs ?? []);
  const videoId = r.playlistItemData?.videoId ?? first(r.overlay, 'videoId') ?? first(cols[0], 'videoId');
  const image = thumb(r.thumbnail);
  const nav = target(r.navigationEndpoint);
  if (nav && nav.type !== 'video') return { kind: nav.type, target: nav, title, subtitle: cols.slice(1).flatMap((c) => parts(c?.runs)).join(' · '), image };
  if (!videoId) return null;
  const album = rest.find((c) => pageId(c.navigationEndpoint).startsWith('MPRE'));
  const fixed = r.fixedColumns?.map((c) => text(c.musicResponsiveListItemFixedColumnRenderer?.text)).find(isTime);
  const time = fixed ?? cols.slice(1).flatMap((c) => parts(c?.runs)).find(isTime) ?? '';
  // On phones the site names artists and albums without links and keeps the links in the song's menu.
  const links = all(r.menu, 'browseEndpoint').map((b) => b.browseId ?? '');
  let artists = people(rest);
  if (!artists.length) {
    artists = named(cols[1]?.runs).map((name) => ({ id: '', name }));
    if (artists.length) artists[0].id = links.find((id) => /^(UC|MPLAUC)/.test(id))?.replace(/^MPLA/, '') ?? '';
  }
  const albumId = album ? pageId(album.navigationEndpoint) : links.find((id) => id.startsWith('MPRE'));
  return {
    kind: 'song', id: videoId, title, artists, image, time, duration: time ? seconds(time) : 0,
    album: albumId ? { id: albumId, name: album?.text ?? '' } : null,
    setId: r.playlistItemData?.playlistSetVideoId ?? first(r.menu, 'setVideoId'),
    liked: first(r, 'likeStatus') === 'LIKE' ? true : undefined, disliked: first(r, 'likeStatus') === 'DISLIKE' ? true : undefined,
    explicit: !!r.badges, unavailable: r.musicItemRendererDisplayPolicy?.includes('GREY_OUT') || undefined, talk: talk(r),
  };
}

export function card(r) {
  const go = target(r.navigationEndpoint) ?? target(r.title?.runs?.[0]?.navigationEndpoint);
  if (!go) return null;
  const base = { title: text(r.title), subtitle: parts(r.subtitle?.runs).join(' · '), image: thumb(r.thumbnailRenderer) };
  if (go.type === 'video') {
    const artists = people(r.subtitle?.runs);
    return { kind: 'song', card: true, id: go.id, artists: artists.length ? artists : [{ id: '', name: parts(r.subtitle?.runs)[0] ?? '' }], album: null, time: '', duration: 0, talk: talk(r.navigationEndpoint), ...base };
  }
  return { kind: go.type, target: go, round: r.thumbnailCropStyle?.includes('CIRCLE') || r.thumbnailRenderer?.musicThumbnailRenderer?.thumbnailCrop?.includes('CIRCLE'), ...base };
}

/** A song in "up next" / radio. */
export function queued(r) {
  const by = r.longBylineText?.runs ?? [];
  const album = by.find((c) => pageId(c.navigationEndpoint).startsWith('MPRE'));
  const artists = people(by);
  const time = text(r.lengthText);
  return {
    kind: 'song', id: r.videoId, title: text(r.title), artists: artists.length ? artists : [{ id: '', name: parts(by)[0] ?? '' }],
    album: album ? { id: pageId(album.navigationEndpoint), name: album.text } : null, image: thumb(r.thumbnail), time, duration: time ? seconds(time) : 0,
    liked: first(r.menu, 'likeStatus') === 'LIKE' ? true : undefined, disliked: first(r.menu, 'likeStatus') === 'DISLIKE' ? true : undefined, talk: talk(r.navigationEndpoint),
  };
}

const item = (x) =>
  x.musicResponsiveListItemRenderer ? row(x.musicResponsiveListItemRenderer) : x.musicTwoRowItemRenderer ? card(x.musicTwoRowItemRenderer) : null;
const items = (list) => (list ?? []).map(item).filter(Boolean);

/** Token of the next page, in either of the two formats the site uses. */
export function more(o) {
  const old = first(o?.continuations, 'nextContinuationData')?.continuation ?? first(o?.continuations, 'nextRadioContinuationData')?.continuation;
  if (old) return { token: old, legacy: true };
  const last = (o?.contents ?? o?.items ?? o?.continuationItems)?.at?.(-1)?.continuationItemRenderer;
  const token = last && first(last, 'token');
  return token ? { token, legacy: false } : null;
}

function section(x) {
  const c = x.musicCarouselShelfRenderer;
  if (c) {
    const h = c.header?.musicCarouselShelfBasicHeaderRenderer;
    return { title: text(h?.title), more: target(h?.moreContentButton?.buttonRenderer?.navigationEndpoint) ?? target(h?.title?.runs?.[0]?.navigationEndpoint), items: items(c.contents) };
  }
  const s = x.musicShelfRenderer ?? x.musicPlaylistShelfRenderer;
  if (s) return { title: text(s.title), more: target(s.bottomEndpoint) ?? target(s.title?.runs?.[0]?.navigationEndpoint), items: items(s.contents), next: more(s), list: true };
  const g = x.gridRenderer;
  if (g) return { title: text(g.header?.gridHeaderRenderer?.title), items: items(g.items), next: more(g), grid: true };
  const i = x.itemSectionRenderer;
  if (i) {
    const inner = (i.contents ?? []).map(section).filter(Boolean);
    if (inner.length) return inner;
    return { title: '', items: items(i.contents), list: true, loose: true };
  }
  return null;
}

/** All sections of a page, empty ones dropped; loose search rows are joined into one list. */
export function sections(root) {
  const lists = all(root, 'sectionListRenderer');
  const flat = lists.flatMap((l) => l.contents ?? []).map(section).flat().filter((s) => s?.items.length);
  const out = [];
  for (const s of flat) {
    if (s.loose && out.at(-1)?.loose) out.at(-1).items.push(...s.items);
    else out.push(s);
  }
  return out;
}

export function continued(d) {
  const c = d.continuationContents;
  if (c) {
    const s = c.musicPlaylistShelfContinuation ?? c.musicShelfContinuation ?? c.gridContinuation;
    if (s) return { items: items(s.contents ?? s.items), next: more(s), sections: [] };
    const l = c.sectionListContinuation;
    if (l) return { items: [], next: more(l), sections: (l.contents ?? []).map(section).flat().filter((x) => x?.items.length) };
  }
  const a = first(d, 'continuationItems');
  return a ? { items: items(a), next: more({ continuationItems: a }), sections: [] } : { items: [], next: null, sections: [] };
}

export function chips(root) {
  return all(root, 'chipCloudChipRenderer').map((c) => ({
    name: text(c.text), selected: !!c.isSelected,
    params: c.navigationEndpoint?.browseEndpoint?.params ?? c.navigationEndpoint?.searchEndpoint?.params ?? '',
  })).filter((c) => c.name && c.params);
}

export const home = (d) => ({ chips: chips(d), sections: sections(d), next: more(first(d, 'sectionListRenderer')) });

export function search(d) {
  const t = first(d, 'musicCardShelfRenderer');
  let top = null;
  if (t) {
    const go = target(t.onTap) ?? target(t.title?.runs?.[0]?.navigationEndpoint);
    const base = { title: text(t.title), subtitle: parts(t.subtitle?.runs).join(' · '), image: thumb(t.thumbnail) };
    if (go?.type === 'video') top = { kind: 'song', id: go.id, artists: people(t.subtitle?.runs), album: null, time: '', duration: 0, ...base };
    else if (go) top = { kind: go.type, target: go, ...base };
    if (top) top.songs = items(t.contents);
    if (top?.kind === 'artist') for (const x of top.songs) if (!x.artists?.[0]?.id) x.artists = [{ id: top.target.id, name: top.title }];
  }
  return { top, chips: chips(d), sections: sections(d) };
}

export const suggestions = (d) => all(d, 'searchSuggestionRenderer').map((s) => text(s.suggestion));

/** Album or playlist. */
export function collection(d) {
  const h = first(d, 'musicResponsiveHeaderRenderer') ?? first(d, 'musicDetailHeaderRenderer');
  if (!h) return null;
  const shelf = first(d, 'musicPlaylistShelfRenderer') ?? first(d, 'musicShelfRenderer');
  const tracks = items(shelf?.contents).filter((t) => t.kind === 'song');
  const image = thumb(h.thumbnail) || thumb(d.background);
  const artists = people(h.straplineTextOne?.runs ?? h.subtitle?.runs);
  const album = all(h, 'musicPlayButtonRenderer').length && !first(d, 'musicPlaylistShelfRenderer');
  // Songs of an album come without what they all have in common.
  const fill = (songs) => { if (album) for (const t of songs) { t.image ||= image; if (!t.artists.length) t.artists = artists; } return songs; };
  fill(tracks);
  return {
    fill,
    title: text(h.title), subtitle: parts(h.subtitle?.runs), info: parts(h.secondSubtitle?.runs), image, artists,
    author: text(first(h.facepile, 'text')) || first(h.facepile, 'content') || '',
    description: text(first(h.description, 'description')), tracks, next: more(shelf),
    editable: !!first(d, 'musicEditablePlaylistDetailHeaderRenderer'),
    listId: first(h.buttons, 'playlistId') ?? '',
    saved: h.buttons?.some((b) => b.toggleButtonRenderer?.isToggled) ?? false,
    related: sections(d).filter((s) => !s.list),
  };
}

export function artist(d) {
  const h = first(d, 'musicImmersiveHeaderRenderer') ?? first(d, 'musicVisualHeaderRenderer') ?? first(d, 'musicHeaderRenderer');
  const sub = first(h, 'subscribeButtonRenderer');
  return {
    title: text(h?.title), image: thumb(h?.thumbnail ?? h?.foregroundThumbnail), description: text(h?.description),
    listeners: text(h?.monthlyListenerCount), channel: sub?.channelId, subscribed: !!sub?.subscribed,
    play: target(first(h?.playButton, 'navigationEndpoint')), radio: target(first(h?.startRadioButton, 'navigationEndpoint')), sections: sections(d),
  };
}

export function watch(d) {
  const p = first(d, 'playlistPanelRenderer') ?? first(d, 'playlistPanelContinuation');
  return {
    tracks: all(p?.contents, 'playlistPanelVideoRenderer').filter((v) => v.videoId).map(queued), next: more(p),
    lyrics: all(d, 'browseId').find((x) => String(x).startsWith('MPLY')),
  };
}

export const lyrics = (d) => text(first(d, 'musicDescriptionShelfRenderer')?.description);

/** The user's playlists for the "add to" menu; `has` is undefined when the site doesn't say. */
export function addTo(d) {
  const seen = new Set();
  return all(d, 'playlistAddToOptionRenderer').filter((p) => p.playlistId && !seen.has(p.playlistId) && seen.add(p.playlistId)).map((p) => ({
    id: p.playlistId, title: text(p.title), image: thumb(p), info: text(p.shortBylineText),
    has: p.containsSelectedVideos ? p.containsSelectedVideos === 'ALL' : undefined,
  }));
}

export function account(d) {
  const a = first(d, 'activeAccountHeaderRenderer');
  return a ? { name: text(a.accountName), image: thumb(a.accountPhoto) } : null;
}

/** `[mm:ss.xx] line` → [{time, text}] */
export const lrc = (s) => s.split('\n').flatMap((l) => {
  const m = [...l.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
  const words = l.replace(/\[[^\]]*\]/g, '').trim();
  return m.map((x) => ({ time: x[1] * 60 + Number(x[2]), text: words }));
}).sort((a, b) => a.time - b.time);
