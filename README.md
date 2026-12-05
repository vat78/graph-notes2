# Мои заметки

Технический прототип второго этапа: общий React-клиент для браузера и Android (Capacitor), Fastify-сервер и общий пакет TypeScript. Модель данных: [спецификация](docs/spec/domain-model.md). Данные заметок и синхронизация добавляются следующими шагами.

## Подготовка

Нужны Node.js 22.12+ и npm. Для Android — Android Studio и SDK, совместимые с установленным Capacitor; см. [требования Capacitor 8](https://capacitorjs.com/docs/v8/getting-started/environment-setup). Используйте JDK из Android Studio.

```sh
npm ci
npm run build
npm run check
npm test
```

## Браузер и сервер

```sh
npm run dev
```

Откройте http://localhost:5173, оставьте адрес `http://localhost:3000` и нажмите «Проверить соединение». Ожидается зелёное сообщение о работающем сервере. Недоступный сервер, неверный ответ и ожидание более восьми секунд показываются ошибкой. Веб-сборка соответствует запуску через Vite; автономная загрузка браузера без сети появится в следующих шагах.

Сервер: `GET /health` → `{"status":"ok","service":"my-notes","protocolVersion":1}`. По умолчанию слушает только `127.0.0.1:3000`. Настройки: `HOST`, `PORT`, `CORS_ORIGINS` (разделённый запятыми список разрешённых origins). Стандартный список разрешает локальный Vite и Android Capacitor. Пока сервер не имеет аутентификации и предназначен для тестовых данных.

## Android

```sh
npm run android:sync
npm run android:open
```

Для сборки из терминала на macOS после синхронизации:

```sh
JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home" ./apps/client/android/gradlew -p apps/client/android assembleDebug
```

SDK должен быть указан через `ANDROID_HOME` либо локальный `apps/client/android/local.properties` (`sdk.dir=...`); Android Studio создаёт этот файл автоматически. APK: `apps/client/android/app/build/outputs/apk/debug/app-debug.apk`.

В Android Studio выберите телефон с включённой USB-отладкой и выполните Run. В APK включена собранная веб-версия; Vite для телефона запускать не нужно. После изменения клиента повторяйте `npm run android:sync` и сборку APK.

Самый простой способ связи с сервером через USB:

```sh
# В первом терминале:
npm run dev -w @my-notes/server
# В другом терминале, после разрешения USB-отладки на телефоне:
adb reverse tcp:3000 tcp:3000
```

В приложении оставьте `http://localhost:3000`. После переподключения телефона `adb reverse` может потребоваться повторить. Для эмулятора также подходит `http://10.0.2.2:3000`.

Для проверки по Wi-Fi запустите сервер с `HOST=0.0.0.0 npm run dev -w @my-notes/server`, укажите на телефоне `http://<LAN-IP-компьютера>:3000` и разрешите входящие подключения в локальном firewall. Обе машины должны находиться в одной доступной сети. Для открытия веб-клиента с другого устройства запустите Vite с `npm run dev -w @my-notes/client -- --host 0.0.0.0` и добавьте его origin в `CORS_ORIGINS` сервера.

В Android разрешён HTTP только в debug-сборке для локальной проверки. Release требует HTTPS. Адрес по умолчанию можно задать переменной `VITE_API_URL` перед сборкой; на экране он редактируется. Не размещайте секреты в переменных Vite.

## Структура

- `apps/client` — React-интерфейс и нативный проект Capacitor Android.
- `apps/server` — Fastify-сервер.
- `packages/shared` — общий контракт и проверка ответа сервера.
- `docs` — модель данных, планы и результаты прототипа.

## Проверка первой задачи

- [x] В браузере отображается экран и успешный ответ сервера.
- [x] Ошибка соединения видна при недоступном сервере.
- [x] Debug APK собирается.
- [x] APK установлен в эмулятор Pixel 9 Pro в Android Studio; соединение с сервером работает.
- [ ] APK устанавливается на реальный телефон.
- [ ] Тот же экран открывается на реальном Android-телефоне и получает ответ сервера.

Статус фактических проверок: [отчёт](docs/prototype-step-01.md). Шаг завершён после проверки на реальном телефоне.
