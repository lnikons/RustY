// Settings for the phone: no tray, autostart or window options, but battery, widgets and one column.
import { engine, invoke } from './bridge.js';
import { getLang, LANGS, t } from './i18n.js';
import { library } from './library.js';
import { downloadsLine, fairLine, saveToLine } from './pages.js';
import * as S from './settings.js';
import * as Th from './theme.js';
import * as U from './update.js';
import { big, btn, esc, head, icon } from './ui.js';

const line = (label, sub, control) => `<div class="set"><div><b>${esc(label)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}</div>${control}</div>`;
const toggle = (key, label, sub) => line(t(label), sub ? t(sub) : '', `<button class="tog" role="switch" aria-checked="${!!S.get(key)}" aria-label="${esc(t(label))}" data-act="toggle" data-k="${key}"></button>`);
const select = (key, label, value, options) => `<select data-k="${key}" aria-label="${esc(label)}">${Object.entries(options).map(([v, n]) => `<option value="${esc(v)}"${v === value ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select>`;
const group = (title, body) => `<section class="shelf">${head(title)}<div>${body}</div></section>`;
const art = { row: '<i class="a"></i><i class="l"></i><i class="b"></i>', shelf: '<i class="a"></i><i class="l"></i><i class="b"></i><s></s><s></s><s></s><s></s>', recent: '<i class="a"></i><i class="l"></i><i class="b"></i><s></s><s></s><s></s><s></s>', disc: '<i class="o"></i>' };

export async function settingsPage() {
  const [version, free] = await Promise.all([invoke('app_version'), invoke('battery')]);
  const themes = Th.getThemes();
  const active = Th.activeTheme();
  const accents = { song: t('accSong'), windows: t('accWin'), own: t('accOwn'), ...(active ? { theme: t('accTheme') } : {}) };
  const swatch = (s) => ['main', 'sidebar', 'button', 'text'].map((k) => `<i style="background:${esc(s[k] ?? s.main ?? '#888888')}"></i>`).join('');
  const themeCard = (name, title, colors) => { const on = (active?.name ?? '') === name; return `<div class="theme${on ? ' on' : ''}"><button data-act="theme" data-v="${esc(name)}" aria-pressed="${on}"><span class="sw">${colors}</span><b>${esc(title)}</b></button>${name ? btn('theme-delete', t('remove'), 'trash-2', 18) : ''}</div>`; };
  return {
    data: {},
    html: `<div class="pad"><h1>${t('settings')}</h1><div id="update">${U.panel()}</div>
      ${group(t('account'), line(engine.loggedIn ? library.account?.name || t('signedIn') : t('notSigned'), '', engine.loggedIn ? big('logout', t('logout'), 'log-out') : big('login', t('login'), '', 'prim')))}
      ${group(t('playback'), fairLine() + saveToLine() + toggle('autoplay', 'autoplay', 'autoplayNote') + downloadsLine() + line(t('battery'), t('batteryNote'), free ? `<span class="ok">${icon('check', 18)}${t('batteryOn')}</span>` : big('battery', t('allow'), '')) + line(t('openEngine'), t('openEngineNote'), big('engine', t('open'), '')))}
      <section class="shelf">${head(t('widgets'))}<p class="bio">${t('widgetsNote')}</p><div class="wids">${['row', 'shelf', 'recent', 'disc'].map((k) => `<button data-act="widget" data-v="${k}"><span class="wid ${k}">${art[k]}</span><b>${t('w' + k[0].toUpperCase() + k.slice(1))}</b></button>`).join('')}</div></section>
      ${group(t('look'), line(t('language'), '', select('lang', t('language'), getLang(), LANGS))
        + (active ? (active.schemes.length > 1 ? line(t('scheme'), active.name, select('scheme', t('scheme'), S.get('scheme') || active.schemes[0][0], Object.fromEntries(active.schemes.map(([n]) => [n, n])))) : '')
          : line(t('mode'), '', select('mode', t('mode'), S.get('mode'), { dark: t('dark'), light: t('light'), system: t('system') })) + toggle('tint', 'tint', 'tintNote'))
        + `<div class="set tall"><b>${t('accent')}</b><div class="seg" role="radiogroup" aria-label="${t('accent')}">${Object.entries(accents).map(([k, n]) => `<button role="radio" aria-checked="${S.get('accent') === k}" data-act="accent" data-v="${k}">${esc(n)}</button>`).join('')}</div>${S.get('accent') === 'own' ? `<label class="color"><input type="color" value="${esc(S.get('accentColor'))}" data-k="accentColor">${t('pickColor')}</label>` : ''}</div>`)}
      <section class="shelf">${head(t('themes'))}<p class="bio">${t('themesNote')}</p><div class="themes">${themeCard('', t('standard'), '<i style="background:#12302c"></i><i style="background:#1b3b36"></i><i style="background:#ffb454"></i><i style="background:#eef6f2"></i>')}${themes.map((x) => themeCard(x.name, x.name, swatch(x.schemes[0][1]))).join('')}</div>
      <div class="acts">${big('theme-import', t('importTheme'), 'download')}</div></section>
      ${group(t('updates'), toggle('updCheck', 'updCheck', 'updCheckNote') + toggle('updAuto', 'updAuto') + line(t('version', version), '', big('upd-check', t('updNow'), '')) + line(t('appInfo'), '', big('app-info', t('open'), '')))}</div>`,
  };
}
