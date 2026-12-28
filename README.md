<p align="center"><img src="docs/icon.svg" width="96" alt=""></p>
<h1 align="center">RustY</h1>
<p align="center">Легкий клієнт YouTube Music для Windows (Rust і Tauri) та Android · <a href="#english">English</a></p>

![Налаштування RustY](docs/settings.jpg)

> Неофіційний некомерційний проєкт. Не пов'язаний із Google чи YouTube. YouTube Music є торговою маркою Google LLC.

## Можливості

- Головна, пошук, бібліотека, альбоми, плейлисти, виконавці, радіо, черга
- Додавання до плейлистів як у Spotify: «+» одразу зберігає пісню в «Уподобане» або в плейлист, вибраний у налаштуваннях, а галочка означає, що пісня вже десь збережена, і відкриває список усіх плейлистів. Пісню також можна перетягнути на плейлист
- Ваговий шаффл: щоразу новий порядок, а пісні, що давно не звучали, мають трохи більше шансів (сила налаштовується). Смарт шаффл час від часу додає схожі пісні, яких немає у ваших плейлистах
- «Ефір»: нескінченний потік під ваш смак, який враховує, що ви слухаєте, лайкаєте й пропускаєте
- Завантаження пісень для прослуховування без інтернету, якщо у вас є YouTube Music Premium
- Синхронізований текст пісні, міні-плеєр поверх вікон, медіаклавіші, трей
- Акцентний колір: із пісні, як у Windows або свій
- [Власні теми](docs/themes.md): `color.ini` з ключами Spicetify та `user.css`
- Українська, російська, англійська
- Підписані автоматичні оновлення з GitHub Releases

## Встановлення

Завантажте `RustY_x.y.z_x64-setup.exe` з [останнього релізу](https://github.com/lnikons/RustY/releases/latest). Права адміністратора не потрібні. Завантажуйте RustY лише звідси.
**Windows.** Інсталятор не має платного сертифіката, тому Windows може показати попередження: **Докладніше → Виконати в будь-якому разі**.

## Android

Завантажте `RustY_x.y.z_android.apk` з [останнього релізу](https://github.com/lnikons/RustY/releases/latest), відкрийте на телефоні й дозвольте встановлення з цього джерела. Про нові версії застосунок повідомить сам.

Окремий застосунок для телефона (Android 12+), а не зменшене вікно: нижні вкладки, жести, керування в сповіщенні, на екрані блокування й з навушників, чотири віджети для головного екрана. Збірка: [`android`](android/README.md).

## Як це працює

RustY відкриває офіційну сторінку music.youtube.com у прихованому вікні. Вона відтворює музику й робить запити від вашого імені, а RustY показує власний інтерфейс. Тому:

- пароль ви вводите на сторінці Google, програма його не отримує;
- сеанс входу зберігається лише на вашому комп'ютері, у профілі WebView2 (`%LOCALAPPDATA%\io.github.lnikons.rusty`). Щоб підписувати запити, скрипт RustY усередині сторінки YouTube Music читає один її cookie (`SAPISID`), як це робить і сам сайт. Нікуди, крім YouTube, він не передається;
- перед видаленням програми вийдіть з акаунта або позначте в деінсталяторі видалення даних, інакше сеанс лишиться на диску;
- завантажує й відтворює пісні без інтернету теж сама сторінка YouTube Music, своєю функцією для Premium: пісні лежать у її сховищі й грають лише там, скільки дозволяє сайт. RustY зберігає копію файлів сторінки, щоб вона відкривалася без мережі. Вихід з акаунта в RustY видаляє все це;
- історія прослуховувань для шаффла й «Ефіру» та копія списків ваших плейлистів зберігаються лише на вашому пристрої;
- реклама й обмеження акаунта без Premium залишаються такими ж, як на сайті;
- офіційного API немає, тож після змін на сайті щось може тимчасово зламатися.

Крім Google, програма звертається до [LRCLIB](https://lrclib.net) по тексти (назва пісні й виконавець) і до GitHub по оновлення. Аналітики немає.

## Збірка

Потрібні [Rust](https://rustup.rs), Node.js 22+ і Visual Studio Build Tools (C++).

```powershell
cargo test --manifest-path src-tauri/Cargo.toml
node --test "tests/*.test.mjs"
npx @tauri-apps/cli@2 build --no-bundle
```

Реліз: підняти версію в `src-tauri/tauri.conf.json` і `src-tauri/Cargo.toml`, потім надіслати тег `vX.Y.Z`. GitHub Actions збере, підпише й опублікує інсталятор.

| Папка | Що там |
| --- | --- |
| `src-tauri/src` | Вікна, трей, теми, оновлення; `engine.js` керує сторінкою YouTube Music |
| `ui` | Інтерфейс: звичайні HTML, CSS і JavaScript без збирання |
| `android` | Застосунок для телефона: Kotlin і власний інтерфейс, спільна логіка з `ui/js` |
| `tests` | Тести розбору даних, кольорів і перекладів |

---

<h2 id="english">English</h2>

A lightweight YouTube Music client for Windows, built with Rust and Tauri. Spotify-style "save to playlists" menu with check marks, a shuffle that favours songs you haven't heard for a while, a smart shuffle that adds new similar songs, an endless personal stream ("On Air"), downloads for offline listening with YouTube Music Premium, synced lyrics, mini player, media keys, accent color from the song, from Windows or your own, [custom themes](docs/themes.md) with Spicetify-compatible `color.ini`, three languages (Ukrainian, Russian, English) and signed automatic updates. There is also an [Android app](android/README.md) (Android 12+) with background playback and four home screen widgets.

RustY keeps the official music.youtube.com page in a hidden window: it plays the music and makes the requests with your own session, so the app never receives your password. The session stays on your computer in the WebView2 profile. To sign requests, RustY's script inside the YouTube Music page reads one of its cookies (`SAPISID`), just like the site itself does, and sends it nowhere else. Sign out before uninstalling, or tick "delete app data". Downloads are made, stored and played by the YouTube Music page itself with its own Premium feature; RustY keeps a copy of that page's files so it opens without a connection, and signing out in RustY removes it all. Listening history and a copy of your playlists' contents stay on your device. Ads and non-Premium limits stay as they are on the site. There is no official API, so changes on the site may break things for a while.

Download the installer from the [latest release](https://github.com/lnikons/RustY/releases/latest). Unofficial, not affiliated with Google.

## Подяки / Credits

Ідея та устрій інтерфейсу натхненні [Rustify](https://github.com/OfficialLew/rustify). Іконки [Lucide](https://lucide.dev) (ISC), шрифти Onest і Unbounded (OFL). Код під ліцензією [MIT](LICENSE).
