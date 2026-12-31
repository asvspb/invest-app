# Микро-ТЗ для кодера — RMLI R4.1 (Production Data Alignment, Time-Decayed Coverage & Bounded Live Anchor)

- **Статус:** УТВЕРЖДЕНО К РЕАЛИЗАЦИИ (по итогам живого seed 287 винтажей на `data/invest.db`)
- **Базовый коммит:** `2e9a600` (`6ba0c45` + `2557923` + `2e9a600`, `200` файлов / `1939` тестов, `19` таблиц, `68` маршрутов)
- **Зависимости npm:** **`0` новых**
- **Миграции SQLite:** **`0`**
- **UI (`.vue` / `.css`):** **`0` правок**
- **Структура сдачи:** **1 атомарный коммит** — `fix(rmli): R4.1 market_history asset-class mapping, time-decayed feature coverage, holiday freshness and bounded live anchor`

---

## 0. Обязательный шаг 0 кодера

1. Сверить `git status` и размеры изменяемых файлов: `wc -l server/rmli-series.ts server/rmli-dataset.ts src/shared/rmli-ridge.ts src/shared/rmli-calibration.ts src/shared/rmli-types.ts docs/data-sources.md`.
2. **Git-гигиена:** добавлять в коммит только свои файлы поимённо (`git add <files>`, без `git add -A` / `git add .`).

### Anti-scope (строго `+0` строк)

- `server/server.ts` (`280/300`), `server/market-history.ts` (`205/300`), `server/rmli-schema.ts`, `server/rmli-routes.ts`, `server/rmli-forecast.ts`, `server/rmli-snapshot.ts`, `server/rmli-iss-sync.ts`.
- `src/shared/rmli-stats.ts`, `src/shared/rmli-transforms.ts`, `src/shared/rmli-targets.ts`, `src/shared/rmli-macro-state.ts`, `src/shared/rmli-model-types.ts`, `src/shared/rmli-bl-bridge.ts`, `src/shared/rmli-incremental.ts`.
- `src/shared/__tests__/rmli-models.test.ts` (`278/300` — не раздувать, новые тесты вынести в отдельный файл `server/__tests__/rmli-r41-fixes.test.ts`).
- Все `src/app/**/*.vue` и `src/styles/**/*.css`.

---

## 1. 🏗 Архитектурный разбор & Blast Radius

После загрузки 287 винтажных записей на живой `data/invest.db` Уровень 1 (`RMLI_t = −44.1`, 7/10 факторов, 5/6 блоков) заработал, но Уровень 2 (Ridge-модели 6 рынков) остался в `abstain` по трём причинам:

1. **(A) Несоответствие ключей `market_history_daily` + разрыв 5-летнего `RUSFARIND`:** `server/market-history.ts:34-46` хранит ряды под id классов активов (`money_market`, `ofz_pd_ladder`, `corporate_bonds`, `index_equities`, `gold`) с квалифицированным `source` (`moex_iss:RUSFARIND`, `moex_iss:RUGBITR3Y`, `moex_iss:RUCBTRAA3YNS`, `moex_iss:MCFTR`, `cbr:gold`), а `readMarketHistoryMap` в `server/rmli-series.ts` искал только `WHERE series_id = ?` по тикерам. Дополнительно `HISTORY_YEARS = 5` оставляет окно `2018-01-09..firstRusfarDate` пустым в `buildCashIndexTr`.
2. **(C) Невзвешенное 60%-покрытие по всей expanding-оси (`rmli-ridge.ts:68`):** на оси с 1997/2010 г. (`~4000+` дней) свежие факторы (`ofz_10y`/`rate_expect_1y` с 2020-12, `fx_exporter_sales` с 2023-01) несут `75–88 %` экспоненциального веса Time-Decayed Ridge ($H_{\text{half}} = 504$), но отсекаются простым `finite / usable.length < 0.60`.
3. **(B) Срок годности дневных рядов (`10` дн.) и хвостовой лаг последнего бара (`rmli-calibration.ts:206`):** `maxValidAgeDays = 10` не переживает 10–12-дневные новогодние каникулы РФ; плюс при опережающем обновлении `MCFTR`/`IMOEX` на 1–2 дня раньше остальных тикеров `lastIndex` может временно иметь `< 4` конечных фич.

| Путь файла | Было (`2e9a600`) | Бюджет | Назначение |
|---|---:|---:|---|
| `server/rmli-series.ts` | `101` | `≤ 145` | Алиас-резолвер `MARKET_HISTORY_ALIASES` с проверкой `source` в `readMarketHistoryMap` + бесшовный `spliceCashIndexTr` |
| `server/rmli-dataset.ts` | `281` | `≤ 285` | Перевести `buildCashIndexTr` на вызов `spliceCashIndexTr` (без роста файла за лимит watch-list) |
| `src/shared/rmli-ridge.ts` | `220` | `≤ 255` | Экспоненциально взвешенное покрытие `weightedCoverage >= 0.60` теми же весами `2^(-age/halfLife)` + жадный сброс самой редкой колонки при `validRows < 180` |
| `src/shared/rmli-types.ts` | `147` | `≤ 150` | Поднять `maxValidAgeDays` с `10` до `15` для 6 дневных спецификаций `RMLI_CORE10_SPECS` |
| `src/shared/rmli-calibration.ts` | `248` | `≤ 270` | Ограниченный откат live-якоря `resolveLiveAnchorIndex` (`RMLI_LIVE_ANCHOR_LOOKBACK = 5` торг. дней) в `buildMarketForecast` |
| `server/__tests__/rmli-r41-fixes.test.ts` (**NEW**) | — | `≤ 190` | Регрессионные golden-тесты `RM-T31..RM-T34` |
| `docs/data-sources.md` | `101` | `≤ 110` | Зафиксировать семантику `fx_exporter_sales` (нетто-продажи 29 крупнейших экспортёров в млрд USD, ЦБ РФ с `2023-01`) |
| `AGENTS.md`, `README.md`, `docs/project-state.md` | авто | авто | `pnpm docs:sync` |

---

## 2. 📋 Детальное ТЗ

### 2.1. `server/rmli-series.ts` (`101 → ≤ 145`) + `server/rmli-dataset.ts` (`281 → ≤ 285`)

1. В `server/rmli-series.ts` завести явную карту `MARKET_HISTORY_ALIASES` (строго согласована с `server/market-history.ts:34-46`):
   - `"RUSFARIND"` → `{ classId: "money_market", source: "moex_iss:RUSFARIND" }`
   - `"RUGBITR3Y"` → `{ classId: "ofz_pd_ladder", source: "moex_iss:RUGBITR3Y" }`
   - `"RUCBTRAA3YNS"` → `{ classId: "corporate_bonds", source: "moex_iss:RUCBTRAA3YNS" }`
   - `"MCFTR"` → `{ classId: "index_equities", source: "moex_iss:MCFTR" }`
   - `"cbr:gold"` → `{ classId: "gold", source: "cbr:gold" }`
2. Обновить `readMarketHistoryMap(db, seriesId)` с трёхшаговым каскадом (без смешивания прокси):
   - Шаг 1: `SELECT trade_date, close FROM market_history_daily WHERE series_id = ? ORDER BY trade_date` — если строки есть, вернуть их (100 % обратная совместимость со всеми существующими тестами).
   - Шаг 2: если пусто и есть `alias = MARKET_HISTORY_ALIASES[seriesId]`: выполнить `SELECT trade_date, close FROM market_history_daily WHERE series_id = ? AND source = ? ORDER BY trade_date` (`alias.classId`, `alias.source`). Строгое `AND source = ?` исключает чтение старого pre-Batch-3 прокси!
   - Шаг 3: если всё ещё пусто: выполнить `SELECT trade_date, close FROM market_history_daily WHERE source = ? ORDER BY trade_date` (`alias.source`).
3. Добавить в `server/rmli-series.ts` чистую функцию `spliceCashIndexTr(axis, rusfar, ruoniaIdx, fallbackCutoff = "2018-01-09")`:
   - Найти первый индекс `firstIdx`, где `rusfar[firstIdx]` конечен и `> 0`.
   - Если `firstIdx === -1` (`RUSFARIND` отсутствует): сохранить текущее поведение (`d < fallbackCutoff ? ruoniaIdx[t] ?? null : null`).
   - Иначе: если `ruoniaIdx[firstIdx]` конечен и `> 0`, вычислить `scale = rusfar[firstIdx] / ruoniaIdx[firstIdx]`; для `t >= firstIdx` вернуть `rusfar[t] ?? null`, для `t < firstIdx` вернуть `ruoniaIdx[t] !== null ? ruoniaIdx[t] * scale : null` (бесшовная склейка с нулевым скачком в `firstIdx`, закрывает дыру 2018–2021 при 5-летнем `market_history_daily`!). Если `ruoniaIdx[firstIdx]` отсутствует — для `t < firstIdx` вернуть `d < fallbackCutoff ? ruoniaIdx[t] ?? null : null`.
4. В `server/rmli-dataset.ts` заменить тело `buildCashIndexTr` на вызов `spliceCashIndexTr(axis, rusfar, ruoniaIdx, RUSFARIND_START)` (`-2..0` строк).

### 2.2. `src/shared/rmli-ridge.ts` (`220 → ≤ 255`)

1. Вынести чистый хелпер `selectActiveColumnsAndRows(params, usable, halfLife)` (функции `< 80` строк!):
   - Для каждого `s ∈ usable` заранее вычислить ненормированный вес $w_s = 2^{-\max(0, \text{anchorIndex} - h - s) / \text{halfLife}}$ и сумму $W_{\text{total}} = \sum_{s \in \text{usable}} w_s$.
   - Для каждой колонки `col`:
     - Проверить `requiredFiniteAtIndex` (если задан): если `colValueAt(col, requiredFiniteAtIndex) === null`, колонку пропустить.
     - Посчитать взвешенное покрытие `wCov = sum(w_s where colValueAt(col, s) !== null) / W_total`.
     - Включить колонку, если `wCov >= RMLI_MIN_FEATURE_COVERAGE` (`0.60`).
   - Отсортировать отобранные колонки по **убыванию `wCov`** (при равенстве — сохранить исходный порядок).
   - **Жадный гард пересечения:**
     - Собрать `validRows = usable.filter(s => activeCols.every(col => colValueAt(col, s) !== null))`.
     - Пока `validRows.length < RMLI_MIN_TRAIN_ROWS && activeCols.length > RMLI_MIN_ACTIVE_FEATURES`: убрать последнюю колонку (с минимальным `wCov`) и пересчитать `validRows`.
   - Если `activeCols.length < RMLI_MIN_ACTIVE_FEATURES || validRows.length < RMLI_MIN_TRAIN_ROWS`, вернуть `null`.
2. В `fitTimeDecayedRidge` использовать `selectActiveColumnsAndRows` — вся остальная математика Ridge, нормализация весов, `choleskySolve` и `intercept` остаются без изменений.

### 2.3. `src/shared/rmli-types.ts` (`147 → ≤ 150`) + `src/shared/rmli-calibration.ts` (`248 → ≤ 270`)

1. В `src/shared/rmli-types.ts` (`RMLI_CORE10_SPECS`): для 6 дневных спецификаций (`frequency === "daily"`: `ofz_10y`, `ofz_slope_10y2y`, `rate_expect_1y`, `ruonia_spread`, `cny_rub_mom`, `corp_gspread`) изменить `maxValidAgeDays: 10` → **`15`** (переживает новогодние каникулы РФ; месячные `45`/`50` не трогать).
2. В `src/shared/rmli-calibration.ts`:
   - Добавить именованную константу `const RMLI_LIVE_ANCHOR_LOOKBACK = 5;` (торговых дней, жёсткий предел свежести).
   - Добавить чистую функцию `resolveLiveAnchorIndex(featureCols, lastIndex)`:
     - Если `lastIndex < 0`, вернуть `-1`.
     - Идти `idx` от `lastIndex` вниз до `Math.max(0, lastIndex - RMLI_LIVE_ANCHOR_LOOKBACK)`.
     - Подсчитать число колонок `featureCols`, конечных в `idx`. Если `>= RMLI_MIN_ACTIVE_FEATURES`, вернуть `idx`.
     - Если за `5` торговых дней такой точки нет — вернуть `lastIndex` (модель честно вернёт `abstain / insufficient_factors`, не используя протухшие данные!).
   - В `buildMarketForecast`:
     - Вычислить `const liveIndex = resolveLiveAnchorIndex(params.featureCols, lastIndex);`.
     - Использовать `liveIndex` в построении `trainIndices` (`s <= liveIndex - params.horizonDays`), `anchorIndex: liveIndex + 1`, `requiredFiniteAtIndex: liveIndex` (в `selectRidgeAlphaPurged` и `fitTimeDecayedRidge`) и `predictRidgeWithDrivers(model, params.featureCols, liveIndex)`.
     - Инвариант: когда `lastIndex` уже имеет `>= 4` конечных фич, `liveIndex === lastIndex` (поведение 100 % идентично прежнему).

### 2.4. `docs/data-sources.md` (`101 → ≤ 110`)

- В §2 (таблица ручных/винтажных источников) зафиксировать строку по `fx_exporter_sales`: **«ЦБ РФ — Обзор рисков финансовых рынков (нетто-продажи валюты 29 крупнейшими экспортёрами, млрд USD, ежемесячно с `2023-01`)»** → `macro_vintage_obs` (`series_id = fx_exporter_sales`, винтажный импорт через `POST /api/rmli/vintage`).
- Выполнить `pnpm docs:sync` и проверить `pnpm docs:check`.

---

## 3. 🛡 Граничные случаи & Защита архитектуры

- **Защита от смешивания прокси в `market_history_daily`:** `readMarketHistoryMap` при fallback на asset-class `series_id` **обязательно** фильтрует по квалифицированному `source` (`moex_iss:RUGBITR3Y` и т.д.), чтобы старые строки `ofz_pd_ladder` / `corporate_bonds` не попали в таргет.
- **0 утечки будущего в `spliceCashIndexTr`:** `scale` используется исключительно для исторической части `t < firstIdx` и масштабирует только базовую константу индекса — лог-приращения `ln(cashTr[t+h]/cashTr[t])` при `t + h <= firstIdx` инвариантны к `scale` и совпадают с чистой RUONIA, а при переходе через `firstIdx` не возникает ложного скачка уровня.
- **0 протухших живых прогнозов:** `RMLI_LIVE_ANCHOR_LOOKBACK = 5` жёстко запрещает откат дальше 1 торговой недели; если данных нет дольше 5 торговых дней, модель честно выдаёт `abstain / insufficient_factors`.
- **0 look-ahead во взвешенном покрытии:** `w_s` вычисляется строго на `usable ⊆ trainIndices` (где уже применён purge `s <= testStart - h`) и относительно `anchorIndex` текущего фолда.

---

## 4. 🧪 Проверочные golden-кейсы (`server/__tests__/rmli-r41-fixes.test.ts`, обязательны в `vitest`)

| ID | Что проверяет | Входные данные | Ожидаемый результат |
|---|---|---|---|
| **RM-T31** | Маппинг `market_history_daily` (asset-class + `source` guard) и бесшовный `spliceCashIndexTr` | В `market_history_daily` записаны только production-строки `money_market`/`moex_iss:RUSFARIND`, `ofz_pd_ladder`/`moex_iss:RUGBITR3Y`, `corporate_bonds`/`moex_iss:RUCBTRAA3YNS`, `gold`/`cbr:gold` + чужой прокси `ofz_pd_ladder`/`moex_iss:RGBITR_OLD`; плюс `ruonia_daily` до `firstRusfarDate` | Все 4 ряда читаются через `readMarketHistoryMap`, чужой прокси игнорируется; `buildTargetInputs` даёт непустые `cashTr`, `ofzTr`, `goldRub`, `corpTr`, `ofz3yTr`; на стыке `firstRusfarDate - 1 → firstRusfarDate` нет скачка (`|ln(cash[i]/cash[i-1])| < 0.01`) |
| **RM-T32** | Взвешенное покрытие 60 % на длинной оси + жадный гард пересечения | Ось 2000 дней; 4 фактора конечны только на последних 700 днях (`35 %` невзвеш., `> 60 %` взвеш. при `H=504`), 1 шум-фактор конечен только на последних 100 днях (`~13 %` взвеш.), 1 фактор конечен на 62 % взвеш., но с дырой, роняющей пересечение `< 180` | 4 фактора (700 дн.) проходят в `activeColIds`, 100-дневный отклонён, «дырявый» сброшен жадным гардом, `fitTimeDecayedRidge !== null` и восстанавливает сигнал |
| **RM-T33** | Ограниченный откат live-якоря `RMLI_LIVE_ANCHOR_LOOKBACK = 5` | (а) На `lastIndex` конечны 2 колонки, на `lastIndex - 2` — 6 колонок; (б) последние 8 баров имеют `< 4` конечных колонок | (а) `buildMarketForecast` выдаёт конечный `pointExcessLog` (якорь `lastIndex - 2`); (б) `status === "abstain"`, `abstainReasons` содержит `"insufficient_factors"` |
| **RM-T34** | Новогодний лаг `maxValidAgeDays = 15` | Ряд `CNYRUB.CETS` с разрывом `14` кал. дней и с разрывом `20` кал. дней | При `14` дн. значение в `buildRawFactorMap` конечно; при `20` дн. — строго `null` |

---

## 5. ✅ Definition of Done (обязательно для кодера, `AGENTS.md` §9)

- [ ] `pnpm typecheck` **и** `pnpm typecheck:node` — exit 0
- [ ] `pnpm test` — все тесты зелёные (`1939` + `RM-T31..RM-T34`)
- [ ] `pnpm build` succeeds → `dist/` + `dist/server/server.js`
- [ ] dev-smoke на живой `data/invest.db`: `GET /api/rmli/dataset-status` и `GET /api/rmli/forecast` = 200 (`no-store`); у рынков `imoex_tr`, `ofz_tr`, `xau_rub`, `corp_credit`, `money_market`, `cny_rub` появились ненулевые `oosPost2022.oosCount` и `activeFeatureCount >= 4` (рынки с непройденным OOS-гейтом по-прежнему честно в `abstain` по `oos_gate_failed`/`prob_band`/`below_cost_hurdle`, но больше НЕ по пустым таргетам/факторам)
- [ ] `docker build .` — **не требуется** (dev-only)
- [ ] вкладки «Рынок → RMLI» и «Советник» открываются без ошибок консоли
- [ ] anti-scope (`server/server.ts`, `server/market-history.ts`, `server/rmli-forecast.ts`, `server/rmli-snapshot.ts`, `src/shared/__tests__/rmli-models.test.ts`, все `.vue`/`.css`) — `git diff = 0`
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → 0
- [ ] диф минимален (`AGENTS.md` §6.7), все файлы `< 300` строк, все функции `< 80` строк
- [ ] обновлена `docs/data-sources.md` (`fx_exporter_sales`), выполнен `pnpm docs:sync`, `pnpm docs:check` зелёный
- [ ] отчёт исполнителя заканчивается списком пропущенного и оставшихся рисков (включая живую сводку `oosCount / activeFeatureCount / status` по 6+1 рынкам после фикса)