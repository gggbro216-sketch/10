# TokenPlan Code

Мобильный ИИ-агент (PWA/APK) — копия рабочей среды Claude Code для Android.

## Что умеет

- Чат с ИИ-агентом через **любую OpenAI-совместимую** модель (OpenAI, OpenRouter, DeepSeek, LM Studio, Ollama с OpenAI-эндпоинтом, свои прокси и т.д.).
- Стриминг ответов, tool calling, кнопка стоп.
- **Виртуальная файловая система проекта** — файлы сохраняются в localStorage устройства.
- Прогресс-стрип: «шаг N», текущий инструмент (`→ running` → `✓ done` / `✗ err`), индикатор «печатаю…».
- **Без лимита шагов**: агент работает до финального ответа, останавливается только по кнопке ▼ («Стоп»).
- **Авто-сжатие истории**: когда диалог разрастается, старая часть сворачивается в одну system-сводку.
- **Интернет**: `fetch_url` (GET/POST/PUT/DELETE, заголовки и тело, авто-прокси при CORS), `web_search` (DuckDuckGo), `download_file` (текст/бинарь в ФС).
- **Изоляция кода**: `run_js_async` — Web Worker с таймаутом 5–20 с (await работает); `run_js` — синхронный on-main.
- **Бэкап проекта**: `export_fs` / `import_fs` (JSON-строка прямо в чате).

## Инструменты агента

| Имя | Назначение |
|---|---|
| `list_files` | список файлов проекта |
| `read_file` / `write_file` / `delete_file` | работа с файлами |
| `search` | поиск по проекту (строка или regex) |
| `run_js` | синхронный JS, `console.log` + `return` |
| `run_js_async` | async JS в Web Worker c таймаутом (isolated) |
| `fetch_url` | HTTP-запрос, авто-прокси `r.jina.ai` при CORS |
| `web_search` | поиск в DuckDuckGo (HTML-парсинг, до 10 результатов) |
| `download_file` | скачать URL в ФС (бинарник — как `data:`) |
| `export_fs` / `import_fs` | бэкап/восстановление всех файлов |

## Как пользоваться

1. Открой ⚙ и заполни:
   - **Base URL** — например `https://api.openai.com/v1`, `https://openrouter.ai/api/v1`, `https://api.deepseek.com/v1`, `http://localhost:1234/v1` (LM Studio).
   - **API ключ** — свой ключ провайдера (хранится только в браузере, никуда больше не уходит).
   - **Модель** — например `gpt-4o-mini`, `claude-sonnet-4` (через OpenRouter), `deepseek-chat`.
   - Кнопка **Проверить** — запросом `GET /models` покажет, какие модели доступны.
2. Напиши задачу в поле снизу. Агент сам вызовет нужные инструменты.
3. Панель ☰ — список файлов проекта, кнопка «+ Файл».

## Ограничения

- Модель должна поддерживать **tool calling** (function calling). Иначе инструменты не сработают.
- CORS: часть провайдеров (например, локальный Ollama без настройки) блокирует запросы из браузера. Для GET `fetch_url` работает через прокси `r.jina.ai`, для POST/PUT — нет.
- `run_js` не изолирован — не запускайте вредоносный код. `run_js_async` изолирован Worker'ом, но в старых WebView есть fallback на main-thread (без изоляции, с таймаутом).
- Файлы хранятся в localStorage — при очистке данных браузера удаляются. Используйте `export_fs` для бэкапа.
- Сжатие истории — клиентское, эвристическое (не вызывает модель, потому теряются нюансы старых сообщений).

## Структура

```
index.html          — разметка + прогресс-стрип + индикатор typing
style.css           — тёмная тема, анимации (.progress/.typing/.msg)
settings.js         — сохранение настроек (localStorage)
tools.js            — VFS + песочница (run_js/run_js_async) + интернет + бэкап
api.js              — клиент /chat/completions с tool calling и стримингом
agent.js            — цикл агента, реестр инструментов, сжатие истории
app.js              — UI: рендер, стриминг, хуки прогресса, drawer, настройки
manifest.webmanifest, sw.js, favicon.svg — PWA
android/ + .github/workflows/build-apk.yml — сборка APK
```
