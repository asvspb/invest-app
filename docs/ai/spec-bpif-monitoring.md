# ТЗ: Мониторинг БПИФ (Вариант 1 — апгрейд «Рейтинг → Фонды (БПИФ)»)

> **Статус:** ТЗ готово к реализации · **Дата:** 2026-12-18 · **База:** `HEAD ef828ad` (133 файла / 1250 тестов)
> **Зависимости:** `0` новых npm-пакетов, `0` миграций SQLite (переиспользуется `market_history_daily` + серверный RAM-кеш с `inFlight`-дедупом и `stale`-фолбэком)
> **Утверждено владельцем (2026-12-18):** Вариант 1 — апгрейд вкладки «Рейтинг → Фонды (БПИФ)»: категории фондов, живой **`iNAV`** + **премия/дисконт %**, фактическая доходность **1М / 3М / 1Г** (+ годовая для ФДМ), **отставание от бенчмарка (Tracking Difference 1Г, п.п.)** и **бейджи аномалий** (`премия/дисконт к iNAV`, `широкий спред`, `сильное отставание`).
> **Разбиение:** 2 атомарных коммита — **Коммит A** (чистое ядро `screener-bpif.ts` + серверный загрузчик `screener-bpif-iss.ts` + расширение `/api/screener?group=funds` + TDD-тесты) и **Коммит B** (UI: `BpifFilterBar.vue` + `BpifMonitorTable.vue` + подключение в `ScreenerView.vue`).

---

## 0. Шаг 0 кодера (ОБЯЗАТЕЛЕН до первой правки)

Контейнер архитектора отстаёт от локального `HEAD ef828ad` (скринер отсутствует в контейнере). До первой правки выполни локально:

```bash
git status --short && git log -5 --oneline
wc -l src/shared/screener-types.ts src/shared/screener-funds-gold.ts \
      server/screener-iss.ts server/screener-routes.ts server/market-history.ts \
      src/app/components/ScreenerView.vue src/app/components/ScreenerTable.vue \
      src/app/components/useScreener.ts src/styles/screener.css
```

Проверь точные имена типов (`ScreenerRow`, `ScreenerResponse`, `ScreenerGroup`), путь хелпера получения текущих курсов ЦБ на сервере (например, `getCbrRates` / `/api/cbr-rates` в `server/server.ts` или `server/cbr-parse.ts`) и кеша `loadCached` в `server/screener-iss.ts`.

Проверь, есть ли в `ScreenerView.vue` / `ScreenerTable.vue` переход по тикеру на вкладку «График» — переиспользуй существующий механизм (§6.7 AGENTS.md).

Проверь размеры `ScreenerView.vue`, `screener-types.ts`, `screener-routes.ts`, `screener.css` — ни один изменённый файл не должен приблизиться к 300 строкам (для БПИФ-таблицы и фильтров создаются отдельные компоненты `BpifMonitorTable.vue` и `BpifFilterBar.vue`, чтобы не раздувать `ScreenerTable.vue`).

Проверь, нет ли второго процесса `pnpm dev` (`ss -tlnp | grep 7777`) перед смоком.

## 1. Архитектурный разбор & Blast Radius

### Живая верификация MOEX ISS (проверено 2026-12-18)

Вселенная БПИФ на TQBR (`SECTYPE === "J"`): 124 торгуемых фонда (крупнейшие по обороту: `AKMM` 6,09 млрд ₽, `SBFR` 3,85 млрд ₽, `SBMM` 2,85 млрд ₽, `LQDT` 2,19 млрд ₽, `SECR` 1,79 млрд ₽, `SAFE` 1,35 млрд ₽, `BCSD` 0,69 млрд ₽, `AKFB` 0,60 млрд ₽).

Живой iNAV (`markets/index/securities.json`):

- **Ловушка #1 (нейминг Т-Капитал):** у УК «Т-Капитал» (`TPAY`, `TCNY`, `TMON`, `TGLD`, `TMOS`) слово iNAV стоит в конце `SHORTNAME` (`"TCNY iNAV руб"`, `"TGLDB iNAV"`), а не в начале → фильтровать строго по `/\biNAV\b/i.test(shortName)`, а не `/^iNAV/i`!
- **Ловушка #2 (валюта iNAV):** валютные фонды имеют iNAV в CNY/USD/EUR (`CNYM` → `CNYMM` [CNY], `SBCB` → `SBCBA` [USD] и `SBCBB` [RUB], `TCNY` → `TCNYA` [CNY] и `TCNYB` [RUB], `TGLD` → `TGLDA` [USD] и `TGLDB` [RUB]). Если не проверять `CURRENCYID`, для `CNYM` выходит ложная премия +1 136 %!

**Проверенное правило матчинга:** перебирать суффиксы `["B", "A", "M", "E", "O", "I", "R", ""]`, сначала брать кандидата с `CURRENCYID === "RUB" | "SUR"`, и только при его отсутствии — валютного кандидата с пересчётом через живой курс ЦБ (`inavVal × cbrRates[currencyId]`). Это дало 120 / 124 совпадений всего и 40 / 40 (100 %) по топ-40 ликвидным БПИФ:

- `LQDT` → `LQDTM` (2.1593 ₽, премия +0.13 %)
- `TPAY` → `TPAYA` (100.7899 ₽, дисконт −0.19 %)
- `TCNY` → `TCNYB` (13.045 ₽, премия +0.11 %)
- `CNYM` → `CNYMM` (11.416 CNY × 12.3969 = 141.523 ₽, дисконт −0.26 %)
- `SBCB` → `SBCBB` (1454.08 ₽, дисконт −0.87 %)
- `TMOS` → `TMOSA` (5.607 ₽, дисконт −0.12 %), `TGLD` → `TGLDB` (11.9395 ₽, дисконт −0.08 %).

**Ловушка #3 (битый неликвид):** у `PRIE` (оборот 0) цена 947 ₽ vs `PRIEA` = 3.82 (+24 690 %) → ставить sanity guard `Math.abs(premiumPct) <= 50` (иначе `inavRub: null`, `premiumPct: null`).

**Ловушка #4 (пятничный T+1 carry у ФДМ):** по пятницам все ликвидные ФДМ (`LQDT`, `SBMM`, `AKMM`, `BCSD`, `TMON`) торгуются с нормальной премией +0.10..+0.16 % (3 дня выходного РЕПО в T+1) → порог аномалии премии для ФДМ ставить `> 0.35 %` (не 0.10 %!), чтобы в пятницу не горели ложные алерты.

### Историческая доходность 1М / 3М / 1Г за ~9 запросов вместо 124

Вместо 124 потикерных запросов используем пакетные срезы доски по якорной дате:

```
GET /history/engines/stock/markets/shares/boards/{board}/securities.json?date=YYYY-MM-DD&iss.meta=off&limit=100&start={offset}&history.columns=SECID,CLOSE,LEGALCLOSEPRICE,WAPRICE
```

(~260 строк = 3 страницы).

**Ловушка #5 (миграция TQTF → TQBR в 2026 г. — КРИТИЧНО!):** на якорной дате 2025-12-18 (1Г назад) все БПИФ ещё торговались на доске `TQTF` (101 строка, 2 страницы), а на `TQBR` их закрытий нет! Поэтому для каждого якорного среза (−30д, −90д, −365д) грузим `TQBR`, а если среди БПИФ мало совпадений (< 50 %) — догружаем `TQTF` (`if (!map.has(secid))`), сдвигая дату назад до 7 дней при попадании на выходной/праздник.

**Ловушка #6 (единая дата EOD для Tracking Difference):** чтобы не было сдвига на 1 день между интрадей-ценой фонда и вчерашним закрытием бенчмарка, доходности 1М / 3М / 1Г и Tracking Difference считать строго EOD-к-EOD (`PREVPRICE` фонда vs EOD-закрытие на якорной дате; бенчмарк — последнее EOD-закрытие vs та же якорная дата). А iNAV премия/дисконт считается по живым интрадей `LAST` vs iNAV `CURRENTVALUE`!

Проверенные живые цифры 1Г (2025-12-18 → 2026-12-18):

- `RUSFARIND`: +15.49 % → `SBMM` (+15.43 %, TD −0.06 п.п.), `LQDT` (+15.33 %, TD −0.16 п.п.), `AKMM` (+14.98 %, TD −0.51 п.п.)!
- `MCFTR`: −11.02 % → `TMOS` (−13.31 %, TD −2.29 п.п.).
- `RGBITR`: +3.01 %; `RUCBITR1Y`: +13.93 %; `GLDRUB_TOM`: −9.60 %.

Переиспользование БД (AGENTS.md §6.7): `RUSFARIND`, `MCFTR`, `RGBITR`, `RUCBITR1Y` и gold уже лежат в SQLite `market_history_daily` (`server/market-history.ts`) → 0 лишних сетевых вызовов для 4 из 5 бенчмарков (для золота — 1 кешированный запрос к `GLDRUB_TOM` на `CETS` с фолбэком на `market_history_daily.gold`).

### Blast Radius и бюджеты строк (< 300 стр./файл, < 80 стр./ф-я)

| Коммит | Файл | Было | Цель | Роль |
|---|---|---|---|---|
| A | `src/shared/screener-bpif.ts` | новый | < 245 | Типы `BpifCategory`/`BpifRowMetrics`/`BpifAnomaly`/`BpifBenchmarkSummary`, `classifyBpifCategory`, `matchBpifInav`, `computePremiumPct`, `computeBpifReturn`, `computeAnnualizedReturn`, `computeTrackingDiffPp`, `detectBpifAnomalies`, `BPIF_UI_TEXT` |
| A | `src/shared/screener-types.ts` | сущ. | +12 | Опциональные поля `bpif?: BpifRowMetrics` в `ScreenerRow` и `bpifBenchmarks?: BpifBenchmarkSummary[]` в `ScreenerResponse` |
| A | `server/screener-bpif-iss.ts` | новый | < 235 | Загрузка iNAV (`markets/index`), якорные срезы 1М/3М/1Г (`TQBR` + фолбэк `TQTF`), бенчмарки из `market_history_daily` + `GLDRUB_TOM`, 1ч RAM-кеш + `inFlight` + `stale` |
| A | `server/screener-routes.ts` | сущ. | +18 | В ветке `group === "funds"` обогащать строки через `enrichFundsWithBpif(rows, refresh)` (graceful degradation при сбое) |
| A | `src/shared/__tests__/screener-bpif.test.ts` | новый | < 210 | TDD-тесты: категории, iNAV (RUB vs FX×ЦБ, Т-Капитал, PRIE >50%), доходность + защита от сплитов, годовая ФДМ, TD, аномалии (включая пятничный ФДМ +0.13%) |
| A | `server/__tests__/screener-bpif-iss.test.ts` | новый | < 160 | Тесты парсинга iNAV, фолбэка `TQBR → TQTF` на 1Г якоре, расчёта бенчмарков из SQLite, кеша и graceful degradation |
| B | `src/app/components/BpifFilterBar.vue` | новый | < 120 | Фильтр по 6 категориям с счётчиками, тумблер «Только с аномалиями», полоса ориентира-бенчмарка выбранной категории |
| B | `src/app/components/BpifMonitorTable.vue` | новый | < 225 | Таблица мониторинга БПИФ (сортировка, KPI-сводка из 4 карточек, iNAV, премия/дисконт, спред, оборот, 1М/3М/1Г, vs Бенчмарк, бейджи аномалий, переход на «График») |
| B | `src/app/components/ScreenerView.vue` | сущ. | +15 | В ветке `group === "funds"` рендерить `<BpifFilterBar>` + `<BpifMonitorTable>` вместо общей таблицы |
| B | `src/styles/screener.css` | сущ. | +45 | Компактные стили `.bpif-*` на CSS-токенах темы (если `screener.css > 240` стр. — вынести в `src/styles/bpif-monitor.css` + импорт в `src/main.ts`) |

**Что НЕ трогаем:** `ScreenerTable.vue`, `screener-bonds.ts`, `screener-equities-iss.ts`, `regime-signals.ts`, `server/market-history.ts`, `server/db.ts`, `BondCalculator.vue`, `useBondCalculator.ts` (289/300), `advisor-iis3-compare.ts` (299/300), `useChartDrawings.ts` (299/300).

## 2. Детальное ТЗ

### 2.1. Чистое ядро (`src/shared/screener-bpif.ts`, Коммит A)

Именованные константы (§6.4):

- `INAV_SUFFIXES = ["B", "A", "M", "E", "O", "I", "R", ""] as const`
- `INAV_MAX_ABS_PREMIUM_PCT = 50` (отсекает битый неликвид вроде PRIE +24690%)
- `SPLIT_RATIO_MIN = 0.2`, `SPLIT_RATIO_MAX = 5.0` (защита от ненормализованных сплитов за 1Г)
- `DAYS_1M = 30`, `DAYS_3M = 91`, `DAYS_1Y = 365`
- Пороги аномалий:
  - ФДМ (`money_market`): `FDM_PREMIUM_WARN_PCT = 0.35`, `FDM_PREMIUM_DANGER_PCT = 1.0`, `FDM_DISCOUNT_INFO_PCT = -0.5`, `FDM_SPREAD_WARN_PCT = 0.15`, `FDM_LAG_WARN_PP = -1.0`
  - Остальные категории: `OTHER_PREMIUM_WARN_PCT = 1.0`, `OTHER_PREMIUM_DANGER_PCT = 2.5`, `OTHER_DISCOUNT_INFO_PCT = -1.5`, `OTHER_SPREAD_WARN_PCT = 0.6`, `OTHER_LAG_WARN_PP = -2.5`
- `BPIF_UI_TEXT` (`as const`, §6.6) — все подписи категорий, колонок, бейджей аномалий, тултипов и KPI.

Категории и бенчмарки (`BpifCategory`):

| Код | Подпись | Бенчмарк (`benchmarkId`) | Подпись бенчмарка |
|---|---|---|---|
| `"money_market"` | ФДМ | `"RUSFARIND"` | RUSFAR |
| `"bonds"` | Облигации | `"RUCBITR1Y"` (или `"RGBITR"` для гособлигаций/ОФЗ) | Корп. обл. / ОФЗ RGBITR |
| `"equities"` | Акции | `"MCFTR"` | MCFTR |
| `"gold"` | Золото | `"GLDRUB_TOM"` | Золото MOEX |
| `"fx"` | Валютные | `null` | — |
| `"mixed"` | Прочие | `null` | — |

Типы:

```ts
export type BpifCategory = "money_market" | "bonds" | "equities" | "gold" | "fx" | "mixed";
export type BpifBenchmarkId = "RUSFARIND" | "MCFTR" | "RGBITR" | "RUCBITR1Y" | "GLDRUB_TOM";
export type BpifAnomalyKind = "premium_high" | "discount_deep" | "spread_wide" | "lag_high";

export interface BpifAnomaly {
  kind: BpifAnomalyKind;
  severity: "info" | "warn" | "danger";
  label: string;
  detail: string;
}

export interface BpifRowMetrics {
  category: BpifCategory;
  benchmarkId: BpifBenchmarkId | null;
  inavId: string | null;
  inavRub: number | null;
  inavCurrency: string | null;
  inavFxConverted: boolean;
  /** Премия (>0) или дисконт (<0) живой цены LAST к iNAV, %. */
  premiumPct: number | null;
  /** Спред стакана в % от цены (из BID/OFFER или SPREAD/price). */
  spreadPct: number | null;
  /** Доходность EOD-к-EOD за 1М / 3М / 1Г, %. */
  return1mPct: number | null;
  return3mPct: number | null;
  return1yPct: number | null;
  /** Аннуализированная доходность за 3М для ФДМ (null для прочих категорий). */
  annualized3mPct: number | null;
  /** Отставание/опережение фонда к бенчмарку за 1Г (fund1y - bench1y), п.п. */
  trackingDiff1yPp: number | null;
  anomalies: BpifAnomaly[];
}

export interface BpifBenchmarkSummary {
  id: BpifBenchmarkId;
  label: string;
  return1mPct: number | null;
  return3mPct: number | null;
  return1yPct: number | null;
  asOfDate: string | null;
}
```

Чистые функции (каждая < 65 строк):

- `classifyBpifCategory(secid, name): { category: BpifCategory; benchmarkId: BpifBenchmarkId | null }`:
  явные тикерные правила для топовых фондов с неочевидными названиями (`SECR`/`SAFE`/`SCLI`/`AMNR`/`CASH`/`OLIQ`/`LQDT`/`SBMM`/`AKMM`/`AKMP`/`BCSD`/`FMMM`/`TMON`/`PSMM` → `money_market`; `CNYM`/`TCNY`/`SBCB`/`AKMC`/`AKGP`/`TUSD`/`TEUR` → `fx`; `GOLD`/`TGLD`/`SBGD`/`AKGD` → `gold`; `SBLB`/`SBGB`/`RGBI` → `bonds` с `RGBITR`; `SBFR`/`AKFB`/`SBRB`/`OBLG`/`AKMB`/`TPAY`/`FLOW`/`AMFL`/`WFLO` → `bonds` с `RUCBITR1Y`; `TMOS`/`SBMX`/`EQMX`/`AKME`/`SBSC`/`TDIV` → `equities`; `STME`/`TRUR` → `mixed`).
  Regex-фолбэк по `name` (в строгом порядке: `золот|gold` → gold; `юан|валют|доллар|евро|cny|usd|eur|замещ` → fx; `денежн|ликвидн|сберегат|накопит|ежедневн.*проц` → money_market; `гособлиг|офз` → bonds/RGBITR; `облиг|флоатер|перем.*купон|доходн.*обл|пассивн.*доход` → bonds/RUCBITR1Y; `акци|индекс.*мосбирж|дивиденд|голуб.*фиш` → equities; иначе mixed).
- `matchBpifInav(secid, inavById, cbrRates) → { inavId, inavRub, inavCurrency, fxConverted } | null` (приоритет RUB/SUR, иначе `inavVal * cbrRates[curId]`).
- `computePremiumPct(priceRub, inavRub) → number | null` (с проверкой `Math.abs(pct) <= INAV_MAX_ABS_PREMIUM_PCT`).
- `computeBpifReturn(endPrice, startPrice) → number | null` (с проверкой `ratio >= 0.2 && ratio <= 5.0`).
- `computeAnnualizedReturn(periodReturnPct, days) → number | null` (`((1 + r/100)^(365/days) - 1) * 100`).
- `computeTrackingDiffPp(fund1y, bench1y) → number | null`.
- `detectBpifAnomalies(input) → BpifAnomaly[]` (строго по порогам выше; ФДМ с премией +0.13 % даёт `[]`!).

### 2.2. Сервер (`server/screener-bpif-iss.ts` + `server/screener-routes.ts`, Коммит A)

Константы:

- `ISS_INDEX_URL = "http://iss.moex.com/iss/engines/stock/markets/index/securities.json?iss.meta=off&securities.columns=SECID,SHORTNAME,CURRENCYID&marketdata.columns=SECID,CURRENTVALUE,LASTVALUE,TRADEDATE"`
- `ISS_SHARES_HIST = "http://iss.moex.com/iss/history/engines/stock/markets/shares/boards"`
- `ISS_GOLD_HIST = "http://iss.moex.com/iss/history/engines/currency/markets/selt/boards/CETS/securities/GLDRUB_TOM.json"`
- `BPIF_MONITOR_TTL_MS = 60 * 60 * 1000` (1 час для якорных срезов + бенчмарков)
- `BPIF_INAV_TTL_MS = 5 * 60 * 1000` (5 минут для живых iNAV, т.к. премия к СЧА — оперативная метрика!)
- `ANCHOR_MAX_SHIFT_DAYS = 7`
- `TQTF_FALLBACK_MIN_MATCH_RATIO = 0.5`

Алгоритм (разбить на функции < 65 строк):

1. `fetchLiveInavMap()` (кеш 5 мин + `inFlight` + stale fallback):
   - 1 запрос к `ISS_INDEX_URL` через `fetchWithTimeout`.
   - Фильтровать строки по `/\biNAV\b/i.test(shortName)`.
   - Собрать `Map<string, InavQuote>` (`value = CURRENTVALUE > 0 ? CURRENTVALUE : LASTVALUE`).
2. `fetchAnchorBoardPrices(targetDateIso, expectedBpifIds)` (кеш 1 час + `inFlight`):
   - Начиная с `targetDateIso`, сдвигаясь до −7 дней, запрашивать `TQBR` (`start = 0, 100, 200...` по `history.cursor.TOTAL`, макс. 6 страниц).
   - Для каждого тикера брать первое положительное из `CLOSE → LEGALCLOSEPRICE → WAPRICE`.
   - Критично (миграция `TQTF → TQBR`): посчитать, какая доля `expectedBpifIds` нашлась на `TQBR`. Если < 50 % — на ту же найденную торговую дату загрузить `TQTF` (обычно 2 страницы) и дозаполнить отсутствующие тикеры (`if (!map.has(secid))`)!
3. `loadBenchmarkSummaries(d1m, d3m, d1y)`:
   - Читать `market_history_daily` через `readHistoryRows()` для `RUSFARIND` (`money_market`), `MCFTR` (`index_equities`), `RGBITR` (`ofz_pd_ladder`), `RUCBITR1Y` (`corporate_bonds`) — для каждого взять последнюю точку `end` и ближайшую `<= anchorDate` (лаг `<= 14 дн.`) → `return1m/3m/1y`.
   - Для `GLDRUB_TOM`: 1 запрос к `ISS_GOLD_HIST` (`from = d1y - 7d`, последняя + якорные точки; при сбое — фолбэк на `market_history_daily.gold` с `console.warn`).
4. `enrichFundsWithBpif(rows, refresh)`:
   - Запускает `Promise.allSettled([fetchLiveInavMap, loadCbrRates, loadAnchorsAndBenchmarks])` — при частичном сбое логирует `console.warn` и отдаёт доступные метрики (никогда не роняет `/api/screener?group=funds`!).
   - Для каждой строки `row`:
     - `livePrice` (`LAST` или `price`), `eodPrice` (`PREVPRICE` или `livePrice` на выходных).
     - Вычисляет `BpifRowMetrics` чистыми функциями из `src/shared/screener-bpif.ts`.
   - Возвращает `{ rows: enrichedRows, bpifBenchmarks }`.

### 2.3. Клиент (`BpifFilterBar.vue`, `BpifMonitorTable.vue`, `ScreenerView.vue`, Коммит B)

`BpifFilterBar.vue` (< 120 строк, 0 onXxx-пропов):

- Кнопки-сегменты категорий (`.data-seg-group` / `.data-seg-btn`): `Все (N) | ФДМ (N) | Облигации (N) | Акции (N) | Золото (N) | Валютные (N) | Прочие (N)` (пустые категории с 0 фондов не показывать).
- Кнопка-тоггл `[Аномалии (N)]` — фильтрует только фонды с `bpif.anomalies.length > 0`.
- Информационная полоса бенчмарка: когда выбрана категория с бенчмарком (ФДМ, Облигации, Акции, Золото), показать `Ориентир {{ label }}: 1М {{ r1m }} · 3М {{ r3m }} · 1Г {{ r1y }}` (на дату `asOfDate`).

`BpifMonitorTable.vue` (< 225 строк, 0 onXxx-пропов):

- Компактная KPI-полоса (4 карточки над таблицей):
  - `БПИФ в выборке: N (с iNAV: M)`.
  - `С аномалиями: K` (подсветка при > 0).
  - `Медиана премии к iNAV: ±X,XX %`.
  - `Лидер 1Г (в выбранной категории): SECID (+X,XX %)`.
- Сортируемые колонки (по умолчанию: оборот по убыванию):
  - `Фонд` (`secid` + короткое название + бейдж категории + бейджи аномалий с `title`-расшифровкой)
  - `Цена, ₽`
  - `iNAV, ₽` (если `inavFxConverted`, компактный тег `{{ inavCurrency }}×ЦБ`)
  - `Премия` (`+0,13 %` / `−0,26 %`, классы `num-pos` / `num-neg` / `bpif-warn` / `bpif-danger`)
  - `Спред` (`0,01 %`)
  - `Оборот` (млн ₽)
  - `1М` / `3М` / `1Г` (при `category === "money_market"` под цифрой 3М или в тултипе — `~X,X % год.`)
  - `vs Бенчмарк` (1Г) (`−0,16 п.п.` с тултипом названия бенчмарка)
  - `Грейд` (`A / B / C / REJECT`) + кнопка графика по тикеру (переиспользуя существующую навигацию «Рейтинг → График», если есть).
- Текст-подсказка внизу таблицы: пояснение про EOD-базу доходностей, T+1 пятничную премию ФДМ и источник MOEX ISS iNAV.

## 3. Граничные случаи и защита архитектуры

- Пятница / выходные: у ФДМ в пятницу премия +0.10..+0.16 % — порог 0.35 % не даёт ложных алертов; в субботу/воскресенье `LAST = null` → берётся `PREVPRICE`, `VALTODAY = 0` сохраняет существующую защиту выходного дня в `screener-funds-gold.ts`.
- Валютные БПИФ (`CNYM`, `SBCB`, `TCNY`, `TGLD`): если у фонда есть рублёвый iNAV (`TCNYB`, `SBCBB`, `TGLDB`) — берётся напрямую; если только валютный (`CNYMM` в CNY) — пересчитывается через курс ЦБ с пометкой `CNY×ЦБ`; если курс ЦБ недоступен — `inavRub: null` (никаких ложных +1136 %!).
- Неликвид с битым iNAV (`PRIE` +24690 %) и сплиты: `|premiumPct| > 50` обнуляет `inavRub`/`premiumPct`; `ratio < 0.2 || ratio > 5.0` обнуляет доходность (показывается `—`, не мусор).
- Миграция `TQTF → TQBR`: на якорных датах до переноса БПИФ на `TQBR` автоматический фолбэк на `TQTF` обеспечивает заполненные 1Г-доходности.
- Отказ `markets/index` или якорного среза: вкладка «Фонды (БПИФ)» не падает — показывает базовый скринер с `—` в недоступных колонках и `console.warn` на сервере (без тихих `.catch(() => null)`).
- Инварианты AGENTS.md §6–§7: все файлы < 300 стр., функции < 80 стр., 0 `as any`/`@ts-ignore`/`v-html`/`alert()`/`onXxx`-пропов, все тексты в `BPIF_UI_TEXT`, таймауты на каждом `fetchWithTimeout`, цвета только из CSS-токенов.

## 4. Проверочные кейсы (TDD + ручной смок)

### 4.1. Юнит-тесты (СНАЧАЛА тесты, ПОТОМ код — AGENTS.md §5)

`src/shared/__tests__/screener-bpif.test.ts`:

1. `classifyBpifCategory`: `LQDT`/`SBMM`/`AKMM`/`BCSD`/`CASH` → `money_market`/`RUSFARIND`; `TMOS`/`SBMX`/`EQMX` → `equities`/`MCFTR`; `GOLD`/`TGLD`/`SBGD`/`AKGD` → `gold`/`GLDRUB_TOM`; `SBLB` → `bonds`/`RGBITR`; `SBFR`/`SBRB`/`TPAY` → `bonds`/`RUCBITR1Y`; `CNYM`/`TCNY`/`SBCB` → `fx`/`null`; `STME` → `mixed`/`null`.
2. `matchBpifInav`: Т-Капитал (`TCNY` → `TCNYB` [RUB] без FX); `CNYM` (`CNYMM` [CNY] = 11.416, `cbrRates.CNY = 12.3969` → 141.52 ₽, `fxConverted = true`; без курса ЦБ → `null`).
3. `computePremiumPct`: 2.162 vs 2.1593 → +0.13 %; `PRIE` (947 vs 3.82) → `null`.
4. `computeBpifReturn`: `LQDT` (2.1619 / 1.8745) → +15.33 %; сплит 10× (100 / 10) → `null`.
5. `computeAnnualizedReturn`: +3.49 % за 91 дн. → ~14.74 %.
6. `computeTrackingDiffPp`: `LQDT` +15.33 vs `RUSFARIND` +15.49 → −0.16 п.п.; `AKMM` +14.98 vs +15.49 → −0.51 п.п.
7. `detectBpifAnomalies`: ФДМ с пятничной премией +0.15 % → `[]`; ФДМ +0.50 % → warn, +1.20 % → danger; акции дисконт −2.0 % → info, `trackingDiff1yPp = −3.2` → `lag_high` (warn).

`server/__tests__/screener-bpif-iss.test.ts`:

8. Парсинг `markets/index`: ловит оба формата `"iNAV Альфа Золото"` и `"TCNY iNAV руб"`, игнорирует `IMOEX`.
9. Якорный срез 1Г: если `TQBR` дал 0 совпадений по БПИФ, подгружает `TQTF` и заполняет цены.
10. Graceful degradation: при ошибке `markets/index` возвращает строки с `inavRub: null` без исключения.

### 4.2. Ручной браузерный смок (Playwright / браузер, обе темы dark и light)

| # | Что проверить | Ожидаемый результат |
|---|---|---|
| С1 | `curl -s "localhost:7777/api/screener?group=funds"` | HTTP 200, >= 100 БПИФ с непустым `bpif.inavRub`, у `LQDT`/`SBMM`/`AKMM` заполнен `return1yPct` и `trackingDiff1yPp` (~−0.06..−0.5 п.п.), у `CNYM` адекватная премия |
| С2 | «Рейтинг → Фонды (БПИФ)», категории Все → ФДМ → Акции → Облигации → Золото → Валютные | В ФДМ — `AKMM`, `SBMM`, `LQDT`, `BCSD`, полоса Ориентир RUSFAR, годовые ~14–15 % и vs RUSFAR; в Золоте — `GOLD`/`SBGD`/`AKGD`/`TGLD` vs GLDRUB_TOM; в Акциях — `SBMX`/`EQMX`/`TMOS`/`AKME` vs MCFTR |
| С3 | Тумблер «Аномалии» + сортировка по Премия, 1Г, vs Бенчмарк, Оборот | Фильтр оставляет только фонды с аномалиями, сортировка в обе стороны (null всегда внизу) |
| С4 | Переключение всех 5 вкладок скринера + темы dark ↔ light | Остальные 4 вкладки без регрессий, обе темы без хардкода hex, консоль 0 ошибок |

## 5. Definition of Done (AGENTS.md §9)

- [ ] Шаг 0 выполнен, в отчёте приведены `wc -l` всех новых и изменённых файлов
- [ ] `pnpm typecheck` и `pnpm typecheck:node` — exit 0
- [ ] `pnpm test` — все тесты зелёные (TDD: сначала `screener-bpif.test.ts` на фронте и сервере)
- [ ] `pnpm docs:check` — exit 0 (при необходимости выполнить `pnpm docs:sync`)
- [ ] `pnpm build` — успешно
- [ ] Все изменённые/новые файлы < 300 строк, функции < 80 строк
- [ ] `grep -rn "as any\|@ts-ignore\|v-html\|alert(" src/ server/` → 0 новых попаданий; 0 `onXxx`-пропов; 0 тихих `.catch(() => null)`
- [ ] `curl` и браузерные смоки С1–С4 пройдены в обеих темах (dark и light), консоль 0 ошибок
- [ ] 2 поимённых коммита (A и B, без `git add -A`)
- [ ] Отчёт исполнителя заканчивается списком пропущенного и оставшихся рисков
