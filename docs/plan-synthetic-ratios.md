# План-ТЗ: Синтетические тикеры и макро-рацио (Этап 1: MVP)

- **Дата:** 2026-12-23
- **Роль:** Architect & TechLead (`docs/ai/architect.md`, `AGENTS.md`)
- **Базовый срез:** `origin/master 6c1392a` (160 тест-файлов / 1531 тест; последний `TD-71`).
- **Основание:** `docs/ai/spec-request-synthetic-ratios.md`.
- **Новые npm-зависимости:** **0**.
- **Новые внешние источники API:** **0** (используются только существующие ряды `chart_candles_daily` / `loadChartSeries`).
- **Миграции SQLite:** **0** (**инвариант TD-49:** синтетические ряды и прокси-котировки **никогда** не записываются в `chart_candles_daily` и `chart_feed_meta`).

---

## 🏗 Архитектурный разбор & Blast Radius

### 1. Состав Этапа 1 (4 синтетических тикера, 0 новых источников)

| Тикер | Название в UI | Ноги (строго из реестра `6c1392a`) | Формула (по `close`) | Единица (`ChartUnit`) | Точность | `allowsNegative` |
|---|---|---|---|---|---:|---|
| `SYN:XAU_BRENT` | Gold / Oil (XAU / Brent) | `xauusd`, `cb.f` | `xauusd / cb.f` | `""` *(барр./унц.)* | 2 | `false` |
| `SYN:BRENT_RUB` | Brent в рублях (Brent × USD/RUB ЦБ) | `cb.f`, `USDRUB.CBR` | `cb.f * USDRUB.CBR` | `""` *(₽/барр.)* | 2 | `false` |
| `SYN:IMOEX_GOLD` | IMOEX в золоте (г Au) | `IMOEX`, `xauusd`, `USDRUB.CBR` | `IMOEX / ((xauusd * USDRUB.CBR) / 31.1034768)` | `"г"` | 3 | `false` |
| `SYN:ZCYC_10Y2Y` | Наклон КБД (10Y − 2Y) | `RU10Y`, `RU02Y` | `RU10Y - RU02Y` | `"п.п."` | 2 | `true` |

**Обоснование состава и жёсткие запреты:**
- **`USDRUB.CBR`, не `USDRUB.CETS`:** `USD000UTSTOM` (`USDRUB.CETS`) имеет нулевые бары в 2024–2026 из-за санкций (`server/chart-moex.ts:88`).
- **`IMOEX_GOLD` через 3 ноги в граммах золота:** `IMOEX` — в рублях, `xauusd` — в USD/унц. Деление `IMOEX / xauusd` без курса рубля некорректно, а в унциях значение `~0.01` теряет точность. В граммах золота (`31.1034768 г/унц`) индекс даёт наглядные `~0.330 г` (3 знака, `minMove: 0.001`).
- **Все синтетики — строго `seriesKind: "line"` (`O = H = L = C = value`):** intraday `High(A)/Low(B)` разных бирж в разные часы суток не существует в природе и рисует ложные фитили.

### 2. Что отложено в Этап 2 (anti-scope Этапа 1)
- `SYN:XAU_XAG` (`xauusd / xagusd`), `SYN:CU_XAU` (`hg.f / xauusd` — требуется сверка шкалы центов/долларов за фунт между Yahoo `HG=F` и Stooq `hg.f`), `SYN:IMOEX_USD` (`IMOEX / USDRUB.CBR`, вторичен к `RTSI`).
- `ERP` (Equity Risk Premium) — в БД нет исторического ряда дивидендной доходности IMOEX.
- Композит «Экспортёры / Внутренний рынок» — требует утверждения весов корзины секторов (`Сектор / IMOEX` уже есть в RS-панели «Графика» и в «Светофоре»).
- Горизонтальные полосы P10/P50/P90 и линии `0` на канвасе (потребовало бы трогать `useChartRender.ts` 282/300).
- Минутный live-бар для синтетики (TD-49 + отсутствие минутного ЦБ).
- Передача синтетических режимов в промпт «Советника».

### 3. Последовательность коммитов (3 этапа)

```text
Этап 1A (Коммит A): Ядро src/shared/synthetic-series.ts + сервер server/chart-synthetic.ts
                    + /api/chart + /api/market/ratios + allowNegative в chart-drawings + тесты
   ↓  [typecheck ×2 · vitest · build · curl smoke · коммит A]
Этап 1B (Коммит B): Вкладка «График» — группа «Синтетика / Рацио», единицы п.п./г,
                    фикс знака легенды, ChartSyntheticBadge, стоп live-поллера и Тестера
   ↓  [typecheck ×2 · vitest · build · браузерный смок обеих тем + 390px · коммит B]
Этап 1C (Коммит C): Вкладка «Рынок» — карточка MarketRatiosCard.vue + переход на «График»
   ↓  [typecheck ×2 · vitest · build · браузерный смок обеих тем + 390px · коммит C]
```

### 4. Watch-list и неизменные ограничения (`AGENTS.md` §6.1)
- **НЕ ТРОГАТЬ (+0 строк):** `src/app/components/useChartDrawings.ts` (299/300), `src/app/components/useChartRender.ts` (282/300), `src/styles/chart-workspace.css` (398), `server/server.ts` (280/300), `src/app/components/useBondCalculator.ts` (296/300).
- **Бюджеты:** каждый новый/изменённый файл строго < 300 строк, каждая функция < 80 строк.
- **Слепое пятно TS 7 в `.vue`:** всю математику, форматирование единиц и классификацию режимов держать в `.ts`; 0 позиционных кортежей в `<script setup>`.
- **Запреты:** `as any` / `@ts-ignore` / `v-html` / `alert()` / `confirm()` / `onXxx`-пропы / тихие `.catch(() => {})` = 0.
- **Git-гигиена:** коммиты строго поимённым `git add <files>`, без `git add -A` / `git add .`.
- **Нейтральность текстов:** в подписях режимов и тултипах 0 торговых рекомендаций («покупать/продавать/входить/фиксировать» — работает regex-замок проекта).

### Шаг 0 (обязательный для кодера до старта каждого этапа)

```bash
git log --oneline -10
grep -o "TD-[0-9]\+" docs/tech-debt.md | sort -t- -k2 -n | tail -5
wc -l src/shared/candles-aggregate.ts src/shared/indicators.ts \
      server/chart-feed.ts server/chartRoutes.ts server/chart-drawings.ts \
      src/app/components/chart-tickers.ts src/app/components/chart-fetch.ts \
      src/app/components/useChartData.ts src/app/components/useChartQuotes.ts \
      src/app/components/ChartToolbar.vue src/app/components/ChartView.vue \
      src/app/components/ChartFloatingLegend.vue src/app/components/chart-theme.ts \
      src/app/components/ChartCrosshairOverlay.vue src/app/components/chart-instrument-info.ts \
      src/app/components/MarketDashboard.vue
```

Проверить, что все размеры соответствуют срезу `6c1392a` и свободный `TD-*` ID (`TD-72` на `6c1392a`) не занят, если потребуется маркер `shortcut:`.

---

## ЭТАП 1A (Коммит A) — Чистое ядро + Серверная сборка на лету

### 1A.1 Файлы и бюджеты строк

| Файл | Бюджет | Роль |
|---|---|---|
| `src/shared/candles-aggregate.ts` (103) | ≤ 108 | Расширить `ChartUnit = "" \| "%" \| "п.п." \| "г"` |
| `src/shared/synthetic-series.ts` (новый) | ≤ 245 | SSOT реестр 4 тикеров, `inner join`, 4 формулы, 5Y-статистика (`percentileMidRank` + sample `zScore` + 5 режимов), форматирование значения по `ChartUnit` |
| `server/chart-synthetic.ts` (новый) | ≤ 170 | Сборка дневной синтетики из `loadChartSeries` без записи в SQLite (`TD-49`), `loadMarketRatiosSnapshot`, `registerMarketRatiosRoute` (`GET /api/market/ratios`) |
| `server/chart-feed.ts` (275) | ≤ 280 | В `isSupportedTicker` добавить `\|\| isSyntheticTicker(ticker)` |
| `server/chartRoutes.ts` (142) | ≤ 168 | Ветка `isSyntheticTicker(ticker)` в `GET /api/chart` (агрегация через существующий `sliceForTimeframe` + поле `synthetic`), вызов `registerMarketRatiosRoute(app, db)` |
| `server/chart-drawings.ts` (253) | ≤ 262 | Проброс `allowNegative = isSyntheticNegativeAllowed(ticker)` в `parsePoints` |
| `src/shared/__tests__/synthetic-series.test.ts` (новый) | ≤ 245 | Юнит-тесты ядра (формулы, edge-кейсы, статистика, режимы, форматер) |
| `server/__tests__/chart-synthetic.test.ts` (новый) | ≤ 195 | Тесты `TD-49` (0 записей в `chart_candles_daily`), `/api/chart` (`D/W/M`), `/api/market/ratios`, `allowNegative` в drawings |

### 1A.2 Спецификация `src/shared/synthetic-series.ts` (псевдокод и контракты)

Именованные константы:
- `GRAMS_PER_TROY_OZ = 31.1034768`
- `SYNTHETIC_DIV_EPS = 1e-12`
- `SYNTHETIC_STD_EPS = 1e-12`
- `SYNTHETIC_STATS_WINDOW_DAYS = 1826` (5 календарных лет)
- `SYNTHETIC_MIN_STATS_POINTS = 60` (~3 мес: ниже → `insufficient`)
- `SYNTHETIC_FULL_WINDOW_POINTS = 504` (~2 года: ниже → `shortWindow: true`)
- Пороги режимов по перцентилю: `REGIME_P_EXTREME_LOW = 10`, `REGIME_P_LOW = 25`, `REGIME_P_HIGH = 75`, `REGIME_P_EXTREME_HIGH = 90`.

Типы и SSOT-реестр:
- `SyntheticOp = "ratio" | "product" | "spread" | "imoex_gold_g"`
- `SyntheticRegime = "extreme_low" | "low" | "normal" | "high" | "extreme_high" | "insufficient"`
- `SyntheticSpec`: `ticker`, `label`, `shortLabel`, `formulaText`, `legs`, `op`, `unit`, `unitHint`, `precision` (`2 | 3`), `allowsNegative`, `description`, `regimeNotes: { low; normal; high }` (нейтральные макро-пояснения без торговых советов!).

Экспортировать хелперы:
- `SYNTHETIC_SPECS: readonly SyntheticSpec[]`
- `isSyntheticTicker(ticker: string): boolean`
- `getSyntheticSpec(ticker: string): SyntheticSpec | null`
- `isSyntheticNegativeAllowed(ticker: string): boolean`
- `formatChartUnitValue(value: number, unit: ChartUnit, precision?: number): string` (`"%"` → `"15.20 %"`, `"п.п."` → `"−3.55 п.п."`, `"г"` → `"0.329 г"`, `""` → `formatDecimal(value)`; защита от `"−0.00"`)

### 1A.3 Спецификация `server/chart-synthetic.ts` и маршрутов
- `loadSyntheticChartSeries(db, ticker, { refresh })` — `Promise.all(spec.legs.map((leg) => loadChartSeries(db, leg, { refresh })))` (`provider` всегда `undefined` / `auto`).
- **Инвариант `TD-49`:** в `server/chart-synthetic.ts` запрещено импортировать `writeDailyCandles`, `writeFeedMeta` или `quote-scheduler`/`cachedQuote`.
- `synthetic = computeSyntheticStats(spec, dailyPoints)` считается **строго на `dailyPoints` ДО агрегации `W/M/Y`**.
- `GET /api/chart`: ветка `isSyntheticTicker(ticker)` + аддитивное поле `synthetic: series.synthetic`. При ошибке ноги и пустом кеше — `502`.
- `GET /api/market/ratios`: опциональный `?refresh=true`, уникальный набор 6 базовых ног через `Promise.allSettled`, ответ `200 { asOf, items }` с `Cache-Control: no-store`.
- `server/chart-drawings.ts`: в `parsePoints(raw, allowNegative = false)` при `allowNegative === true` разрешить `typeof price === "number" && Number.isFinite(price)`.

---

## ЭТАП 1B (Коммит B) — Вкладка «График»

| Файл | Бюджет | Изменения |
|---|---|---|
| `src/app/components/chart-tickers.ts` (173) | ≤ 192 | Группа `{ label: "Синтетика / Рацио", items: SYNTHETIC_SPECS.map(...) }` |
| `src/app/components/chart-fetch.ts` (74) | ≤ 88 | `encodeURIComponent(ticker)` в URL `/api/chart`; поле `synthetic?: SyntheticStatsPayload` |
| `src/app/components/useChartData.ts` (271) | ≤ 288 | `synthetic` ref + `sessionCache` (`chart-session-cache.ts` ≤ 70); сброс в `switchData`; без `refresh(true)` по смене `provider` |
| `src/app/components/useChartQuotes.ts` (170) | ≤ 178 | Пропуск синтетики в `isPolling()` и сброс `nextPollAt`/`lane`/`barUpdatedAt` |
| `src/app/components/chart-theme.ts` (232) | ≤ 245 | В `mainPriceFormat(unit)` добавить `"п.п."` (`minMove: 0.01`) и `"г"` (`minMove: 0.001`) |
| `src/app/components/ChartCrosshairOverlay.vue` (44) | ≤ 52 | `formatChartUnitValue(crosshair.price, unit)` |
| `src/app/components/ChartSyntheticBadge.vue` (новый) | ≤ 75 | Бейдж `P84 · +1.1σ · Высоко (5 л.)` с тултипом |
| `src/app/components/ChartFloatingLegend.vue` (149) | ≤ 185 | Фикс знака `closeClass`/`changeClass` для `"%"`/`"п.п."` через `chgAbs`, рендер `<ChartSyntheticBadge>` |
| `src/app/components/ChartToolbar.vue` (230) | ≤ 255 | `SOURCE_LABELS.synthetic = "Синтетика"`; отключение поповера провайдера, «Тестера» и «Свечей» |
| `src/app/components/ChartView.vue` (258) | ≤ 276 | `isSynthetic`, проброс `synthetic`, автозакрытие `btOpen`, исключение синтетики из `isMoexShare` |
| `src/app/components/chart-instrument-info.ts` (192) | ≤ 205 | Проверка `getSyntheticSpec(ticker)` перед fallback |
| `src/styles/chart-indicators.css` (77) | ≤ 110 | Стили `.tv-syn-badge` и модификаторов (обе темы через `--color-*`) |

---

## ЭТАП 1C (Коммит C) — Карточка «Макро-рацио» на вкладке «Рынок»

| Файл | Бюджет | Изменения |
|---|---|---|
| `src/app/components/MarketRatiosCard.vue` (новый) | ≤ 155 | Секция «Макро-рацио (5 лет)»: `GET /api/market/ratios` (`AbortController`, 15 с), таблица 4 строк, клик → `openChartTicker(item.ticker)` |
| `src/app/components/MarketDashboard.vue` (204) | ≤ 214 | Подключить `<MarketRatiosCard :refresh-tick="ratiosTick" />` и инкрементировать `ratiosTick` в `refreshAll()` |
| `src/styles/data-workspace.css` (179) | ≤ 215 | Стили `.market-ratio-row`, `.ratio-badge--*`, адаптив ≤ 640px (без overflow на 390px) |

---

## Definition of Done (`AGENTS.md` §9)

- [ ] Выполнен Шаг 0 перед каждым этапом (`git log -10`, `wc -l`, проверка свободного `TD-*`).
- [ ] `npm run typecheck` и `npm run typecheck:node` — exit 0.
- [ ] `npm test` — все тесты зелёные (включая новые кейсы `K1–K11` и `S1–S5`).
- [ ] `npm run build` succeeds → `dist/` + `dist/server/server.js`.
- [ ] `npm run docs:check` — зелёный.
- [ ] Dev-smoke: `/api/chart?ticker=SYN:XAU_BRENT&tf=D`, `/api/chart?ticker=SYN:ZCYC_10Y2Y&tf=D`, `/api/market/ratios` отвечают `200`; `SELECT COUNT(*) FROM chart_candles_daily WHERE ticker LIKE 'SYN:%' = 0` (`TD-49`).
- [ ] Все новые и изменённые файлы < 300 строк, функции < 80 строк; watch-list не тронут.
- [ ] `as any` / `@ts-ignore` / `v-html` / `alert()` / `confirm()` / тихие `.catch(() => {})` = 0; новых npm-зависимостей = 0.
- [ ] 3 раздельных коммита (`1A`, `1B`, `1C`) с поимённым `git add`.
- [ ] Ручной браузерный смок (тёмная и светлая темы + `390px`) по всем 4 тикерам и карточке «Макро-рацио».
- [ ] Отчёт кодера завершается проверенными числами и списком пропущенного / оставшихся рисков.
