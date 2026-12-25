# RustY для Android

Kotlin тримає відтворення, сповіщення, віджети й оновлення. Інтерфейс телефона лежить у `android/ui`, спільна логіка береться з `ui/js`, а сторінкою YouTube Music керує той самий `src-tauri/src/engine.js`. Зміни в цих спільних файлах впливають і на Windows.

## Збірка

Потрібні JDK 17 і Android SDK 36.

```powershell
cd android
.\gradlew.bat :app:testDebugUnitTest
.\gradlew.bat :app:assembleRelease
```

Релізний APK підписується, якщо є `%USERPROFILE%\.rusty-android\key.properties` (або шлях у `RUSTY_ANDROID_KEY`) з полями `storeFile`, `storePassword`, `keyAlias`, `keyPassword`. Ключ не зберігається в репозиторії. Без нього оновлення не встановиться поверх старої версії.

Версія спільна з Windows: `src-tauri/tauri.conf.json`. Застосунок шукає оновлення в останньому релізі за назвою `RustY_x.y.z_android.apk`, тому APK треба додавати **в той самий реліз**, що й файли для Windows: окремий реліз лише з APK зламав би оновлення на комп'ютерах. GitHub Actions публікує файли для Windows, а підписаний APK додається вручну: `gh release upload vX.Y.Z RustY_X.Y.Z_android.apk`.

## Чим відрізняється від Windows

| Windows | Android |
| --- | --- |
| Трей, автозапуск, міні-плеєр поверх вікон | Сповіщення, екран блокування, віджети |
| Гучність у програмі | Кнопки гучності телефона |
| Права кнопка миші | Довге натискання |
| Перетягування пісні в чергу | Рух рядка вправо |
| Тека тем і пошук Spicetify | Імпорт теки з темою |
| Оновлення ставиться саме | Android щоразу питає дозволу |

Кнопку «Пропустити» в рекламі YouTube приймає лише на своїй сторінці, тому RustY відкриває її, коли пропуск доступний.
