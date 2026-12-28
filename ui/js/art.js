// Covers of downloaded songs, kept on this device so that they are there without a connection too.
import { invoke, net } from './bridge.js';
import * as Parse from './parse.js';
import * as Store from './store.js';

/** picture address without its size → { blob, url } */
const kept = new Map();
const base = (url) => String(url ?? '').replace(/=(w\d+-h\d+|s\d+)[^=]*$/, '');
const add = ({ key, blob }) => kept.set(key, { blob, url: URL.createObjectURL(blob) });
for (const x of await Store.list('art ')) add(x);

/** The kept picture as an address for `<img>`, if there is one. */
export const local = (url) => kept.get(base(url))?.url;
/** The kept picture itself. */
export const picture = (url) => kept.get(base(url))?.blob ?? [...kept.values()].find((x) => x.url === url)?.blob;
/** The address of a picture `px` wide; without a connection, the kept one. */
export const sized = (url, px) => (net.online ? null : local(url)) ?? Parse.sized(url, px);

const coming = new Set();
export async function keep(url) {
  const key = base(url);
  if (!key || kept.has(key) || coming.has(key)) return;
  coming.add(key);
  try {
    // The phone's own copy is for the lock screen and the widgets.
    const blob = new Blob([await invoke('fetch_image', { url: Parse.sized(url, 544), pin: true })]);
    add({ key, blob });
    await Store.put('art ' + key, { key, blob });
  } catch (e) { console.warn('cover', e); }
  coming.delete(key);
}
/** Forgets the pictures that none of these addresses need. */
export function leave(urls) {
  const used = new Set([...urls].map(base));
  for (const [key, { url }] of kept) {
    if (used.has(key)) continue;
    URL.revokeObjectURL(url);
    kept.delete(key);
    Store.del('art ' + key);
    invoke('unpin_image', { url: Parse.sized(key === url ? url : key + (/googleusercontent\.com|ggpht\.com/.test(key) ? '=s0' : ''), 544) }).catch(() => { /* only the phone has it */ });
  }
}
