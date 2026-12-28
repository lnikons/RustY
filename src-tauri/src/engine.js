// Runs inside music.youtube.com. Drives the official player and makes the page's own data requests.
(() => {
  if (window.top !== window) return;
  const call = (kind, payload = null) => window.__TAURI_INTERNALS__?.invoke('engine_event', { kind, payload });
  const send = (kind, payload) => call(kind, payload)?.catch(() => {});

  if (location.host === 'consent.youtube.com') {
    addEventListener('DOMContentLoaded', () => send('consent'));
    return;
  }
  if (location.host !== 'music.youtube.com') return;

  let player = null;
  let wanted = null; // the video RustY asked for; anything else is the page moving on by itself
  let seen = false; // the page has really switched to `wanted` (it reports the old song for a moment)
  let volume = null;
  let ended = false;
  let playsOwn = false; // the song comes from this device
  const $ = (s) => document.querySelector(s);

  // Media keys and the Windows overlay: next/previous belong to RustY's queue.
  const media = navigator.mediaSession;
  const setHandler = media.setActionHandler.bind(media);
  media.setActionHandler = () => {};
  const handlers = {
    play: () => player?.playVideo(),
    pause: () => player?.pauseVideo(),
    nexttrack: () => send('media', 'next'),
    previoustrack: () => send('media', 'prev'),
    seekto: (d) => player?.seekTo(d.seekTime, true),
  };
  for (const k in handlers) try { setHandler(k, handlers[k]); } catch { /* not supported */ }

  const report = () => {
    if (!player || !wanted) return;
    const id = player.getVideoData?.()?.video_id;
    const ad = !!$('#movie_player')?.classList.contains('ad-showing');
    if (id === wanted) seen = true;
    else if (!seen) return;
    if (!ad && id && id !== wanted) {
      // The page's own autoplay kicked in: stop it, RustY decides what comes next.
      player.pauseVideo();
      if (!ended) { ended = true; send('ended', { id: wanted }); }
      return;
    }
    send('state', {
      id: wanted, ad,
      paused: ad && $('#movie_player').classList.contains('paused-mode'), // the player's own state says nothing during an ad
      state: player.getPlayerState(),
      time: player.getCurrentTime() || 0,
      duration: player.getDuration() || 0,
    });
  };

  const attach = () => {
    const p = $('#movie_player');
    if (!p?.loadVideoById || p === player) return;
    player = p;
    p.addEventListener('onStateChange', (s) => {
      if (s === 0 && wanted && seen && !ended && !p.classList.contains('ad-showing')) {
        ended = true;
        send('ended', { id: wanted });
      } else report();
    });
    p.addEventListener('onError', (code) => {
      // The downloaded copy doesn't play: try the site's before giving up.
      if (playsOwn && wanted && navigator.onLine) { damaged.add(wanted); return start(wanted, 0); }
      send('error', { id: wanted, code: Number(code?.data ?? code) || 0, own: playsOwn });
    });
    p.addEventListener('onOfflineOperationFailure', (e) => {
      const d = e?.data ?? e;
      if (d?.failureReason !== 'OFFLINE_OPERATION_FAILURE_REASON_VIDEO_DELETED') send('download-failed', { id: idIn(d?.entityKey ?? ''), reason: String(d?.failureReason ?? '') });
    });
    if (volume !== null) p.setVolume(volume);
    send('player');
  };

  // ---------- downloads ----------
  // YouTube Music's own offline songs, the ones it gives Premium members in a browser: its page asks for them, stores them and
  // decides how long they may be played. Here is only the door to that and what the page knows about each of them.
  const ACTION = 'OFFLINE_ORCHESTRATION_ACTION_TYPE_';
  const store = () => $('#queue')?.queue?.store;
  const entities = () => store()?.getState?.().entities ?? {};
  /** The page's keys are packed: a byte, the length of the id, the id itself, the kind. */
  const idIn = (key) => { try { const b = atob(decodeURIComponent(key)); return b.slice(2, 2 + b.charCodeAt(1)); } catch { return ''; } };
  const kinds = (...names) => names.map((n) => new Map(Object.entries(entities()[n] ?? {}).map(([k, v]) => [idIn(k), v])));
  const allowed = (rights) => rights?.action === 'OFFLINE_VIDEO_POLICY_ACTION_OK' && Number(rights.expirationTimestamp) > Date.now() / 1000;
  const damaged = new Set();
  /** What the player needs to play a downloaded song from this device, if it is here and may be played. */
  const ownCopy = (id) => {
    const [moves, data, rights] = kinds('transfer', 'playbackData', 'offlineVideoPolicy').map((m) => m.get(id));
    if (damaged.has(id) || window.ytcfg.get('IS_SUBSCRIBER') === false || moves?.transferState !== 'TRANSFER_STATE_COMPLETE' || !data?.playerResponseJson || !allowed(rights)) return null;
    try { return { ...JSON.parse(data.playerResponseJson), cotn: moves.cotn }; } catch { return null; }
  };
  const start = (id, at, cue) => {
    const own = ownCopy(id);
    playsOwn = !!own;
    if (!own) return cue ? player.cueVideoById(id, at) : player.loadVideoById(id, at);
    if (at) own.playerConfig = { ...own.playerConfig, playbackStartConfig: { startPosition: { streamTimeMillis: String(Math.round(at * 1000)) } } };
    const what = { video_id: id, audio_only: true, raw_player_response: own };
    cue ? player.cueVideoByPlayerVars(what) : player.loadVideoByPlayerVars(what);
  };
  /** Song id → { size, got } in bytes, from the player's own list of what it has stored. It is written once per megabyte. */
  let amounts = new Map();
  /** Download number → what part of the song has come so far, by the requests for it. */
  const arrived = new Map();
  new PerformanceObserver((list) => {
    for (const { name } of list.getEntries()) {
      if (!name.includes('.googlevideo.com/')) continue;
      const q = new URL(name).searchParams;
      const part = (Number(q.get('range')?.split('-')[1]) + 1) / Number(q.get('clen'));
      if (part > (arrived.get(q.get('cpn')) ?? 0)) arrived.set(q.get('cpn'), Math.min(1, part));
    }
  }).observe({ type: 'resource' });
  const measure = async () => {
    const name = `yt-player-local-media:${window.ytcfg.get('DATASYNC_ID')}`;
    if (!(await indexedDB.databases()).some((d) => d.name === name)) return;
    const done = (r) => new Promise((yes, no) => { r.onsuccess = () => yes(r.result); r.onerror = () => no(r.error); });
    const opening = indexedDB.open(name);
    opening.onupgradeneeded = () => opening.transaction.abort(); // only the site may create it
    const db = await done(opening);
    try {
      const s = db.transaction('index').objectStore('index');
      const [keys, values] = await Promise.all([done(s.getAllKeys()), done(s.getAll())]);
      amounts = new Map();
      keys.forEach((k, i) => {
        const size = Number(/[?&]clen=(\d+)/.exec(values[i].format?.url)?.[1]) || 0;
        const at = new URLSearchParams(values[i].fmts); // seconds stored, -1 for all of them, and seconds there are
        const part = Number(at.get('dlt')) === -1 ? 1 : Math.min(1, Number(at.get('dlt')) / Number(at.get('mket')) || 0);
        const a = amounts.get(k.slice(0, -2)) ?? { size: 0, got: 0 };
        amounts.set(k.slice(0, -2), { size: a.size + size, got: a.got + size * part });
      });
    } finally { db.close(); }
  };
  const downloads = () => {
    const [songs, moves, status, rights] = kinds('musicTrack', 'transfer', 'downloadStatusEntity', 'offlineVideoPolicy');
    const list = [];
    for (const id of new Set([...songs.keys(), ...moves.keys()])) {
      const now = status.get(id)?.downloadState;
      if (now === 'DOWNLOAD_STATE_USER_DELETED') continue;
      const move = moves.get(id)?.transferState;
      const { size, got } = amounts.get(id) ?? { size: 0, got: 0 };
      const s = songs.get(id);
      list.push({
        id, size, part: Math.round(Math.max(size ? got / size : 0, arrived.get(moves.get(id)?.cotn) ?? 0) * 100) / 100,
        state: move === 'TRANSFER_STATE_COMPLETE' ? (allowed(rights.get(id)) ? 'done' : 'expired') : move === 'TRANSFER_STATE_FAILED' || now === 'DOWNLOAD_STATE_FAILED' ? 'failed' : move === 'TRANSFER_STATE_TRANSFERRING' ? 'loading' : 'queued',
        title: s?.title ?? '', by: s?.artistNames ?? '', seconds: Number(s?.lengthMs) / 1000 || 0, image: s?.thumbnailDetails?.thumbnails?.at(-1)?.url ?? '',
      });
    }
    return list;
  };
  /** Songs whose sound is on this device, by the player's own short list. */
  const onDevice = () => {
    try { return Object.keys(JSON.parse(JSON.parse(localStorage[`${window.ytcfg.get('DATASYNC_ID')}::yt-player::yt-player-lv`]).data)); } catch { return []; }
  };
  const told = new Map(); // what the app knows about each song
  let watched = null, last = null, toldAll = false, moving = false, since = 0, timer = 0;
  const later = (ms) => { timer ||= setTimeout(() => tellDownloads().catch(() => {}).finally(() => { timer = 0; if (moving || last !== entities()) later(moving ? 700 : 300); }), ms); };
  const tellDownloads = async () => {
    if (last === entities() && !moving) return;
    // The page reads its songs from the disk a moment after the start: an empty list until then means nothing.
    if (!toldAll && Date.now() - since < 30e3) {
      const [moves] = kinds('transfer');
      if (!Object.keys(entities()).length || onDevice().some((id) => !moves.has(id))) return;
    }
    last = entities();
    await measure().catch(() => {});
    const list = downloads();
    moving = list.some((s) => s.state === 'loading');
    const now = new Map(list.map((s) => [s.id, JSON.stringify(s)]));
    const changed = list.filter((s) => told.get(s.id) !== now.get(s.id));
    const gone = [...told.keys()].filter((id) => !now.has(id));
    if (toldAll && !changed.length && !gone.length) return;
    send('downloads', { all: !toldAll, list: changed, gone });
    toldAll = true;
    told.clear();
    for (const [id, s] of now) told.set(id, s);
    if (list.some((s) => s.state === 'done')) keepLater(); else if (!list.length) unkeep();
  };
  const watch = () => {
    const s = store();
    if (!s?.subscribe || s === watched || !window.ytcfg.get('LOGGED_IN')) return;
    watched = s;
    since = Date.now();
    s.subscribe(() => { if (last !== entities()) later(300); });
    later(300);
  };
  /** Right after the start the page may not have read its downloaded songs from the disk yet. */
  const load = async (id, at, cue) => {
    if (!ownCopy(id) && onDevice().includes(id)) await until(() => wanted !== id || ownCopy(id) || (watched && Date.now() - since > 6000), 10e3);
    if (wanted !== id) return;
    // The kept page has nothing but the songs on this device: without this the player would wait for the connection forever.
    if (isKept() && !ownCopy(id)) return send('error', { id, code: 0, own: true });
    start(id, at, cue);
  };
  const until = async (ok, ms) => { for (const end = Date.now() + ms; !ok() && Date.now() < end;) await new Promise((r) => setTimeout(r, 200)); return ok(); };
  const ask = (id, what, more) => player.queueOfflineAction(id, 'musicTrack', ACTION + what, more);
  const forget = (id, why = 'USER_INITIATED') => ask(id, 'DELETE', { offlineLoggingData: { offlineDeleteReason: 'OFFLINE_DELETE_REASON_' + why } });
  const download = async (ids) => {
    navigator.storage?.persist?.().catch(() => {});
    const ready = await until(() => player?.isOrchestrationLeader?.(), 15000);
    for (const id of ids) {
      try {
        if (!ready) throw new Error('no module');
        damaged.delete(id);
        const [status, moves] = kinds('downloadStatusEntity', 'transfer').map((m) => m.get(id));
        if (['DOWNLOAD_STATE_USER_DELETED', 'DOWNLOAD_STATE_FAILED'].includes(status?.downloadState) || moves?.transferState === 'TRANSFER_STATE_FAILED') await forget(id, 'FAILED_VIDEO_RETRY');
        await ask(id, 'ADD', { musicTrackEntityActionMetadata: {} });
      } catch (e) { send('download-failed', { id, reason: String(e?.message ?? '') }); }
    }
  };
  const undownload = async (ids) => {
    await until(() => player?.isOrchestrationLeader?.(), 15000);
    for (const id of ids) try { await forget(id); } catch { /* it stays in the list */ }
  };

  // With a song downloaded, the page itself must open without a connection too: the app keeps a copy of its files.
  const isKept = () => !!$('meta[name=rusty-kept]');
  let keeping = 0;
  const keepLater = () => { if (!isKept()) keeping ||= setTimeout(() => keep().catch(() => { keeping = 0; }), 3000); };
  const unkeep = () => { if (isKept() || !localStorage['rusty-kept']) return; delete localStorage['rusty-kept']; send('unkeep'); };
  const keep = async () => {
    const root = location.origin + '/';
    const scripts = [...new Set([...performance.getEntriesByType('resource').map((r) => r.name), ...[...document.scripts].map((s) => s.src)])].filter((u) => u.startsWith(root + 's/') && /\.js$|\/js\//.test(u));
    const marks = [scripts.join().match(/\/k=ytmusicweb[^/]+/)?.[0], scripts.join().match(/\/s\/player\/[^/]+/)?.[0]];
    if (marks.includes(undefined)) return;
    const mark = [window.ytcfg.get('DATASYNC_ID'), window.ytcfg.get('IS_SUBSCRIBER'), ...marks, Math.floor(Date.now() / 864e5 / 3)].join();
    if (localStorage['rusty-kept'] === mark) return;
    const html = await (await fetch(root, { credentials: 'include' })).text();
    // The site was updated since this page opened: the next start will bring files that fit together.
    if (!marks.every((m) => html.includes(m)) || html.includes('"LOGGED_IN":false')) return;
    const files = [{ url: root, type: 'text/html', text: html.replace(/<head[^>]*>/, (h) => h + '<meta name="rusty-kept">') }];
    for (const url of scripts) {
      const r = await fetch(url, { cache: 'force-cache' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      files.push({ url, type: 'text/javascript', text: await r.text() });
    }
    for (const [i, f] of files.entries()) await call('keep', { ...f, n: i, of: files.length });
    localStorage['rusty-kept'] = mark;
  };

  const api = async (ep, body, hl) => {
    const context = structuredClone(window.ytcfg.get('INNERTUBE_CONTEXT'));
    if (hl) context.client.hl = hl;
    const headers = { 'content-type': 'application/json', 'x-origin': location.origin };
    const user = window.ytcfg.get('SESSION_INDEX');
    if (user != null) headers['x-goog-authuser'] = String(user);
    const brand = window.ytcfg.get('DELEGATED_SESSION_ID');
    if (brand) headers['x-goog-pageid'] = brand;
    if (window.ytcfg.get('LOGGED_IN')) {
      const sid = document.cookie.match(/(?:^|; )(?:__Secure-3PAPISID|SAPISID)=([^;]+)/)?.[1];
      if (sid) {
        const now = Math.floor(Date.now() / 1000);
        const hash = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(`${now} ${sid} ${location.origin}`));
        headers.authorization = `SAPISIDHASH ${now}_${[...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
      }
    }
    const sep = ep.includes('?') ? '&' : '?';
    const r = await fetch(`/youtubei/v1/${ep}${sep}prettyPrint=false`, {
      method: 'POST', headers, credentials: 'include', body: JSON.stringify({ context, ...body }),
    });
    const data = await r.json();
    if (!r.ok) throw Object.assign(new Error(data?.error?.message || `HTTP ${r.status}`), { status: r.status });
    return data;
  };

  window.__rusty = async (m) => {
    switch (m.op) {
      case 'api':
        try { send('reply', { id: m.id, data: await api(m.ep, m.body, m.hl) }); }
        catch (e) { send('reply', { id: m.id, error: String(e.message || e), status: e.status || 0, cut: e instanceof TypeError }); }
        break;
      case 'load':
        wanted = m.video; ended = false; seen = false;
        if (player) load(m.video, m.start || 0, m.cue);
        break;
      case 'play': player?.playVideo(); break;
      case 'pause': player?.pauseVideo(); break;
      case 'stop': wanted = null; player?.stopVideo(); break;
      case 'seek': player?.seekTo(m.time, true); break;
      case 'volume': volume = m.value; player?.unMute(); player?.setVolume(m.value); break;
      // Real input in RustY's window counts as activity, so the page doesn't think nobody is listening.
      case 'active': window._lact = Date.now(); break;
      case 'download': download(m.ids); break;
      case 'undownload': undownload(m.ids); break;
      case 'probe': fetch('/generate_204', { cache: 'no-store' }).then((r) => send('probe', r.ok), () => send('probe', false)); break;
      // Back online: the shell opens the real page again instead of the kept one.
      case 'fresh': send('fresh'); break;
      case 'hello': hello(); told.clear(); toldAll = false; last = null; if (watched) later(0); break;
    }
  };

  const hello = () => {
    if (!window.ytcfg?.get?.('INNERTUBE_CONTEXT')) return false;
    send('ready', { loggedIn: !!window.ytcfg.get('LOGGED_IN'), player: !!player, user: String(window.ytcfg.get('DATASYNC_ID') ?? ''), premium: window.ytcfg.get('IS_SUBSCRIBER') ?? null, kept: isKept() });
    return true;
  };
  const boot = setInterval(() => { if (hello()) clearInterval(boot); }, 150);
  setInterval(() => { attach(); report(); watch(); }, 500);
})();
