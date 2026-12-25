// Runs inside music.youtube.com. Drives the official player and makes the page's own data requests.
(() => {
  if (window.top !== window) return;
  const send = (kind, payload = null) =>
    window.__TAURI_INTERNALS__?.invoke('engine_event', { kind, payload }).catch(() => {});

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
    p.addEventListener('onError', (code) => send('error', { id: wanted, code: Number(code?.data ?? code) || 0 }));
    if (volume !== null) p.setVolume(volume);
    send('player');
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
        catch (e) { send('reply', { id: m.id, error: String(e.message || e), status: e.status || 0 }); }
        break;
      case 'load':
        wanted = m.video; ended = false; seen = false;
        if (m.cue) player?.cueVideoById(m.video, m.start || 0);
        else player?.loadVideoById(m.video, m.start || 0);
        break;
      case 'play': player?.playVideo(); break;
      case 'pause': player?.pauseVideo(); break;
      case 'stop': wanted = null; player?.stopVideo(); break;
      case 'seek': player?.seekTo(m.time, true); break;
      case 'volume': volume = m.value; player?.unMute(); player?.setVolume(m.value); break;
      // Real input in RustY's window counts as activity, so the page doesn't think nobody is listening.
      case 'active': window._lact = Date.now(); break;
      case 'hello': hello(); break;
    }
  };

  const hello = () => {
    if (!window.ytcfg?.get?.('INNERTUBE_CONTEXT')) return false;
    send('ready', { loggedIn: !!window.ytcfg.get('LOGGED_IN'), player: !!player });
    return true;
  };
  const boot = setInterval(() => { if (hello()) clearInterval(boot); }, 150);
  setInterval(() => { attach(); report(); }, 500);
})();
