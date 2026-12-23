// Updates from GitHub releases: check, download, restart.
import { invoke, listen } from './bridge.js';
import { t } from './i18n.js';
import * as S from './settings.js';
import { $, big, esc, icon, toast } from './ui.js';

const st = { info: null, progress: null, ready: false, have: '' };
const redraw = () => { const el = $('#update'); if (el) el.innerHTML = panel(); document.body.classList.toggle('has-update', !!st.info); };

export function panel() {
  if (!st.info) return '';
  const sub = st.ready ? t('updReady') : st.progress !== null ? t('updLoading', Math.round(st.progress * 100)) : t('updHave', st.have);
  const act = st.ready ? big('upd-install', t('updRestart'), '', 'prim') : st.progress === null ? big('upd-get', t('updGet'), '', 'prim') : '';
  return `<div class="upd"><span class="box">${icon('download', 24)}</span><div><b>${esc(t('updFound', st.info.version))}</b><span>${esc(sub)}</span></div><button class="link" data-act="upd-notes">${t('whatsNew')}</button>${act}</div>`;
}
export async function check(manual = false) {
  try {
    st.have = await invoke('app_version');
    st.info = await invoke('update_check');
    if (!st.info && manual) toast(t('updNone'));
    if (st.info && S.get('updAuto')) await download();
    else if (st.info && !manual) toast(t('updFound', st.info.version));
  } catch (e) {
    console.warn('update', e);
    if (manual) toast(t('updFail'));
  }
  redraw();
}
export async function download() {
  if (st.ready || st.progress !== null) return;
  st.progress = 0;
  redraw();
  try {
    await invoke('update_download');
    st.ready = true;
    toast(t('updFound', st.info.version), { label: t('updRestart'), run: install });
  } catch (e) { console.warn('update', e); toast(t('updFail')); }
  st.progress = null;
  redraw();
}
export const install = () => invoke('update_install').catch((e) => { console.warn(e); toast(t('updFail')); });
export const notes = () => invoke('open_link', { url: `https://github.com/lnikons/RustY/releases/tag/v${st.info.version}` });
listen('update-progress', (p) => { st.progress = p ?? 0; redraw(); });
