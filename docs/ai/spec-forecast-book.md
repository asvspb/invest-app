# ТЗ — Forecast Book: SQLite-база прогнозов, фактов и скоринга

> Автор: архитектор (по `docs/ai/architect.md` §5). Исполнитель: кодер (`docs/ai/coder.md`).
> Задача из обсуждения 16.10.2026: регулярный обзор аналитики, сбор прогнозов,
> оценка их точности и контроль итога. Вводит в проект БД — **в одной задаче с ней
> обновляется SSOT (§12 ниже), иначе AGENTS.md §4 начнёт реджектить код с БД.**

---

## 🏗 Архитектурный разбор & Blast Radius

**Проблема.** Прогнозы (советник, консенсус аналитиков, собственные ожидания) сейчас живут
в переписке и промптах — их не с чем сверить posteriori. Для «предсказал → сбылось ли»
нужно три персистентных сущности: прогноз (с датой цели), факт (регулярные снимки метрик),
оценка (вычисляемая связка). TTL-кеш в памяти и `bank-*.json` для этого не годятся:
нет истории и нет запросов.

**Решение.** SQLite через `better-sqlite3` (синхронный, встраиваемый, без отдельного сервиса).
Файл `data/invest.db`, каталог `data/` — Docker-volume. «Миграции» на текущем масштабе —
`CREATE TABLE IF NOT EXISTS` при старте сервера. Без ORM; типизация строк — интерфейсы
в `src/shared/types.ts` по существующей конвенции §6.5.

**Blast radius:**
- `package.json` — +1 prod-зависимость (`better-sqlite3`, нативный биндинг → проверить `docker build`).
- `server/` — новый модуль `server/db.ts` (< 300 строк, инициализация + миграции);
  новый модуль `server/forecastRoutes.ts` (REST); `server/server.ts` — регистрация роутов,
  запуск снапшотера (переиспользуем существующие fetch-хелперы ЦБ, не дублируем).
- `src/shared/types.ts` — +интерфейсы `Forecast`, `Observation`, `ForecastScore`.
- `index.html` / `src/calculators/` — **не затрагиваются** (UI прогнозной книги — отдельная задача;
  здесь только сервер и API).
- `AGENTS.md`, `docs/tech-debt.md` — правки SSOT (§12).

**Сущностей: 5** (`server/db.ts`, `server/forecastRoutes.ts`, `server/server.ts`,
`src/shared/types.ts`, `package.json`) + документация.

---

## 📋 Детальное ТЗ

### 1. Схема БД (`server/db.ts`)

```sql
CREATE TABLE IF NOT EXISTS forecasts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  metric TEXT NOT NULL,          -- 'key_rate' | 'usd_rub' | 'eur_rub' | 'gold' | 'dep_top_1y'
  source TEXT NOT NULL,          -- 'advisor-v4' | 'consensus' | 'cbr_guide' | 'manual'
  author TEXT,                   -- кто/что записал (название модели, банка, 'self')
  target_date TEXT NOT NULL,     -- ISO-дата, к которой относится прогноз (YYYY-MM-DD)
  predicted_value REAL NOT NULL, -- точечный прогноз
  direction TEXT,                -- NULL | 'up' | 'down' | 'flat' (для оценки знака)
  probability REAL,              -- NULL | 0..1 — уверенность в direction (для Brier)
  made_at TEXT NOT NULL,         -- ISO-datetime момента прогноза (авто: now)
  horizon_days INTEGER NOT NULL, -- target_date - made_at в днях (вычисляется при вставке)
  notes TEXT
);
CREATE TABLE IF NOT EXISTS observations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  metric TEXT NOT NULL,
  as_of_date TEXT NOT NULL,      -- дата факта (для key_rate — дата решения ЦБ)
  value REAL NOT NULL,
  source TEXT NOT NULL,          -- 'cbr' | 'banki' | 'manual'
  UNIQUE(metric, as_of_date, source)  -- upsert: повторный снапшот не плодит дублей
);
CREATE INDEX IF NOT EXISTS idx_forecasts_open ON forecasts(metric, target_date);
CREATE INDEX IF NOT EXISTS idx_obs_metric_date ON observations(metric, as_of_date);
```

Оценки **не хранятся** — вычисляются на лету в SQL/JS при `GET /api/forecast-score`
(нет риска рассинхрона «пересчитали факт — забыли обновить скор»). Исключение §6.7
(минимальный диф) применяется сознательно.

### 2. Инициализация (`server/db.ts`)

- `const DB_PATH = path.join(process.env.DATA_DIR ?? 'data', 'invest.db')` —
  `DATA_DIR` единственная новая env (по умолчанию `./data`); каталог создаётся
  `fs.mkdirSync(..., { recursive: true })` при старте.
- Экспорт `getDb(): Database` (singleton), `initDb(): void` (открывает, включает
  `PRAGMA journal_mode = WAL`, выполняет DDL выше). Никаких `as any` — типизируем
  строки через генерики обёртки-хелперы (`db.prepare(...).get(...) as Forecast | undefined`
  допустимо только через type guard/проверку полей — лучше узкий маппер).

### 3. REST API (`server/forecastRoutes.ts`, префикс `/api/fc`)

| Метод/путь | Назначение |
|---|---|
| `POST /api/fc/forecasts` | создать прогноз (валидация полей, `made_at`=now, `horizon_days` сервер) |
| `GET /api/fc/forecasts?metric=&open=true` | список; `open=true` — только `target_date >= сегодня` |
| `DELETE /api/fc/forecasts/:id` | удалить ошибочную запись (не для сокрытия истории!) |
| `POST /api/fc/observations` | вручную добавить факт (валидация UNIQUE → 409 или upsert `?replace=true`) |
| `GET /api/fc/observations?metric=&from=&to=` | серия фактов |
| `GET /api/fc/score` | оценённые прогнозы: к каждому forecast с прошедшим `target_date` подбирается ближайший факт ≤ 7 дней от цели; если факта нет — прогноз в списке без оценки |

Валидация: неизвестный `metric` → 400 со списком допустимых (константа-enum `METRICS`);
`probability` вне 0..1 → 400; все ответы — `{ error: string }` при отказе (никаких падений).

### 4. Скоринг (`GET /api/fc/score`, чистая функция в `server/forecastRoutes.ts` или отдельный `server/score.ts`)

Для каждого прогноза с `target_date < today` и найденным фактом `actual`:
- `abs_error = actual - predicted_value`; `pct_error = abs_error / actual * 100`;
- `direction_hit` — совпал ли предсказанный `direction` с фактическим
  (факт vs значение метрики на `made_at`, берётся из observations);
- если задана `probability` — `brier = (probability - outcome)²`, где outcome ∈ {0,1}.

Чистая функция `scoreForecast(forecast, actual, baselineAtMadeAt) -> ForecastScore`:
вход-объекты, выход-объект, без `req/res` (§6.2) — под будущие тесты (TD-4).

### 5. Снапшотер фактов (`server/server.ts`)

- При старте + `setInterval` раз в час: подтянуть ключевую ставку, USD/RUB, EUR/RUB,
  золото существующими хелперами (`loadCbrKeyRate`, парсеры XML) и upsert'нуть в
  `observations` (source `'cbr'`, `as_of_date` = дата данных ЦБ, не сегодня — важно
  для ключевой ставки, меняющейся только в дни решений).
- Ошибки снапшота — `console.error` с контекстом метрики, не роняют сервер и не мешают
  `/api/*` (снапшот — фоновый процесс).
- `banki.ru` (dep_top_1y) — **вне этой задачи**: JSON-срезы существуют, но парсер
  banki-каталога ещё не портирован в сервер (см. §12, tech-debt TD-5).

### 5a. Источники данных: MOEX ISS, smart-lab, finmarket (решение от 16.10.2026)

Проверено живыми запросами 16.10.2026. Итог: **один API-источник (MOEX ISS) + ручной
ввод прогнозов с HTML-источников** — без HTML-парсинга в v1.

**MOEX ISS — да, официальная интеграция.** `iss.moex.com`, бесплатный, без ключа,
JSON, документированный (moex.com/a2193). Проверенные эндпоинты (все `?iss.only=marketdata&iss.meta=off`):

| Метрика | Эндпоинт | Поле |
|---|---|---|
| IMOEX | `/iss/engines/stock/markets/index/securities/IMOEX.json` | `marketdata.CURRENTVALUE` |
| RTSI | аналогично `RTSI.json` | то же |
| RGBI (гособлигации) | аналогично `RGBI.json` (проверить принадлежность к index-движку; иначе `/iss/history/engines/stock/markets/index/securities/RGBI.json`) | `LASTVALUE` |
| USD/RUB (биржевой) | `/iss/engines/currency/markets/selt/securities/USD000UTSTOM.json` | `marketdata.LAST` |
| MCFTR (акции, полная доходность) | `/iss/history/.../index/boards/RTSI/securities/MCFTR.json` (проверено 30.10.2026: 7184,63) | `history.CLOSE` |
| RUGBITR-корзины (ОФЗ-ПД по срокам: 1Y / 3Y / 5Y / 5+ / 10Y) | `/iss/history/.../index/boards/RTSI/securities/RUGBITR{1Y,3Y,5Y,5+,10Y}.json` (проверено 29.10.2026: база 30.12.2010 = 100,00 у 1Y и 257,78 у остальных; RGBITR — доска `SNDX`) | `history.CLOSE` |
| Золото рублёвая унция | `/iss/engines/currency/markets/selt/securities/GLDRUB_TOM.json` (проверено 30.10.2026: `LAST`=10453) | `marketdata.LAST` |

Расширить enum `METRICS`: + `imoex`, `rtsi`, `rgbi`, `usd_moex` (биржевой курс, в дополнение
к `usd_rub` от ЦБ — это разные значения на 1–2 руб.), `mcftr`, `rgbitr_1y`/`rgbitr_3y`/
`rgbitr_5y`/`rgbitr_5p`/`rgbitr_10y`, `gold_rub`. Снапшотер шлёт те же upsert в
`observations` с `source='moex'`; `AbortController` + таймаут — как у ЦБ-хелперов (§7 SSOT).
Вежливость: один общий интервал на все метрики MOEX (не по запросу на каждую),
`User-Agent` проектный.

Назначение добавленных серий (из сессии верификации видео 29–30.10.2026): RUGBITR-корзины —
закрывают спор «короткие vs длинные ОФЗ» первичными данными (на 2010–2026 подтверждено:
рост 1Y≈3,25x; 3Y≈3,27x; 5Y≈2,86x; 5+≈2,55x; 10Y≈2,43x — инверсия сроков реальна);
`gold_rub` + `mcftr` — проверка чужих «20-летних экспериментов» и мониторинг признаков
отмены золотого сценария (ромашовский чек-лист) без ручных выписок.

**Низкочастотные внешние факты (квартал/день, read-only, без ключа) — добавить в тот же
часовой снапшотер с внутренним интервалом 24 ч:**

- `usd_share_reserves` — доля USD в мировых резервах, **IMF COFER** (квартальный CSV,
  `data.imf.org`); якорь против мифа «смерть доллара».
- `us_debt` — валовый госдолг США, **US Treasury `api.fiscaldata.treasury.gov`** (дневной,
  JSON); якорь против легенды «переоценка Форт-Нокса закроет долг» (запас 261,5 млн унций ×
  цена `gold_rub`-независимая унция — считать в UI, не в снапшотере).

Оба источника — официальные, бесплатные; при недоступности — `console.warn`, не блокируют
остальные метрики (как у Polymarket).

**smart-lab.ru — без API, только HTML (200 OK, но машины-выхода нет; проверенные
 guess-URL RSS/аналитики — 404).** Ценность: их опросы-консенсусы прогнозов ключевой
 ставки и аналитика. Решение: **ручной полуавтоматический ввод** — прогнозы с smart-lab
 вносятся человеком через `POST /api/fc/forecasts` с `source='smart-lab'`, `author=...`.
 Обоснование: прогнозов в месяц единицы, писать и поддерживать парсер под чужой HTML
 (вёрстка меняется без предупреждения, риск блокировок, правовая серая зона) ради
 5–10 записей в месяц — нарушение §6.7 (минимальный диф). HTML-парсер завести отдельной
 задачей, только если консенсус станет ежедневным и руками станет узким местом.

**finmarket.ru — только HTML, данные дублируют ЦБ+MOEX (курсы, ставки, новости).**
В v1 **не интегрируем**: всё, что у него есть уникального для прогнозной книги, покрывается
ручным вводом как для smart-lab. Пересмотреть, если понадобится конкретная фишка
(напр. их обзоры ставок по вкладам).

**Polymarket — да, read-only интеграция (добавлено 16.10.2026).** Прогнозный рынок;
цена контракта «Yes» = рыночная вероятность события. Проверено запросами 16.10.2026:
`gamma-api.polymarket.com` публичен, JSON, без ключа (ответ 200 из окружения проекта);
`data-api`/`clob` требуют точных параметров — не нужны, gamma достаточно. Только чтение:
торговля из РФ гео-заблокирована (ToS, USDC-кошелёк) — никаких ключей и транзакций.

- **Эндпоинт:** `GET https://gamma-api.polymarket.com/events?slug=<slug>&closed=false`
  (или `/markets?...`); из ответа брать `outcomePrices` / `bestBid-bestAsk` и
  `volumeNum`/`liquidityNum`. `AbortController` + таймаут — как у ЦБ/MOEX.
- **Справочник рынков — ручной:** 3–5 отобранных слагов в константе
  `POLYMARKET_MARKETS: { slug, question, metric }` в `server/server.ts`. Отбор человеком
  (читать resolution criteria!), не автопоиском — иначе зальём спортивный шум.
- **Запись:** снапшотер раз в сутки кладёт в `forecasts`: `source='polymarket'`,
  `author='market:<slug>'`, `metric='event'` (см. расширение схемы ниже),
  `predicted_value = цена Yes`, `probability = цена Yes`, `direction = NULL`,
  `target_date = дата разрешения рынка` (поле `endDate`), `notes = вопрос + ликвидность`.
- **Фильтр ликвидности (обязателен):** рынки с `liquidityNum < POLYMARKET_MIN_LIQ = 5000`
  или `volumeNum < 10_000` **не записываем** — тонкие рынки по геополитике двигаются одним
  ордером; вместо записи — `console.warn` с контекстом.
- **Скоринг:** только Brier (поле `probability` уже в схеме §1): `outcome = 1`, если рынок
  разрешился «Yes». `abs_error`/`direction_hit` для event-рынков не вычисляются (нет
  числовой шкалы) — `scoreForecast` пропускает их, помечая `type='event'`.
- **Расширение схемы §1 (минимальное):** в `forecasts` колонка `metric` перестаёт быть
  только enum-значением: допускается `'event'` + произвольный текст в `notes`. CHECK на
  enum снимаем только для этого значения; при `metric='event'` валидатор API требует
  непустой `notes` (вопрос рынка).
- **Дневная запись = отдельный прогноз:** каждый снапшот — новая строка `forecasts`
  (одна на день, `made_at` = момент снапшота). Так Brier-скор покажет динамику точности
  рынка по мере приближения события, а не одну финальную цену.
- Дедупликация: `UNIQUE`-аналога нет (PK автоинкремент) — снапшотер сам проверяет
  «есть ли уже запись этого slug за сегодня» перед вставкой (SELECT до INSERT).

**Metaculus — в v1 (решение владельца 02.12.2026: подключаем вместе с ручным вводом и
Polymarket), нужен бесплатный API-токен (изучено 16.10.2026).** Проверено:
анонимный доступ к `metaculus.com/api2/` закрыт (403 на все эндпоинты, включая RSS);
API работает при регистрации и заголовке `Authorization: Token <token>` (генерируется
в настройках аккаунта, раздел «API Access»; см. metaculus.com/api и анонс изменений
данных от 03.2026). Следствия для проекта:

- **Первый секрет в проекте.** Токен — только в env сервера (`METACULUS_TOKEN`), никогда
  в `public/`/коммитах; AGENTS.md §7 скорректирован: «единственный допустимый секрет —
  METACULUS_TOKEN (env сервера, не в `/api`, не в логах)». Решение владельца принято
  02.12.2026; `.env` и `/data/` исключены из git.
- **Ценность:** у Metaculus есть **числовые** вопросы («ставка ЦБ на 31.12.2026 = X%») с
  медианой сообщества — они ложатся в книгу как полноценные `predicted_value` + `probability`
  (Brier и abs-error), глубже Polymarket, который в основном бинарный. Горизонты длиннее,
  track record сообщества публичен (их же бенчмарки).
- **Механика при внедрении:** тот же паттерн, что Polymarket — ручной справочник ID
  вопросов (`METACULUS_QUESTIONS`), суточный снапшот → `forecasts` (`source='metaculus'`,
  `author='community:median'`), дедуп «одна запись на вопрос в день», фильтр по числу
  форкастеров (< 20 не записываем). Разрешение вопроса подтягивать при закрытии для
  `outcome`. Ответ API — JSON, `AbortController` + таймаут как у остальных.
- Регистрация аккаунта и принятие ToS Metaculus — ручной шаг владельца до начала задачи.

### 6. Env и dev-only (обновлено 02.12.2026)

- **Режим — только dev** (`pnpm dev`): прод-сервер и Docker в текущем цикле не запускаются,
  образ не собирается. `Dockerfile`/`docker-compose.yml` не трогаем; при будущем деплое
  придётся проверить нативный биндинг `better-sqlite3` и volume `./data:/app/data`.
- `DATA_DIR` — путь к каталогу БД (по умолчанию `data/`), не секрет.
- **Секрет один:** `METACULUS_TOKEN` в `.env`, читается только сервером; `.env` и `/data/`
  уже исключены из git (`.gitignore`).
- **Токен опционален:** если `METACULUS_TOKEN` не задан, снапшот Metaculus пропускается
  с одной строкой в логе; ручной ввод и Polymarket работают. Это позволяет начать
  разработку до регистрации аккаунта.

---

## 🧪 Проверочные кейсы (ручные)

| Шаг | Ожидание |
|---|---|
| `npm run build` + `npm start` | создан `data/invest.db`, сервер поднялся |
| `POST /api/fc/forecasts` (metric=key_rate, target=2026-12-31, value=13) | 201/200, `horizon_days` ≈ 76 |
| `POST` с metric=foo | 400, список допустимых metric |
| `POST /api/fc/observations` (key_rate, 2026-10-16, 14, cbr); повтор тот же | первый — ок; повтор → 409 |
| `GET /api/fc/score` до наступления target_date | прогноз в списке, без оценки |
| подставить observation на target_date, повторить score | `abs_error`, `pct_error` посчитаны верно (проверить вручную) |
| снапшот Polymarket (слаг с liquidity ≥ порога) | в `forecasts` появилась запись `source='polymarket'` с `probability` и заметкой |
| повторный снапшот того же слага в тот же день | второй записи нет (дедуп SELECT→INSERT) |
| слаг с liquidity < порога | записи нет, `console.warn` с контекстом |
| перезапуск сервера | данные на месте (WAL-файл не потерян) |
| `docker build .` + `docker compose up` | контейнер жив, `/api/fc/forecasts` отвечает, volume с данными |

---

## 🛡 Защита архитектуры & SSOT

- **§12 (обязательное в этой же задаче).** AGENTS.md: из §4 убрать «ORM, базы данных,
  миграций» из списка «чего нет», добавить строку стека `better-sqlite3 (SQLite, WAL,
  data/invest.db)`; §2 таблица интеграций — дополнить; §8/tech-debt: TD-1 (гонка кеша)
  помечать «закрывается частично: снапшоты теперь в БД» по факту.
- Удаление прогноза логируется (`console.info`) — скор-карта должна быть честной историей.
- Все SQL-параметры — через `?`-плейсхолдеры (нет конкатенаций строк в SQL).
- Файлы задачи: `server/db.ts`, `server/forecastRoutes.ts` — каждый < 300 строк;
  если `forecastRoutes` разрастается — вынести скоринг в `server/score.ts`.
- `grep -rn "as any\|@ts-ignore" src/ server/` → 0 (§9).

## DoD (из AGENTS.md §9)

- [ ] typecheck + typecheck:node + build + `npm start` + smoke `/api/fc/*`
- [ ] `docker build .` succeeds (нативный биндинг!)
- [ ] ручные кейсы таблицы выше — все зелёные
- [ ] AGENTS.md обновлён (§2/§4), `docs/tech-debt.md` пополнен записью TD-5 (banki-парсер)
- [ ] реплика заканчивается списком пропущенного и рисков (§9)
