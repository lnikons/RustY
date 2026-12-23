# Теми RustY / Themes

![Тема в RustY](theme.jpg)

Тема — це папка з `color.ini` і, за бажанням, `user.css`. **Налаштування → Теми → Відкрити папку тем**, покладіть туди папку й натисніть «Оновити список», або скористайтеся «Імпортувати папку».

*A theme is a folder with `color.ini` and an optional `user.css`. Use Settings → Themes to open the themes folder or import one.*

## color.ini

Формат і ключі як у Spicetify. Кожен розділ є окремою схемою кольорів.

```ini
[Dark]
text               = ECEFF4
subtext            = B8C2D3
main               = 2E3440   ; тло сторінки / page
sidebar            = 272C36   ; бічна панель / sidebar
player             = 272C36   ; плеєр / player bar
card               = 3B4252   ; картки / cards
main-elevated      = 3B4252   ; кнопки, меню / buttons, menus
highlight-elevated = 434C5E   ; наведення / hover
button             = 88C0D0   ; акцент / accent
```

Обов'язкових ключів немає: чого бракує, RustY виведе з `main` і `text`.

## user.css

Завантажується після стилів програми. Кольори схеми доступні як `--spice-text`, `--spice-rgb-text` тощо, а власні змінні RustY це `--panel`, `--side`, `--shell`, `--player`, `--raise`, `--hover`, `--line`, `--t`, `--t2`, `--acc`, `--acc-t`, `--on`.

```css
/* @rusty */
.card .cv { border-radius: 26px; }
#player { border-radius: 0; margin: 0; }
```

Рядок `@rusty` потрібен для імпорту через кнопку: CSS тем Spicetify написаний під сторінку Spotify, тому без цієї позначки імпортуються лише кольори. Зовнішні адреси в CSS заблоковано.

*The `@rusty` comment tells the importer the CSS is meant for RustY; without it only the colors are taken.*
