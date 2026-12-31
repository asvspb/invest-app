# AGENTS.md — Invest App

> **Единый источник правды (SSOT) для ИИ-агентов.** Если любой ролевой промпт
> (`docs/ai/*.md`), ТЗ или README конфликтует с этим файлом — **главнее этот файл**.
> Все роли читают его целиком до начала работы.
>
> Хеш HEAD не фиксируется: владелец коммитит параллельно — сверяй `git log` сам.
> При расхождении текста с кодом побеждает код — и этот файл правится.
>
> **Цифры ниже — только в авто-блоке.** Он генерируется `pnpm docs:sync` и проверяется
> тестом `docs-freshness` в `pnpm test`; вручную не правится. Полная инвентаризация —
> `docs/project-state.md`.

<!-- docs:auto:start agents -->
<!-- Сгенерировано `pnpm docs:sync` (scripts/docs-sync.ts). Не редактировать вручную. -->
| Факт | Значение |
|---|---|
| Вкладки | **12** — График, Рынок, Рейтинг, Книга прогнозов, Портфель, Советник, Банковский, Ретейл, Валюта, Драгметаллы, Недвижимость, Облигации |
| Корни `*-root` | **13** |
| Модули `src/shared` / `server` | **198** / **102** |
| Vue SFC / композаблы | **112** / **45** |
| Тест-файлы | **212** (shared 129 / server 64 / app 18 / other 1) |
| Таблицы SQLite | **19** |
| API-маршруты | **75** (перечень — `docs/project-state.md`) |
| Скрипты `package.json` | `build`, `db:backup`, `dev`, `dev:client`, `dev:server`, `docs:check`, `docs:sync`, `start`, `test`, `test:watch`, `typecheck`, `typecheck:node` |
<!-- docs:auto:end agents -->

---

## 1. Что за проект

Инвестиционное веб-приложение: расчётные калькуляторы, методика стрессоустойчивого
портфеля, учёт реальных лотов и таблицы рынка. Вкладки:

**Активы и расчёты**
- **Банковский** — вклад: прибыль, доходность, НДФЛ (прогрессия), сценарии.
- **Ретейл** — розничные продукты, налоги, метрики.
- **Валюта** — «банк vs биржа», спреды/комиссии, break-even.
- **Драгметаллы** — Au/Ag/Pt/Pd: ЦБ vs банк, НДС (только серебро), каналы.
- **Недвижимость** — аренда/продажа, ЛДВ, вычеты, ипотечные упрощения (этап 1).
- **Облигации** — YTM нетто/брутто, налоги по годам, реинвест купонов, XIRR.
- **Лестница** — конструктор лестницы вкладов/облигаций, режимы, докупка ступени.

**Портфель и советник**
- **Портфель** — политики (веса + снимок гейтов), реальные лоты, дневной NAV/HWM,
  ребалансировка, журнал, «Модельный конструктор» (sandbox: симуляция без БД).
- **Советник** — методика портфеля: μ/стресс/гейты G1–G8, оптимизатор, налоги ИИС-3.

**Рынок и данные**
- **Рынок** — ставка ЦБ, курсы, металлы + **светофор секторов** (базовый слой и Pro-сигналы).
- **Рейтинг** (скринер) — облигации / акции / фонды и золото / индексы; HtM-режим,
  Радар перекладки, чипы A/B/C/R.
- **График** — свечи 25+ инструментов (индексы, валюты, КБД, акции, секторы ICS),
  индикаторы (базовые + Pro 5-Axis), «Сигналы», рисунки (тренд/канал/фибо),
  **Тестер стратегий**, минутный живой бар.
- **Книга прогнозов** — прогнозы/наблюдения с Brier-скорингом.

Подробно: `README.md`; источники данных — `docs/data-sources.md`.

## 2. Стек (фактический, из `package.json` и исходников)

| Слой | Технологии |
|---|---|
| Фронт | **Vite 8 + TypeScript 7** (strict, `noUncheckedIndexedAccess`) + **Vue 3** (`@vitejs/plugin-vue`): SFC + композаблы `use*.ts`; отдельный `createApp` на блок (`src/app/mount.ts`) |
| Бэк | **Node 22 + Express 4** на TypeScript (`server/server.ts` → CJS `dist/server/server.js`), порт `process.env.PORT \|\| 7777`; доменная нарезка `chart-*`, `quote-*`, `portfolio-*`, `screener-*`, `sandbox-*`, `sector-*` |
| Данные | ЦБ РФ (ставка/курсы/металлы/КБД), MOEX ISS (котировки, индексы, история, ADV, секторы), Yahoo/Stooq (внешние тикеры), Binance CDN (PAXG), Polymarket/Metaculus (опц.), `lightweight-charts` v5 |
| Хранение | SQLite `better-sqlite3` (`data/invest.db`, WAL), схема — `CREATE TABLE IF NOT EXISTS` при старте; sandbox не пишет в БД (localStorage/Vue-store) |
| Тесты | `vitest`: `src/shared/*`, чистые/HTTP-модули `server/*`, `src/app/*` (гигиена серий, sandbox-store); объём — в авто-блоке |
| Пакетный менеджер | **pnpm** (`pnpm-lock.yaml`); команды из `package.json` работают и через `npm run …` |
| Дев-режим | `pnpm dev` = Vite `:5173` (HMR) + `tsx watch server/server.ts`; `/api/*` проксируется на `:7777` |
| Деплой | Docker multi-stage есть, но **не используется** (dev-only с 02.12.2026); прод — `pnpm build` + `pnpm start` |

## 3. Структура репозитория

```
src/
├── shared/          # чистые модули (без DOM): ядро расчётов и контракты
│   ├── tax.ts, asset.ts, deposit.ts, realestate.ts, retail-*.ts
│   ├── fx-channels.ts, metals-channels.ts, bonds*.ts, bond-*.ts (даты/график/NKD/XIRR/лестница)
│   ├── advisor-*.ts, portfolio-*.ts (profile/matrix/stress/optimizer/gates/rebalance/nav/mu/…)
│   ├── chart-*.ts, indicators*.ts, obv-*.ts, channel-trend.ts (математика «Графика»)
│   ├── screener-*.ts, sector-rules.ts, sector-signals.ts, regime-signals.ts
│   ├── sandbox-*.ts, quote-merge.ts, candles-aggregate.ts, format.ts, types.ts
│   └── __tests__/  # юнит-тесты
├── app/
│   ├── mount.ts      # createApp на каждый корень (#bank-root … #screener-root)
│   ├── api-client.ts # fetch с AbortController/таймаутом
│   ├── components/   # SFC всех вкладок + композаблы use*.ts + хелперы chart-*.ts
│   │   └── ui/       # ToastHost и общие UI-компоненты
│   └── __tests__/    # chart-series-hygiene, sandbox-store
├── styles/           # CSS по доменам (tokens/base/layout/…/chart-*)
├── ui/               # tabs.ts, theme.ts, toast.ts
└── main.ts           # bootstrap: стили → монтирование Vue-блоков → табы/тема
server/
├── server.ts              # сборка Express: CBR/MOEX/золото + регистрация роутеров
├── db.ts, snapshots.ts, market-history.ts, backups.ts, http.ts
├── forecastRoutes.ts, score.ts                # Книга прогнозов
├── sectorRoutes.ts, sector-data.ts, sector-candles.ts, sector-payload.ts
├── chartRoutes.ts, chart-feed.ts, chart-store.ts, chart-schema.ts,
│   chart-cbr.ts, chart-cbr-parse.ts, chart-moex.ts, chart-zcyc-deepen.ts,
│   chart-drawings.ts, chart-scheduler.ts, chart-session.ts, tv-candles.ts,
│   external-candles*.ts
├── quoteRoutes.ts, quote-providers.ts, quote-routing.ts, quote-scheduler.ts,
│   quote-slow-lane.ts, quote-iss-parse.ts
├── screener-routes.ts, screener-iss.ts, screener-parse.ts, screener-equities-iss.ts
├── sandbox-routes.ts, sandbox-iss.ts, sandbox-bond-iss.ts
├── portfolio-*.ts (routes/store/schema/validate/valuation/g8/prices/rebalance/events/nav)
├── history-matrix.ts, walkforward-routes.ts
├── profile-routes.ts, write-access.ts, write-session.ts
├── bonds.ts, moex.ts, moex-gold.ts, cbr-parse.ts
└── __tests__/    # тесты серверных модулей
index.html             # табы + корни монтирования + каркас (sidebar/topbar)
vite.config.ts         # proxy /api → :7777, alias @shared
tsconfig.json          # фронт: strict, DOM-libs, noUncheckedIndexedAccess
tsconfig.node.json     # сервер: NodeNext → dist/
docs/                  # SSOT плана, методика, ТЗ, реестры, ролевые промпты,
                       #   project-state.md (авто, генерируется docs:sync)
scripts/               # docs-facts/render/check/sync.ts, backtest*, stress_history*, backup-db.mjs
```

**Таблицы SQLite:** перечень — в `docs/project-state.md` (авто, из `CREATE TABLE`).

## 4. ⚠️ Чего в проекте НЕТ (не галлюцинируй эти инструменты)

- **Миграция UI завершена:** все экраны на Vue 3 (SFC + композаблы). **React/Svelte
  в чужих ТЗ — дефект; Vue 3 — действующий стек.**
- ORM и миграционного фреймворка: только `better-sqlite3`, схема создаётся кодом при старте.
- ESLint, Prettier (форматирование ручное), CI/CD (`.github/` нет), Sonar, coverage,
  e2e (Playwright — только ad-hoc смоки в `.playwright-mcp/`, не в CI).
- Тест-раннера для **Vue-компонентов**; `vitest` покрывает чистые `src/shared/*`, модули
  `server/*` (включая HTTP-роуты) и тесты `src/app/*`.
- i18n-фреймворка и логгера (Pino/Winston) — только `console.*`.
- `.env`, секретов, API-ключей — всё состояние публичное, кроме серверных исключений:
  `DATA_TOKEN` (запись/сессии), `METACULUS_TOKEN` (Forecast Book), `PROFILE_*`
  (приватный профиль владельца — только серверный `.env`, отдаётся через `GET /api/profile`).

## 5. Команды (только реально работающие)

| Действие | Команда | Что проверяет |
|---|---|---|
| Дев | `pnpm dev` | Vite `:5173` (HMR) + tsx-watch `:7777`; `/api` проксируется |
| Сборка | `pnpm build` | `vite build` (фронт → `dist/`) + `tsc` (сервер → `dist/server/`) |
| Запуск (прод) | `pnpm start` | один процесс `:7777`, статика `dist/` + `/api/*` |
| Типы (фронт) | `pnpm typecheck` | TS strict по `src/` (**не проверяет `<script setup>` и шаблоны `.vue`** — см. §12) |
| Типы (сервер) | `pnpm typecheck:node` | TS strict по `server/` |
| Тесты | `pnpm test` (=`vitest run`) | все зелёные; число кейсов печатает сам прогон (~1 мин) |
| Точечно | `pnpm test <путь>` | прогон одного файла |
| Бэкап БД | `pnpm db:backup` | online-копия SQLite + `integrity_check`, ротация `BACKUP_KEEP` |
| Smoke API | `curl -s localhost:7777/api/cbr-key-rate`, `/api/quotes`, `/api/sector/traffic-light` | ручная проверка прокси |
| Docker | `docker build .` | **не требуется** (dev-only); только по явной задаче о деплое |

`npm run <script>` — эквивалент. Тесты покрывают **чистые функции** и серверные модули;
Vue-компоненты проверяются `typecheck` (осторожно: слепое пятно `.vue`), `build` и ручными
кейсами (входные числа → ожидаемые суммы). При правке расчётной логики: сначала тест
(кейс с ожидаемым числом), затем код — тест не подгонять под текущее поведение,
расхождение оформлять находкой (§6.8).

## 6. Конвенции кода (Hard rules)

1. **Размер:** новый/изменённый файл **< 300 строк**, функция **< 80 строк** — иначе реджект.
   Известные превышения-легаси: `useBondCalculator.ts` (308), `BondCalculator.vue` (303) —
   не расти дальше, дробить при касании. `chart-workspace.css` разбит на `chart-workspace.css` +
   `chart-drawings.css` (14.12.2026).
2. **Чистая бизнес-логика.** Расчётчики (`calculateTax`, `calculateAssetRoundTrip`,
   `calculateRetailMetrics`, `portfolio-*`, индикаторы `chart-*`) принимают число/объект,
   возвращают типизированный объект и **не трогают** `document.*`/Vue. Образцы:
   `src/shared/tax.ts`, `src/shared/asset.ts`, `src/shared/quote-merge.ts`.
   DOM — только в Vue через `ref`/`v-model`; прямой `document.*` — в `mount.ts`/`ui/*`.
3. **DOM-ID не контракт.** В `index.html` — табы, секции панелей и корни монтирования
   (`#bank-root` … `#screener-root`). Внутри компонентов id служат только для `label for`
   и не читаются из JS.
4. **Магические числа → именованные константы** вверху модуля. Образцы: `TAX_FREE_MAX`,
   `RATE_13` (`src/shared/tax.ts`), `DEFAULT_PORT`, `CBR_TIMEOUT_MS` (`server/`),
   `RS_SCANNER_DAYS`, `BR_SECID_TTL_MS`.
5. **Типы — контракт.** Межслойные данные описаны интерфейсами в `src/shared/types.ts`,
   `portfolio-types.ts`, `screener-types.ts`, `sandbox-types.ts`, `chart-*.ts`.
   Запрещены `as any` / `@ts-ignore` — реджект на ревью.
6. **UI-текст** — единый объект `UI_TEXT`/`SECTOR_LABELS_RU` и т.п. в модуле, без
   разбросанного хардкода (i18n-фреймворка нет).
7. **Минимальный диф (ponytail-правило).** Спроси: «что можно НЕ писать?» — переиспользуй
   существующие хелперы/типы/константы. Не резать: валидацию, обработку ошибок, таймауты
   внешних вызовов, доступность.
8. **Осознанные упрощения — маркер `shortcut:` (ponytail-debt).** Комментарий
   `// shortcut: <что и почему> → docs/tech-debt.md` + запись в `docs/tech-debt.md`
   (реестр: `grep -rn "shortcut:" src/ server/`). Упрощение без записи — потерянный долг.

## 7. Запреты (редижект на ревью)

- `alert()` в продакшен-путях → inline-сообщение/тост в UI.
- `innerHTML`/`v-html` с непроверенным пользовательским или внешним контентом.
- `fetch(...)` без `AbortController`/таймаута (образцы — `src/app/api-client.ts`, `server/http.ts`).
- Тихие `.catch(() => {})` — всегда контекст или пользовательское сообщение.
- `console.log` пользовательских данных (PII).
- Секреты/env в `public/` и клиентском бандле. `DATA_TOKEN`, `METACULUS_TOKEN`, `PROFILE_*`
  живут только в серверных env/`.env`, вне git, `public/`, логов и localStorage.
  `.env.example` — только имена с пустыми значениями. `GET /api/profile` — по границе
  доступа (`Bearer`/сессия либо loopback), `Cache-Control: no-store`.
- Ручные `series.setData()`/пересборка ряда на живом тике «Графика» (сброс масштаба) —
  живой бар вливается точечно (`applyLiveBarInPlace`, TD-50).
- Запись прокси-котировок (BR/PAXG) в `chart_candles_daily` — чужая шкала (TD-49).

## 8. Известные дефекты / техдолг

Реестр — `docs/tech-debt.md` (правило §6.8: `shortcut:` ↔ запись). Ниже — только
то, что важно агенту до чтения реестра.

1. ⬜ **TD-1:** гонка `?refresh=true` на серверных кешах ЦБ (low-risk для справочных данных).
2. ⬜ **TD-31:** нет rate-limit на `POST /api/auth/session`.
3. ⬜ **TD-32:** `onUnmounted` вне `setup()` в трёх модульных композаблах — cleanup не регистрируется.
4. ⬜ **TD-33:** `apiFetchRaw` не перехватывает сетевые ошибки → необработанный rejection.
5. ⬜ **TD-48/49/50/51:** «График» — HTML-источник КБД, прокси живого бара, точечный live-ряд,
   зашитые дефолты OBV-iCalc (осознанные упрощения с условиями закрытия).
6. ⬜ **TD-36…TD-47:** налоговые/портфельные упрощения (см. реестр).
7. ⬜ **TD-53:** `pnpm build` эмитит `dist/scripts/*` и `dist/server/__tests__/*` в раздаваемый
   `dist/` — разделить build/typecheck-конфиги при возврате к Docker.

Закрыто исторически (не воскрешать): `fetch` без таймаута, кеш `/api/cbr-rates`,
`innerHTML` в модалке, `alert()` в валидации, монолит `script.js`, inline `onclick`,
тест-каркас TD-4. Миграция на Vite+TS и Vue 3 завершена (TD-11 закрыт).

## 9. Definition of Done (обязательно для исполнителя)

- [ ] `pnpm typecheck` **и** `pnpm typecheck:node` — exit 0 (главный статический шлюз)
- [ ] `pnpm test` — все зелёные; при правке `src/shared/*`/`server/*` — добавлен кейс
- [ ] `pnpm build` succeeds → `dist/` + `dist/server/server.js`
- [ ] dev-smoke: `pnpm dev` поднимает `:5173` и `:7777`; `GET /` = 200, нужные `/api/*` отвечают
- [ ] `docker build .` — **не требуется** (dev-only); только по явной задаче о деплое
- [ ] изменённые экраны пересчитывают; панели/модалки, выключенные по умолчанию, открываются
      (`.vue` не проверяется `typecheck` — см. §12, смокать руками)
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → 0
- [ ] секреты только из серверного `.env`; `PROFILE_*` — только `GET /api/profile`
- [ ] расчётная логика — ручные кейсы «входные числа → ожидаемые суммы»
- [ ] диф минимален (§6.7); все `shortcut:`-маркеры имеют записи в `docs/tech-debt.md`
- [ ] документация синхронна: `pnpm docs:check` зелёный (после правок вкладок, тестов,
      таблиц/эндпоинтов — `pnpm docs:sync`, см. §13)
- [ ] отчёт исполнителя заканчивается списком пропущенного и оставшихся рисков

## 10. Роли (см. `docs/ai/`)

| Роль | Файл | Зона |
|---|---|---|
| Architect & TechLead | `docs/ai/architect.md` | анализ, blast radius, ТЗ, параноид-ревью. **Кода не пишет.** |
| Coder (исполнитель) | `docs/ai/coder.md` | код строго по ТЗ архитектора. **Архитектуру не ломает.** |
| Память роли | `docs/ai/ARCHLEAD-MEMORY.md` | текущая фаза, блокеры, решения |
| Эталон ТЗ | `docs/ai/example-spec.md` | формат вывода (пути в примере — исторические) |

**Профили агентов среды** — `.zcode/agents/` (в git; остальное содержимое `.zcode/` игнорируется; запускаются по имени, не «роль из чужого проекта»). Список:
`invest-architect`, `invest-coder`, `invest-reviewer` (независимое параноид-ревью коммитов кодера против ТЗ),
`invest-memory-keeper` (`ARCHLEAD-MEMORY.md`, `tech-debt.md`, журналы; без кода и приватных сумм).
Профили — обёртки: полный промпт роли в `docs/ai/*.md`, при расхождении главнее этот файл.

**Локальный vs удалённый архлидер.** Основной Architect & TechLead — **удалённый** (другая машина,
прямого доступа к репозиторию и dev-стенду нет): артефакты (ТЗ, вердикты ревью) попадают в репозиторий
коммитом/пушем через владельца, запросы и вердикты передаются полным текстом в чате владельцу.
Локальный профиль `invest-architect` — обёртка для разового запуска по явному указанию владельца,
**не** постоянная замена удалённому архлидеру; локальный прогон помечать в отчёте как «локальный прогон,
не архлидер». Кодер, ревьюер и memory-keeper — локальные.

## 11. Migration notes (Vite + TypeScript)

- **Фронт:** `index.html` — табы, панели и корни; всё внутри — Vue 3 SFC, монтируется
  отдельными `createApp` из `src/app/mount.ts`. `src/app/vue-shim.d.ts` **обязателен**
  (`vue-tsc` несовместим с TS 7; `.vue` типизируется шимом).
- **Бэк:** `server/server.ts` → CJS `dist/server/server.js`; роутеры регистрируются
  функциями `register*Routes(app)`.
- **Dev = 2 процесса** (Vite + tsx), **prod = 1 процесс** (`pnpm start`).
- `type="module"` → CORS на `file://`: фронт только через dev-server или собранный `dist/`.

## 12. Карта подсистем и инварианты (перед правкой — прочти свой раздел)

**«График» (`chart-*`).**
- Данные: `server/chart-feed.ts` (ЦБ/MOEX), `external-candles*` (8 источников:
  Stooq, Yahoo, Finnhub, FRED, TwelveData, MOEX FORTS, FMP, Tiingo),
  `chart-cbr.ts` (КБД, HTML), `tv-candles.ts` (TV-источник), история в `chart_candles_daily`.
- Рисунки: `chart_drawings` (запись — `requireWriteAccess`) + `src/shared/chart-drawings-projection.ts` — проекция
  **по времени**, не по индексу (иначе смещение при смене TF/тикера).
- Живой бар: `quote-*` (fast 1 мин / slow 10 мин), слияние `quote-merge.ts` точечно.
- Индикаторы: `indicators.ts` (базовые), `indicators-pro.ts` + `obv-icalc.ts` +
  `chart-trend-indicators.ts` (Pro 5-Axis), сигналы `chart-signal-guide.ts`.
- Тестер: `chart-backtest*.ts`; метрики — IS/OOS, Sharpe/Sortino, MAR (полировка — Этап B).
- **Слепое пятно TS 7:** `<script setup>`/шаблоны `.vue` не проверяются `typecheck`.
  Нетривиальную сборку данных выносить в `.ts`; не использовать позиционные кортежи;
  после правки `.vue` смокать выключенные тумблеры и модалки.

**Котировки (`quote-*`).** `quote-routing.ts` — выбор источника; прокси BR/PAXG не
пишутся в историю; снимок ISS с датой выходного отбрасывается (`toTradingDay`);
батчи изолированы (`safeBatch`).

**Скринер (`screener-*`).** `screener-routes.ts` → ISS (`screener-iss.ts`,
`screener-equities-iss.ts`) → чистые расчёты `src/shared/screener-*.ts`; HtM-гейты
`screener-htm.ts`, реестры `screener-registry.ts`/`screener-equity-registry.ts`.

**Светофор (`sector-*`).** Базовый слой `sector-rules.ts`; Pro-слой `sector-signals.ts`
поверх (дополняет, не заменяет); OHLC-кеш `server/sector-candles.ts` (плоские бары
TR-индексов `O=H=L=C`); провизорность при `N/180`.

**Портфель (`portfolio-*`).** Политики + лоты + транзакции + NAV; запись — `requireWriteAccess`;
оценка — `portfolio-prices.ts` (fallback на цену покупки + `stale`); G8 —
`portfolio-g8.ts`; sandbox — без БД, отдельный store.

**Советник (`advisor-*`).** μ — `portfolio-mu.ts`; гейты — `portfolio-gates*.ts`
(эталон политики — v2.8, id 14); оптимизатор — `portfolio-optimizer.ts`. Налоги —
`advisor-tax.ts` (ИИС-3, прогрессия).

**Книга прогнозов (`forecastRoutes.ts`, `score.ts`).** Запись — `requireWriteAccess`
(`DATA_TOKEN` или loopback); Brier — серверный скоринг.

## 13. Документация: авто-синхронизация (не править цифры руками)

Источник истины — код. Все счётчики в авто-блоках детерминированы (только файловая
система и `package.json`): ни времени, ни запуска тестов — поэтому гейт быстрый и без ложных
срабатываний при параллельных коммитах.

| Что | Где | Кто обновляет |
|---|---|---|
| Авто-блок фактов | `AGENTS.md` §вверху, `README.md` (маркеры `docs:auto`) | `pnpm docs:sync` |
| Полная инвентаризация | `docs/project-state.md` (вкладки, таблицы, маршруты, deps, скрипты) | `pnpm docs:sync` |
| Гейт | `server/__tests__/docs-freshness.test.ts` | падает в `pnpm test` |

**Команды:** `pnpm docs:check` — сверка (exit 1 при дрейфе); `pnpm docs:sync` — обновить
авто-блоки и `project-state.md` (< 1 с).

**Когда запускать `docs:sync`:** добавлена/удалена вкладка, корень монтирования, тест-файл,
таблица SQLite, API-маршрут, npm-скрипт/зависимость. Авто-блоки и `project-state.md` вручную
не правятся — тест откатит расхождение.

**Что гейт ловит:** устаревшие авто-блоки и `project-state.md`; ссылки на удалённые артефакты
старого vanilla-JS-стека в живых документах. **Что не ловит:** число тест-кейсов (в документах
не хранится — его печатает `pnpm test`), правки прозы вне маркеров, изменения внутри файла
без смены числа тест-файлов.
