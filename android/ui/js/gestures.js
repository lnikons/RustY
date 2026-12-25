// Touch: long press, swipes and dragging a song in the queue. Everything else is plain scrolling and tapping.
import { $, $$, closePopup } from './ui.js';

/**
 * `on`: { menu(el), queue(row), unqueue(row), move(from, to), skip(by), openNow(), closeNow() }
 */
export function gestures(on) {
  let g = null;
  let held = false; // a long press just opened a menu: the finger lifting is not a tap
  let timer;

  const kindOf = (t) => {
    if (t.closest('input, select, dialog, .tl')) return null;
    if (t.closest('.grip')) return 'drag';
    if (t.closest('.pop')) return t.closest('.sheet-head') ? 'sheet' : null;
    if (t.closest('#dock')) return 'dock';
    if (t.closest('#now')) return t.closest('#nowbody') ? (t.closest('[data-q]') ? 'queue' : null) : 'now';
    if (t.closest('[data-song-row]') && t.closest('.rows, .mixed')) return 'row';
    return null;
  };
  const slide = (el, x, y = 0) => { el.style.transform = x || y ? `translate(${x}px, ${y}px)` : ''; };
  const settle = (el) => { el.classList.add('settle'); slide(el, 0); setTimeout(() => el.classList.remove('settle'), 200); };

  document.addEventListener('touchstart', (e) => {
    clearTimeout(timer);
    held = false;
    if (e.touches.length > 1) { g = null; return; }
    const { clientX: x, clientY: y } = e.touches[0];
    const t = e.target;
    g = { kind: kindOf(t), t, x, y, at: Date.now(), axis: '' };
    if (g.kind === 'drag') return startDrag(e);
    const item = t.closest('[data-i], #dock, .nl');
    if (item && !t.closest('input, .pop, dialog, .ctl')) timer = setTimeout(() => { held = true; g = null; on.menu(item); }, 480);
  }, { passive: false });

  document.addEventListener('touchmove', (e) => {
    if (!g) return;
    const dx = e.touches[0].clientX - g.x, dy = e.touches[0].clientY - g.y;
    if (g.kind === 'drag') { e.preventDefault(); return drag(e.touches[0].clientY); }
    if (!g.axis) {
      if (Math.hypot(dx, dy) < 9) return;
      clearTimeout(timer);
      g.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      const ok = { row: 'x', queue: 'x', dock: 'xy', now: 'xy', sheet: 'y' }[g.kind] ?? '';
      if (!ok.includes(g.axis)) { g = null; return; }
      g.el = { row: () => g.t.closest('[data-song-row]'), queue: () => g.t.closest('[data-q]'), dock: () => (g.axis === 'x' ? $('#dock .pn') : null),
        now: () => (g.axis === 'x' ? $('#now .art') : $('#now')), sheet: () => $('.pop') }[g.kind]();
    }
    if (e.cancelable) e.preventDefault();
    if (!g.el) return;
    if (g.kind === 'row') slide(g.el, Math.max(0, Math.min(96, dx)));
    else if (g.kind === 'queue') slide(g.el, Math.min(0, dx));
    else if (g.axis === 'x') slide(g.el, dx * 0.6);
    else slide(g.el, 0, Math.max(0, dy));
    if (g.kind === 'row') g.el.classList.toggle('will-queue', dx > 72);
  }, { passive: false });

  const end = (e) => {
    clearTimeout(timer);
    if (held) { held = false; if (e.cancelable) e.preventDefault(); }
    const was = g;
    g = null;
    if (!was) return;
    if (was.kind === 'drag') return drop();
    if (!was.axis) return;
    const p = e.changedTouches[0];
    const cancel = e.type === 'touchcancel';
    const dx = cancel ? 0 : p.clientX - was.x, dy = cancel ? 0 : p.clientY - was.y;
    const fast = Date.now() - was.at < 260;
    const far = (d, need) => Math.abs(d) > need || (fast && Math.abs(d) > 36);
    if (was.kind === 'row') { was.el.classList.remove('will-queue'); if (dx > 72) on.queue(was.el); return settle(was.el); }
    if (was.kind === 'queue') { if (dx < -90 && !was.el.classList.contains('cur')) on.unqueue(was.el); else settle(was.el); return; }
    if (was.axis === 'x') { if (was.el) settle(was.el); if (far(dx, 80)) on.skip(dx < 0 ? 1 : -1); return; }
    if (was.kind === 'dock') { if (dy < -30) on.openNow(); return; }
    if (was.kind === 'now') { settle(was.el); if (dy > 0 && far(dy, 120)) on.closeNow(); return; }
    if (was.kind === 'sheet') { if (dy > 0 && far(dy, 80)) closePopup(); else settle(was.el); }
  };
  document.addEventListener('touchend', end, { passive: false });
  document.addEventListener('touchcancel', end);
  // Android would start its own drag or text menu on a long press. Its event comes right after ours, when the menu is
  // already open: it must not reach the shade, which would close the menu again.
  addEventListener('contextmenu', (e) => { if (!e.target.closest?.('input')) { e.preventDefault(); e.stopPropagation(); } }, true);
  document.addEventListener('dragstart', (e) => e.preventDefault());

  // ---------- moving a song in the queue ----------
  let d = null;
  function startDrag(e) {
    e.preventDefault();
    const row = g.t.closest('[data-q]'), box = $('#nowbody');
    const rows = $$('[data-q]', box);
    d = { row, box, rows, from: Number(row.dataset.q), to: Number(row.dataset.q), step: rows.length > 1 ? rows[1].offsetTop - rows[0].offsetTop : row.offsetHeight, scroll: box.scrollTop, y: g.y, last: g.y };
    row.classList.add('lifted');
    box.classList.add('sorting');
    // Near an edge the list moves by itself.
    d.auto = setInterval(() => {
      const r = d.box.getBoundingClientRect();
      // Only when the finger went there: a song taken near the edge stays where it is.
      const by = d.last < r.top + 56 && d.last < d.y - 12 ? -9 : d.last > r.bottom - 56 && d.last > d.y + 12 ? 9 : 0;
      if (by) { d.box.scrollTop += by; drag(d.last); }
    }, 16);
  }
  function drag(y) {
    d.last = y;
    const by = y - d.y + d.box.scrollTop - d.scroll;
    slide(d.row, 0, by);
    d.to = Math.max(0, Math.min(d.rows.length - 1, d.from + Math.round(by / d.step)));
    d.rows.forEach((r, i) => { if (r !== d.row) slide(r, 0, i > d.from && i <= d.to ? -d.step : i < d.from && i >= d.to ? d.step : 0); });
  }
  function drop() {
    const { from, to, rows, row, box, auto } = d;
    clearInterval(auto);
    d = null;
    box.classList.remove('sorting');
    row.classList.remove('lifted');
    rows.forEach((r) => slide(r, 0));
    on.move(from, to);
  }
}
