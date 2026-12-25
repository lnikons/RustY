// The shared scripts talk to Tauri on Windows. Here the same calls go to the Android app (Ui.kt).
(() => {
  const port = window.rustyNative;
  const waiting = new Map();
  const subs = new Map();
  let next = 1;
  const invoke = (cmd, args = {}) => new Promise((resolve, reject) => {
    const id = next++;
    waiting.set(id, { resolve, reject, cmd });
    port.postMessage(JSON.stringify({ id, cmd, args }));
  });
  // Cover bytes come as text: the channel carries no binary data.
  const bytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  port.onmessage = ({ data }) => {
    const cut = data.indexOf('\n');
    const name = data.slice(0, cut);
    const payload = JSON.parse(data.slice(cut + 1));
    if (name !== '=') return void (subs.get(name) ?? []).forEach((f) => f({ payload }));
    const w = waiting.get(payload.id);
    waiting.delete(payload.id);
    if (!w) return;
    if ('err' in payload) w.reject(new Error(payload.err));
    else w.resolve(w.cmd === 'fetch_image' ? bytes(payload.ok) : payload.ok);
  };
  window.__TAURI__ = {
    core: { invoke },
    event: { listen: async (name, f) => { subs.set(name, [...(subs.get(name) ?? []), f]); } },
    window: { getCurrentWindow: () => ({}) },
  };
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: (text) => invoke('copy', { text }) } });
})();
