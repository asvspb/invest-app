# ТЗ: Этап G4 GLI — мост XAU/USD → XAU/RUB, резолюция Polymarket (Brier), бейдж в «Графике» и гигиена G3

- **Базовый коммит:** `93f25c8` (`origin/master`; 210 файлов / 2022 теста, 73 маршрута, 112 SFC, 19 таблиц SQLite, max `TD-77`)
- **Роль-автор:** Architect & TechLead
- **Структура поставки:** **2 коммита** — `G4A` (ядро + сервер + тесты) и `G4B` (UI + P2-хвосты G3 + `docs:sync`)
- **Зависимости / БД / TD:** `0` новых npm-зависимостей, `0` миграций SQLite (таблицы = 19), `+2` маршрута (`73 → 75`), `+3` SFC (`112 → 115`), `0` новых `TD-*`
- **Зафиксированное решение `GL-T21`:** `"−1.1%"` утверждено (`formatExcessPct` в `src/shared/rmli-view-model.ts` — SSOT, не трогать)

---

## Шаг 0 (обязательно для исполнителя до правок)

1. Убедиться, что рабочее дерево чистое и `HEAD` — коммит с этим ТЗ поверх `93f25c8`.
2. Перечитать `AGENTS.md` и затронутые файлы из таблицы §1 — подтвердить фактические размеры строк.
3. Не использовать `git add -A` / `git add .` — индексировать только поименованные файлы коммита (`G4A`, затем `G4B`).
4. Помнить о слепой зоне TS 7 для `.vue` (`vue-shim.d.ts`): проверять все импорты, имена пропов, события и типы внутри SFC вручную + обязательный `pnpm build`.

---

## 1. Архитектурный разбор и Blast Radius

### 1.1. Цели этапа G4

1. **Мост `XAU/USD → XAU/RUB` + барьеры каналов драгметаллов** — перевести прогноз GLI (горизонты `1 / 5 / 20 / 63 д`) в рублёвую доходность и ₽/г как строго производную величину (`XAU/USD × FX`, **без** обучения отдельной рублёвой модели, чтобы сохранить режим `post_2022`), оценить покрытие издержек каналов (`exchange / fund / oms / bars`) через SSOT `compareMetalsChannels` и показать прикладную сводку как в панели GLI, так и тонкой контекстной строкой в калькуляторе «Драгметаллы».
2. **Неблокирующее чтение FX из RMLI** — холодный `buildRmliForecastPayload` занимает ~19.6 с; по умолчанию мост читает RMLI из RAM-кэша за `0 мс` (`peekRmliForecastCache`), при холодном кэше откатывается в нейтральный FX (`0%`) с явной пометкой и кнопкой «Подтянуть FX из RMLI» (`?includeRmli=1`).
3. **Резолюция `metric='event'` (Polymarket) → честный `avgBrier`** — дать возможность фиксировать бинарный исход `0 | 1` (вручную или из Gamma API) в существующей таблице `observations` без миграции и без коллизий при совпадении `target_date` у нескольких контрактов, чтобы `scoreForecast` считал `brier`, не ломая `evaluatedCount = 0 / mae = null` (`GL-T25`).
4. **Нулевое касание «Графика» (`+0` в `ChartView.vue`, `useChartRender.ts`, `useChartData.ts`)** — показать компактный контекстный бейдж GLI внутри `ChartSignalPanel.vue` только при активном тикере `xauusd` (0 HTTP на других тикерах и при закрытой панели) с переходом в «Драгметаллы → GLI» через `activateTab("gli")`.
5. **Закрытие 4 P2-хвостов G3** — полный SSOT строк UI под тон-аудитом, показ горизонта в строке контура и замена ручной формулы бара на `bipolarPosition`, отдельный `aria-label` для таб-листа горизонтов, очистка мёртвого кода в `server/__tests__/gli-snapshot.test.ts`.

### 1.2. Карта файлов и бюджет строк (Hard rule `< 300` строк / файл, `< 80` / функция)

| Файл | Коммит | Было (`93f25c8`) | Цель | Суть изменений |
|---|---:|---:|---:|---|
| `src/shared/gli-rub-bridge.ts` | G4A | новый | ≤ 210 | Чистый расчёт XAU/USD → XAU/RUB, квадратура интервала, hurdle каналов |
| `src/shared/__tests__/gli-rub-bridge.test.ts` | G4A | новый | ≤ 180 | Golden-тесты `GL-T27` (паритет, FX-режимы, квадратура, long-only hurdles) |
| `server/rmli-forecast.ts` | G4A | 146 | ≤ 158 | Read-only `peekRmliForecastCache(db)` (не триггерит пересчёт) |
| `server/gli-rub-bridge.ts` | G4A | новый | ≤ 125 | Сборка `GliRubBridgePayload` из SQLite (USD/RUB + волатильность 60д + ЦБ Au + GLI + RMLI) |
| `server/score.ts` | G4A | 66 | ≤ 82 | Ветка `forecast.metric === "event"` → `actual ∈ {0,1}` → `brier`, цены `null` |
| `server/polymarket-resolve.ts` | G4A | новый | ≤ 115 | Парсер Gamma-исхода, `upsertEventResolution`, `lookupEventResolution`, `resolveClosedPolymarketEvents` |
| `server/gli-snapshot.ts` | G4A | 162 | ≤ 172 | Подставлять `lookupEventResolution` для `metric='event'` при скоринге аудита |
| `server/forecastRoutes.ts` | G4A | 231 | ≤ 240 | То же `lookupEventResolution` для `metric='event'` в `GET /api/fc/forecasts` |
| `server/gli-routes.ts` | G4A | 105 | ≤ 148 | `+2` маршрута: `GET /api/gli/rub-bridge`, `POST /api/gli/resolve-events` |
| `server/__tests__/gli-snapshot.test.ts` | G4A | 230 | ≤ 215 | P2-4: убрать мёртвые импорты (`express`, `Server`, `AddressInfo`, `registerGliRoutes`), `TOKEN`/`AUTH`, `;`, устаревший комментарий `GL-T26` |
| `server/__tests__/gli-stage4.test.ts` | G4A | новый | ≤ 240 | Интеграционные тесты `GL-T28` + `GL-T29` (серверная часть) |
| `src/shared/gli-view-model.ts` | G4B | 209 | ≤ 265 | P2-1/P2-3: SSOT-словари `GLI_STATUS_LABELS_RU`, `GLI_VOL_REGIME_LABELS_RU`, заголовки, `horizonGroupLabel`, тексты RUB-моста и бейджа; всё в `GLI_G3_UI_STRINGS_FOR_AUDIT` |
| `src/app/components/GliContoursCard.vue` | G4B | 94 | ≤ 96 | P2-1/P2-2: рендер `row.title` (с горизонтом `· 5д`), `bipolarPosition`, строки из SSOT |
| `src/app/components/GliHorizonCard.vue` | G4B | 92 | ≤ 92 | P2-1: `GLI_STATUS_LABELS_RU`, `GLI_VOL_REGIME_LABELS_RU`, заголовки из SSOT |
| `src/app/components/GliPanel.vue` | G4B | 60 | ≤ 72 | P2-1/P2-3: `horizonGroupLabel`, строки из SSOT, монтирование `<GliRubBridgeCard>` |
| `src/app/components/useGliRubBridge.ts` | G4B | новый | ≤ 85 | Composable загрузки `/api/gli/rub-bridge` (+ `refreshWithRmli`, 5-мин кэш, дедуп, таймауты) |
| `src/app/components/GliRubBridgeCard.vue` | G4B | новый | ≤ 105 | Карточка моста XAU/RUB + таблица барьеров каналов + кнопка «Подтянуть FX из RMLI» |
| `src/app/components/MetalsGliHurdleBar.vue` | G4B | новый | ≤ 80 | Контекстная полоса для `Au` в калькуляторе (живые `breakEvenGrowthPercent` пользователя vs GLI 20д/63д) |
| `src/app/components/MetalsCalculator.vue` | G4B | 288 | ≤ 291 | **Строго `≤ +3` строки:** импорт и `<MetalsGliHurdleBar v-if="metal === 'Au' && channels" :channels="channels" />` |
| `src/app/components/chart-initial-ticker.ts` | G4B | 43 | ≤ 56 | Реактивный `activeChartTicker` (ref), обновляемый внутри `writeStoredTicker` |
| `src/app/components/useChartGliContext.ts` | G4B | новый | ≤ 80 | Lazy-loader `/api/gli/forecast` для бейджа графика (0 HTTP вне `xauusd`/закрытой панели) |
| `src/app/components/ChartGliBadge.vue` | G4B | новый | ≤ 65 | Компактный блок GLI для `xauusd` + кнопка «Открыть GLI» (`activateTab("gli")`) |
| `src/app/components/ChartSignalPanel.vue` | G4B | 101 | ≤ 112 | `<ChartGliBadge v-if="isXauUsd" :visible="open" />` |
| `src/app/components/gli-panel.css` | G4B | 153 | ≤ 210 | Стили моста RUB, полосы барьеров в калькуляторе и бейджа графика (только существующие CSS-токены) |
| `src/shared/__tests__/gli-view-model.test.ts` | G4B | 132 | ≤ 165 | Расширить аудит строк и проверку `activeChartTicker` / `GL-T29` |
| `README.md`, `docs/architecture-map.md` | G4B | — | авто | Только через `pnpm docs:sync` |

### 1.3. Anti-Scope — строго `+0` строк (watch-list и защищённые модули)

Запрещено изменять в G4:
- `server/snapshots.ts` (292/300) — **не трогать** (резолюция Polymarket вызывается через `POST /api/gli/resolve-events`, а не из часового снапшота);
- `server/server.ts` (280/300);
- `src/app/components/ChartView.vue` (295/300), `src/app/components/useChartRender.ts` (296/300), `src/app/components/useChartData.ts` (282/300);
- `src/app/components/useMetalsCalculator.ts` (249/300);
- `src/shared/__tests__/gli-core.test.ts` (299/300);
- `src/shared/rmli-transforms.ts` (295/300), `src/shared/gli-ensemble.ts` (292/300), `src/shared/gli-factors.ts` (285/300), `src/shared/gli-horizons.ts` (285/300), `src/shared/rmli-view-model.ts` (285/300), `src/shared/rmli-calibration.ts` (280/300);
- `src/shared/forecast-calibration.ts` (170/300);
- `src/app/components/ForecastBook.vue`, `src/app/components/MetalsWorkspace.vue`;
- `docs/tech-debt.md` (`0` новых `TD-*`);
- Схема SQLite (`server/db.ts`) — `0` новых таблиц/колонок.

---

## 2. Коммит `G4A` — ядро моста XAU/RUB, резолюция `event`, маршруты, тесты

### 2.1. `src/shared/gli-rub-bridge.ts` (чистая логика, без DOM и I/O)

**Константы модуля:**
- `TROY_OUNCE_GRAMS = 31.1034768`
- `Z_90 = 1.28155` (квантиль 90% нормального распределения для симметричной полуширины P10/P90)
- `TRADING_DAYS_PER_YEAR = 252`
- `BRIDGE_REF_AMOUNT_RUB = 100_000`
- `MIN_FX_VOL_RETURNS = 20`

**Типы (контракт server↔client):**
- `GliRubFxMode = "short_horizon_neutral" | "rmli_cny_rub_proxy" | "rmli_cold_neutral" | "rmli_abstain_neutral"`
- `GliChannelHurdleStatus = "covers" | "below_hurdle" | "downside" | "missing"`
- `GliChannelHurdleEval`: `{ id, name, breakEvenPct, marginPct: number | null, coversLong: boolean, coversAbs: boolean, status: GliChannelHurdleStatus }`
- `GliRubHorizonBridge`: `{ horizonDays, status, goldUsdPointLog, fxLog, fxMode, xauRubPointLog, xauRubReturnPct, p10RubLog, p90RubLog, projectedRubPerGram, p10RubPerGram, p90RubPerGram, hurdles: GliChannelHurdleEval[] }`
- `GliRubBridgePayload`: `{ asOf, lastCloseUsd, usdRubSpot, usdRubAsOf, cbrGoldRubPerGram, spotXauRubPerGram, spotRubBase, fxAnnualVol60d, rmliFxAvailable, rmliAsOf, horizons: GliRubHorizonBridge[] }`

**Псевдокод чистых функций:**
```text
func computeFxAnnualVol(sortedDailySpots: number[], window = 60) -> number | null:
  взять последние (window + 1) валидных точек > 0
  построить дневные лог-доходности r_i = ln(s_i / s_{i-1})
  если r.length < MIN_FX_VOL_RETURNS -> вернуть null
  посчитать выборочное ст. отклонение (ddof = 1) * sqrt(TRADING_DAYS_PER_YEAR)

func evaluateChannelHurdles(
  expectedReturnPct: number | null,
  channels: { id, name, breakEvenGrowthPercent }[],
) -> GliChannelHurdleEval[]:
  для каждого канала c:
    be = c.breakEvenGrowthPercent
    если expectedReturnPct === null или !isFinite(expectedReturnPct):
      вернуть { ..., marginPct: null, coversLong: false, coversAbs: false, status: "missing" }
    coversAbs = abs(expectedReturnPct) >= be
    если expectedReturnPct < 0:
      // Каналы драгметаллов (биржа/фонд/ОМС/слитки) — long-only
      вернуть { ..., marginPct: expectedReturnPct - be, coversLong: false, coversAbs, status: "downside" }
    coversLong = expectedReturnPct >= be
    status = coversLong ? "covers" : "below_hurdle"
    вернуть { ..., marginPct: expectedReturnPct - be, coversLong, coversAbs, status }

func buildGliRubBridge(input: {
  gli: GliForecastPayload,
  rmli: RmliForecastPayload | null,
  usdRubSpot: number | null,
  usdRubAsOf: string | null,
  cbrGoldRubPerGram: number | null,
  fxAnnualVol60d: number | null,
  channels?: { id, name, breakEvenGrowthPercent }[],
}) -> GliRubBridgePayload:
  // По умолчанию каналы берутся из SSOT compareMetalsChannels(BRIDGE_REF_AMOUNT_RUB, "Au")
  effectiveChannels = input.channels ?? compareMetalsChannels(BRIDGE_REF_AMOUNT_RUB, "Au")
  spotXauRubPerGram = (gli.lastClose > 0 && usdRubSpot > 0)
    ? (gli.lastClose * usdRubSpot) / TROY_OUNCE_GRAMS
    : null
  spotRubBase = (cbrGoldRubPerGram > 0) ? cbrGoldRubPerGram : spotXauRubPerGram

  для каждого h из gli.horizons (1, 5, 20, 63):
    // 1. Выбор FX-режима и fxLog
    если h.horizonDays < 20:
      fxMode = "short_horizon_neutral"; fxLog = 0
    иначе:
      rmliH = (h.horizonDays === 20) ? 21 : 63
      если input.rmli === null:
        fxMode = "rmli_cold_neutral"; fxLog = 0
      иначе найти прогноз cny_rub для rmliH в input.rmli.assets:
        если не найден или status === "abstain" или pointExcessLog === null:
          fxMode = "rmli_abstain_neutral"; fxLog = 0
        иначе:
          fxMode = "rmli_cny_rub_proxy"
          fxLog = pointExcessLog * (h.horizonDays / rmliH)

    // 2. Если сам GLI-горизонт в abstain или pointLog === null:
    если h.status === "abstain" или h.pointLog === null:
      xauRubPointLog = null; xauRubReturnPct = null; p10RubLog = null; p90RubLog = null
      projected/p10/p90RubPerGram = null
    иначе:
      xauRubPointLog = h.pointLog + fxLog
      xauRubReturnPct = expm1(xauRubPointLog) * 100
      usdHalf = (h.p10Log !== null && h.p90Log !== null) ? (h.p90Log - h.p10Log) / 2 : null
      fxHalf = (fxAnnualVol60d > 0)
        ? Z_90 * fxAnnualVol60d * sqrt(h.horizonDays / TRADING_DAYS_PER_YEAR)
        : 0
      если usdHalf !== null:
        rubHalf = hypot(usdHalf, fxHalf)
        p10RubLog = xauRubPointLog - rubHalf
        p90RubLog = xauRubPointLog + rubHalf
      иначе: p10RubLog = null; p90RubLog = null

      если spotRubBase > 0:
        projectedRubPerGram = spotRubBase * exp(xauRubPointLog)
        p10RubPerGram = (p10RubLog !== null) ? spotRubBase * exp(p10RubLog) : null
        p90RubPerGram = (p90RubLog !== null) ? spotRubBase * exp(p90RubLog) : null

    hurdles = evaluateChannelHurdles(xauRubReturnPct, effectiveChannels)
```

### 2.2. `server/rmli-forecast.ts` (read-only peek кэша)

Добавить экспортируемую функцию `peekRmliForecastCache(db): RmliForecastPayload | null`:
- проверяет существующий кэш-ключ (TTL + контрольная сумма БД) теми же хелперами, что и `buildRmliForecastPayload`;
- при попадании возвращает `cached.payload`, при промахе — `null` без запуска вычислений (`0 мс`).
- Не дублировать логику валидации кэша — переиспользовать общий внутренний хелпер в этом же файле.

### 2.3. `server/gli-rub-bridge.ts` (серверный сборщик, 0 HTTP)

Экспортирует `buildGliRubBridgePayload(db, opts?: { includeRmli?: boolean }): GliRubBridgePayload`:
- `gli = buildGliForecastPayload(db)` (уже кэшируется в `server/gli-forecast.ts`);
- `rmli = opts?.includeRmli ? buildRmliForecastPayload(db) : peekRmliForecastCache(db)`;
- USD/RUB ряд — строго переиспользуя существующий `mergeUsdRubMaps(readCandleMap(db, "USDRUB.CBR"), readCbrFxMap(db, "USD"))` из `server/rmli-dataset.ts` и `server/rmli-series.ts`;
- отсортировать даты по возрастанию → взять последнюю точку (`usdRubSpot`, `usdRubAsOf`) и передать значения в `computeFxAnnualVol(..., 60)`;
- `cbrGoldRubPerGram` — последнее положительное значение из `readMarketHistoryMap(db, "gold")`;
- делегировать сборку в `buildGliRubBridge(...)`.

### 2.4. `server/score.ts` — скоринг `metric === "event"`

В `scoreForecast(forecast, actual)`:
- для `forecast.metric === "event"`:
  - если `actual !== 0 && actual !== 1` → вернуть `base` (все поля `null`; исключает подмешивание цены золота или произвольных чисел);
  - иначе вернуть `{ ...base, actualValue: actual, absError: null, pctError: null, directionHit: null, brier: forecast.probability !== null ? (forecast.probability - actual) ** 2 : null }`.
- Для всех остальных метрик поведение не меняется (0 регрессий).
- `src/shared/forecast-calibration.ts` остаётся +0 строк: `summarizeScoresBySource` уже агрегирует `brier` в `avgBrier` и `brierSample` отдельно от `evaluatedCount`/`mae`, поэтому GL-T25 для неразрешённых событий остаётся без изменений.

### 2.5. `server/polymarket-resolve.ts` — резолюция событий Polymarket

Константы: `EVENT_RES_SOURCE_PREFIX = "event_res:"`, `POLYMARKET_YES_MIN = 0.99`, `POLYMARKET_NO_MAX = 0.01`, `GAMMA_API_BASE = "https://gamma-api.polymarket.com/markets"`, `GAMMA_TIMEOUT_MS = 8_000`, `MAX_RESOLVE_BATCH = 20`.

Функции (все < 60 строк):
- `eventResolutionSource(author: string): string` → `"event_res:" + author.trim()`.
- Хранение в `observations(metric='event', as_of_date=target_date, value=0|1, source='event_res:' || author)` полностью устраняет коллизии по `UNIQUE(metric, as_of_date, source)` при совпадении `target_date` у разных контрактов и не смешивается с ценовыми метриками (`xauusd`/`gold`).
- `parsePolymarketResolution(market): 0 | 1 | null`:
  - если `market?.closed !== true` → `null`;
  - распарсить `outcomePrices` (поддержать JSON-строку и массив строк/чисел длиной ≥ 2);
  - если `pYes >= 0.99 && pNo <= 0.01` → `1`;
  - если `pYes <= 0.01 && pNo >= 0.99` → `0`;
  - иначе → `null`.
- `upsertEventResolution(db, { author, targetDate, outcome: 0 | 1 })`:
  - `INSERT INTO observations (metric, as_of_date, value, source, fetched_at) VALUES ('event', ?, ?, ?, ?) ON CONFLICT(metric, as_of_date, source) DO UPDATE SET value = excluded.value, fetched_at = excluded.fetched_at`.
- `lookupEventResolution(db, author, targetDate): 0 | 1 | null`:
  - точный поиск `WHERE metric = 'event' AND as_of_date = ? AND source = ?`;
  - вернуть `0` или `1` только если `value === 0 || value === 1`, иначе `null`.
- `resolveClosedPolymarketEvents(db, fetcher = fetchWithTimeout)`:
  - выбрать из `forecasts` записи `WHERE metric = 'event' AND source_type = 'market' AND LOWER(author) LIKE 'polymarket%' AND target_date <= date('now', '+1 day')`, для которых ещё нет записи в `observations` с `source = 'event_res:' || author` (лимит `MAX_RESOLVE_BATCH`);
  - для каждой извлечь slug/id (если указан в `notes`/`source_url` или поиск по тексту контракта) и запросить Gamma API через `fetcher` с `GAMMA_TIMEOUT_MS`;
  - при валидном `outcome ∈ {0, 1}` вызвать `upsertEventResolution`; ошибки отдельных запросов не роняют батч — накапливаются в `errors: string[]` (без тихих `.catch(() => {})`);
  - вернуть `{ checked, resolved, skipped, errors }`.

### 2.6. Подключение `lookupEventResolution` в скоринг

- `server/gli-snapshot.ts` (162 → ≤ 172): в цикле скоринга при `f.metric === "event"` брать `actual = lookupEventResolution(db, f.author, f.targetDate)` вместо ценового `lookupActual`.
- `server/forecastRoutes.ts` (231 → ≤ 240): аналогично в `GET /api/fc/forecasts` при `f.metric === "event"` подставлять `lookupEventResolution(db, f.author, f.targetDate)`.

### 2.7. Новые маршруты в `server/gli-routes.ts` (105 → ≤ 148)

- `GET /api/gli/rub-bridge` (без `requireWriteAccess`, `Cache-Control: no-store`):
  - query `includeRmli=1` → `opts.includeRmli = true`, иначе `false` (неблокирующе);
  - ответ `200 GliRubBridgePayload`; при ошибке `500 { error }` без утечки стека.
- `POST /api/gli/resolve-events` (`requireWriteAccess` строго первым middleware, `Cache-Control: no-store`):
  - режим 1 (ручная фиксация): тело `{ author: string, targetDate: YYYY-MM-DD, outcome: 0 | 1 }` → валидация (`author` непустой ≤ 200, `targetDate` формат `YYYY-MM-DD`, `outcome === 0 || outcome === 1`; иначе 400) → `upsertEventResolution` → `200 { mode: "manual", saved: true, author, targetDate, outcome }`;
  - режим 2 (синхронизация): тело `{ sync: true }` → `await resolveClosedPolymarketEvents(db)` → `200 { mode: "sync", ...summary }`;
  - иначе `400 { error }`.

### 2.8. Очистка `server/__tests__/gli-snapshot.test.ts` (P2-4)

Удалить мёртвые импорты (`express`, `Server`, `AddressInfo`, `registerGliRoutes`), неиспользуемые `TOKEN`/`AUTH`, лишнюю `;` в строке 28 и устаревший комментарий про GL-T26. Существующие тесты GL-T25 должны остаться зелёными без ослабления проверок.

## 3. Коммит G4B — UI моста RUB, барьеры в калькуляторе, бейдж в «Графике», P2-хвосты G3

### 3.1. Закрытие P2-1 / P2-2 / P2-3 в GLI UI

`src/shared/gli-view-model.ts` (209 → ≤ 265):
- вынести и экспортировать единые словари: `GLI_STATUS_LABELS_RU` (`ok` / `weak` / `abstain`), `GLI_VOL_REGIME_LABELS_RU` (`calm` / `normal` / `elevated` / `crisis`), заголовки карточек/полей из `GliPanel.vue` / `GliContoursCard.vue` / `GliHorizonCard.vue`, `GLI_UI_TEXT.horizonGroupLabel` (отдельный `aria-label` для таб-листа горизонтов 1д/5д/20д/63д), `GLI_UI_TEXT.snapshotBusy`, а также тексты `GLI_RUB_BRIDGE_TEXT` (FX-режимы, статусы барьеров, кнопка «Подтянуть FX из RMLI», дисклеймер) и `GLI_CHART_BADGE_TEXT` (бейдж графика);
- включить все новые пользовательские строки и словари в `GLI_G3_UI_STRINGS_FOR_AUDIT` (тон-аудит запрещает слова вроде «покупать/продавать/сигнал на вход»).

`src/app/components/GliContoursCard.vue` (94 → ≤ 96):
- `CONTOUR_ROWS` заменить на `computed` (или использовать `row.title`, собранный как `${GLI_CONTOUR_LABELS_RU[id]} · ${primaryHorizonDays}д`), чтобы горизонт контура реально отображался в строке;
- заменить ручную формулу `((gliScore + 100) * 50) / 100` на импорт `bipolarPosition(ensemble.value.gliScore)` из `gli-view-model.ts`;
- локальные строки заменить на SSOT из `gli-view-model.ts`.

`src/app/components/GliHorizonCard.vue` (92 → ≤ 92):
- убрать локальные `STATUS_RU` / `volRegimeRu` и заголовки — использовать `GLI_STATUS_LABELS_RU`, `GLI_VOL_REGIME_LABELS_RU`, `GLI_UI_TEXT`.

`src/app/components/GliPanel.vue` (60 → ≤ 72):
- `role="tablist"` горизонтов → `:aria-label="GLI_UI_TEXT.horizonGroupLabel"`;
- убрать `LOCAL_TEXT`-дубли;
- смонтировать `<GliRubBridgeCard :horizon-days="selectedHorizon" />` под карточкой горизонта.

### 3.2. Карточка моста RUB в панели GLI

`src/app/components/useGliRubBridge.ts` (≤ 85):
- 5-минутный модульный RAM-кэш + inFlight дедуп;
- `loadBridge(includeRmli = false)` с `AbortController` (`15_000` мс для обычного запроса, `45_000` мс для `?includeRmli=1`);
- при `includeRmli = true` обновляет кэш и снимает флаг `rmliBusy`.

`src/app/components/GliRubBridgeCard.vue` (≤ 105):
- показывает для выбранного горизонта `horizonDays`: спот XAU/RUB (`spotRubBase`, ₽/г + ориентир паритета и ЦБ), ожидаемый ход в рублях (`xauRubReturnPct`, `projectedRubPerGram`), интервал P10..P90 в ₽/г, использованный FX-режим;
- если `rmliFxAvailable === false` и `horizonDays >= 20` — компактная кнопка «Подтянуть FX из RMLI» (с дизейблом на время запроса);
- компактная таблица барьеров 4 каналов (Биржа / Фонд / ОМС / Слитки): порог безубыточности, запас `marginPct`, статус (Покрывает / Ниже порога / Ожидается снижение / Нет данных).

### 3.3. Контекстная полоса в калькуляторе «Драгметаллы» (`MetalsCalculator.vue` ≤ +3 строки)

`src/app/components/MetalsGliHurdleBar.vue` (≤ 80):
- принимает `:channels="channels"` (живой результат `compareMetalsChannels` с текущими пользовательскими спредами/комиссиями из калькулятора);
- использует `useGliRubBridge()` (разделяет 5-минутный кэш с панелью GLI — без дублирующих запросов);
- пересчитывает `evaluateChannelHurdles(h.xauRubReturnPct, channels)` для горизонтов 20д и 63д прямо на клиенте поверх живых порогов пользователя;
- показывает компактную 1–2-строчную сводку (сколько каналов покрывается модельным движением 20д/63д или статус снижения/воздержания) + кнопку «Открыть GLI» (`activateTab("gli")`);
- при ошибке/загрузке не ломает калькулятор (тихий нейтральный fallback с понятной подписью).

`src/app/components/MetalsCalculator.vue` (288 → ≤ 291):
- строго не более +3 строк: 1 строка импорта `MetalsGliHurdleBar` + тег `<MetalsGliHurdleBar v-if="metal === 'Au' && channels" :channels="channels" />` сразу под таблицей каналов `.fx-table`. Никакой новой логики в `MetalsCalculator.vue` или `useMetalsCalculator.ts`.

### 3.4. Нулевое касание «Графика» — бейдж GLI для `xauusd`

`src/app/components/chart-initial-ticker.ts` (43 → ≤ 56):
- оставить `resolveInitialTicker` абсолютно чистой;
- экспортировать `activeChartTicker = ref<ChartTicker>(resolveInitialTicker(readStoredTicker(), isValidChartTicker))`;
- внутри `writeStoredTicker(ticker)` обновлять `activeChartTicker.value = ticker` (до `localStorage.setItem`, чтобы работало даже при заблокированном `localStorage`).

`src/app/components/useChartGliContext.ts` (≤ 80):
- зеркалит паттерн `useChartMacroContext.ts`: модульный 5-мин RAM-кэш + inFlight дедуп + `AbortController` (`30_000` мс);
- `load()` вызывается только когда `activeChartTicker === "xauusd"` и панель `ChartSignalPanel` открыта (`open === true`); на всех остальных тикерах и при закрытой панели — строго 0 HTTP-запросов.

`src/app/components/ChartGliBadge.vue` (≤ 65):
- компактный блок внутри `ChartSignalPanel`: итоговый балл `GLI_t`, режим (согласованный/смешанный/осторожный), медиана 20д (`formatExcessPct`), ссылка-кнопка «Открыть GLI» → `activateTab("gli")`.

`src/app/components/ChartSignalPanel.vue` (101 → ≤ 112):
- `const isXauUsd = computed(() => activeChartTicker.value === "xauusd");`
- смонтировать `<ChartGliBadge v-if="isXauUsd" :open="open" />` без изменения существующей разметки сигналов, свечей и TD-50.

### 3.5. Стили и синхронизация документации

`src/app/components/gli-panel.css` (153 → ≤ 210): использовать только реальные CSS-токены из `styles.css` (`--surface`, `--border`, `--text-muted`, `--accent` и т.д. — сверить по файлу!), без хардкода цветов вне токенов, без горизонтального overflow на ширине 390px, корректный контраст в обеих темах.
В конце G4B выполнить `pnpm docs:sync` и проверить `pnpm docs:check` (exit 0).

---

## 4. Граничные случаи и защита архитектуры

- **Холодный RMLI (~19.6 с):** `GET /api/gli/rub-bridge` без `includeRmli=1` обязан отвечать без вызова `buildRmliForecastPayload` (`rmliFxAvailable: false`, `fxMode: "rmli_cold_neutral"` на 20д/63д).
- **Нулевые / null / NaN споты:** если `usdRubSpot <= 0` или null, `spotXauRubPerGram = null`; если при этом `cbrGoldRubPerGram > 0`, `spotRubBase = cbrGoldRubPerGram`; если оба отсутствуют — `projectedRubPerGram = null`, но `xauRubReturnPct` и hurdles всё равно считаются.
- **Long-only каналы драгметаллов:** отрицательная доходность (`xauRubReturnPct < 0`) никогда не получает `status = "covers"` (`coversLong = false`, `status = "downside"`), даже если `|xauRubReturnPct| >= breakEvenPct` (`coversAbs = true`).
- **Неделимость metric='event' и ценовых метрик:** `scoreForecast` для `metric='event'` игнорирует любое `actual ∉ {0, 1}`; `lookupEventResolution` фильтрует строго по `metric='event' AND source='event_res:' || author AND as_of_date = target_date`.
- **Безопасность маршрутов:**
  - `POST /api/gli/resolve-events` защищён `requireWriteAccess` первым middleware;
  - оба новых маршрута отдают `Cache-Control: no-store`;
  - внешние вызовы Gamma API строго через `fetchWithTimeout` (`GAMMA_TIMEOUT_MS`), без тихих `.catch(() => {})` и без утечки секретов/стеков.
- **Инварианты смежных подсистем:** `TD-49 = 0` (`GET /api/gli/rub-bridge` делает 0 внешних HTTP), TD-50 live-бар и drawings/проекции графика не затронуты (`ChartView.vue` / `useChartRender.ts` / `useChartData.ts` = +0 строк).

---

## 5. Проверочные golden-кейсы (обязательны в тестах)

### GL-T27 — Мост XAU/USD → XAU/RUB (`src/shared/__tests__/gli-rub-bridge.test.ts`)

**Паритет + масштабирование cny_rub (21д → 20д) + квадратура интервала:**
- Вход: `lastClose = 3600`, `usdRubSpot = 90`, `cbrGoldRubPerGram = null`, `fxAnnualVol60d = 0.16`; горизонт 20д: `pointLog = 0.02`, `p10Log = -0.02`, `p90Log = 0.06` (`usdHalf = 0.04`); RMLI `cny_rub` на 21д: `status = "ok"`, `pointExcessLog = 0.0105`.
- Ожидание:
  - `spotXauRubPerGram ≈ 10416.84` (±0.02);
  - `fxMode === "rmli_cny_rub_proxy"`, `fxLog ≈ 0.01` (±1e-6);
  - `xauRubPointLog ≈ 0.03` (±1e-6), `xauRubReturnPct ≈ 3.04545` (±0.01);
  - `fxHalf = 1.28155 * 0.16 * sqrt(20/252) ≈ 0.057766`, `rubHalf = hypot(0.04, 0.057766) ≈ 0.070263` (`rubHalf > usdHalf` строго);
  - `projectedRubPerGram ≈ 10734.08` (±0.05).

**Режимы FX:**
- h = 5 при тёплом RMLI → `fxMode === "short_horizon_neutral"`, `fxLog === 0`;
- h = 63 при `rmli = null` → `fxMode === "rmli_cold_neutral"`, `fxLog === 0`;
- h = 63 при `cny_rub.status === "abstain"` → `fxMode === "rmli_abstain_neutral"`, `fxLog === 0`.

**Long-only hurdles (`evaluateChannelHurdles`):**
- при `xauRubReturnPct = +3.045%` и каналах `{ exchange: 0.4, fund: 0.9, oms: 2.5, bars: 10.0 }`: первые 3 → `status: "covers"`, `coversLong: true`; bars → `status: "below_hurdle"`, `coversLong: false`, `marginPct ≈ -6.955`;
- при `xauRubReturnPct = -3.00%` и `exchange: 0.4`: `status: "downside"`, `coversLong: false`, `coversAbs: true`, `marginPct ≈ -3.40`;
- при `null`: `status: "missing"`, `coversLong: false`, `coversAbs: false`.

### GL-T28 — Резолюция Polymarket `metric='event'` и `avgBrier` (`server/__tests__/gli-stage4.test.ts`)

**`parsePolymarketResolution`:**
- `{ closed: true, outcomePrices: '["1","0"]' }` → 1;
- `{ closed: true, outcomePrices: ["0.002", "0.998"] }` → 0;
- `{ closed: false, outcomePrices: '["1","0"]' }` → null;
- `{ closed: true, outcomePrices: '["0.55","0.45"]' }` → null.

**`scoreForecast` для `metric='event'`:**
- prob = 0.45, actual = 1 → `brier ≈ 0.3025`, `actualValue = 1`, `absError = null`, `pctError = null`, `directionHit = null`;
- prob = 0.80, actual = 0 → `brier ≈ 0.64`;
- prob = 0.45, actual = 3600 → все поля null (защита от ценовой подмены).

**Отсутствие коллизий при одной target_date + сквозной `GET /api/gli/book-audit`:**
- два Polymarket-прогноза с `target_date = "2026-12-31"` (author A, p = 0.45; author B, p = 0.20);
- `POST /api/gli/resolve-events`: A → 1, B → 0;
- в `GET /api/gli/book-audit` для источника market: `brierSample === 2`, `avgBrier ≈ 0.17125` (`((0.45-1)^2 + (0.20-0)^2) / 2`), `evaluatedCount === 0`, `mae === null`.

**Безопасность `POST /api/gli/resolve-events`:** при установленном `DATA_TOKEN` без токена → 401; при `outcome: 2` → 400; `Cache-Control: no-store`.

### GL-T29 — Маршрут моста, `activeChartTicker` и аудит строк

- **Сервер** (`server/__tests__/gli-stage4.test.ts`): `GET /api/gli/rub-bridge` при холодном RMLI возвращает 200, `Cache-Control: no-store`, `rmliFxAvailable: false`, 4 горизонта (1/5/20/63), `fxMode === "rmli_cold_neutral"` на 20/63, 0 внешних HTTP.
- **Фронт** (`src/shared/__tests__/gli-view-model.test.ts`):
  - `GLI_G3_UI_STRINGS_FOR_AUDIT` содержит строки `GLI_STATUS_LABELS_RU`, `GLI_VOL_REGIME_LABELS_RU`, `GLI_RUB_BRIDGE_TEXT`, `GLI_CHART_BADGE_TEXT`, `horizonGroupLabel` и проходит запретный тон-регэксп;
  - `writeStoredTicker("xauusd")` обновляет `activeChartTicker.value === "xauusd"`, `writeStoredTicker("IMOEX")` → `"IMOEX"`, при этом `resolveInitialTicker` остаётся чистой.

---

## 6. Definition of Done (AGENTS.md §9)

- [ ] `pnpm typecheck` и `pnpm typecheck:node` — exit 0
- [ ] `pnpm test` — все тесты зелёные (включая GL-T25, GL-T27, GL-T28, GL-T29, без ослабления существующих эталонов и GL-T21)
- [ ] `pnpm build` — exit 0 (`dist/` + `dist/server/server.js`)
- [ ] `pnpm docs:sync` + `pnpm docs:check` — exit 0 (75 маршрутов, 115 SFC, актуальное число тестов)
- [ ] Все новые и изменённые файлы строго < 300 строк (`MetalsCalculator.vue` ≤ 291), все функции < 80 строк
- [ ] Anti-scope (§1.3) строго +0 строк (`git diff --stat 93f25c8..HEAD` проверен)
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → 0; нет `alert()`, `innerHTML`, `fetch` без таймаута, тихих `.catch(() => {})`
- [ ] Ручной smoke в dev (`GET /api/gli/rub-bridge`, `POST /api/gli/resolve-events`, вкладки «Драгметаллы → Калькулятор / GLI», «График» на `xauusd` и на `IMOEX` — проверить 0 вызовов `/api/gli/*` на IMOEX, ширина 390px, светлая и тёмная темы)
- [ ] 2 чистых коммита (G4A, G4B) с поименованным `git add`
- [ ] Финальный отчёт кодера завершается списком пропущенного и оставшихся рисков

---

### Оставшиеся риски (на стороне архитектуры / внедрения)

1. **Холодный запрос `?includeRmli=1`:** выполняется ~15–20 с (ограничение расчёта RMLI `TD-77`); в UI предусмотрен таймаут 45 с и ручной триггер, но авто-подгрузка без действия пользователя намеренно не включена.
2. **Авто-резолюция Polymarket по расписанию не добавлена:** чтобы не трогать `server/snapshots.ts` (`292/300`), синхронизация Gamma API вызывается явно через `POST /api/gli/resolve-events` (`{ sync: true }`); при необходимости авто-запуск можно вынести отдельным таймером в следующей задаче.
3. **Матчинг контрактов Polymarket в Gamma API:** у исторических записей в `forecasts` может не быть сохранённого slug/id, поэтому часть старых контрактов может попадать в `skipped` и требовать ручной фиксации через тот же `POST /api/gli/resolve-events`.
