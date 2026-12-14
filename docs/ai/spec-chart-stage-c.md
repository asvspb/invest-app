# ТЗ-3 (Этап C): MOEX Total Return, историческая кривая RUONIA, кросс-секция 25 бумаг и Walk-Forward Тестера

- **Базовый срез:** `b59073e` (поверх Этапа A `2312db7`/`e4c96ae`/`1ba3724`, Этапа B `fe3bc1d`/`6561d9c`, `TD-54` `e364fd2`, `TD-55` `2d13ffd`; `TD-56` открыт и вне скоупа)
- **Связанные документы:** `docs/plan-chart-5axis-audit-remediation.md`, `docs/ai/spec-request-stage-c.md`, `docs/audit-gemini-carbon-2026-12-10.md`, `AGENTS.md`
- **Зависимости:** `0` новых npm-пакетов, `0` новых секретов
- **Разрешённые изменения бэкенда и SQLite:** точечные модули `server/chart-dividends.ts`, `server/ruonia.ts`, 2 новые таблицы (`CREATE TABLE IF NOT EXISTS`) в `server/chart-schema.ts`, 2 read-only GET-маршрута (`/api/chart/dividends`, `/api/ruonia`)
- **Строгие ограничения (`AGENTS.md §6–§7`):** каждый новый/изменённый файл `< 300` строк, каждая функция `< 80` строк, `0 as any` / `@ts-ignore` / `v-html` / `onXxx`-пропов / `alert()` / тихих `.catch(() => {})`, каждый внешний `fetch` через `fetchWithTimeout`, на ошибках апстрима строго `HTTP 503` (не `502`), `src/styles/chart-workspace.css` (398 стр.) **не трогать**, `git add` строго поимённый (WIP владельца не сметать).

---

## Шаг 0 кодера (ОБЯЗАТЕЛЬНО до первой правки кода)

1. Сверить локальный `HEAD` (`git log -10 --oneline`) и `wc -l` всех целевых файлов (на `b59073e`: `chart-backtest-types.ts` 136, `chart-backtest.ts` 262, `chart-backtest-metrics.ts` 166, `useChartBacktest.ts` 112, `ChartBacktestDrawer.vue` 146, `server/chart-moex.ts` 162, `server/chartRoutes.ts` 106, `server/db.ts` 85, `server/chart-schema.ts`, `src/shared/portfolio-walkforward.ts` 276).
2. **Критическая живая проверка сплитов перед C1:** выполнить запрос к локальной SQLite `chart_candles_daily` (или живому `iss.moex.com`) по `GMKN`, `TRNFP`, `VTBR` на датах сплитов/консолидаций (`2024-04-08`, `2024-02-21`, `2024-07-15`) и сравнить `close[split-1]` vs `open[split]` + значения `value` в `dividends.json` до и после даты сплита.
   - Зафиксировать в отчёте C1 фактическое состояние: отдаёт ли ISS уже скорректированную историю свечей/дивидендов или сырую с разрывом в `100×` / `5000×`.
   - Записи в `MOEX_KNOWN_SPLITS` включать **только** для тикеров, где в `chart_candles_daily` реально присутствует скачок цены (иначе двойная корректировка сломает ряд!).
3. **Проверка глубины корзины перед C3:** проверить наличие и число торговых баров по всем 25 тикерам `MOEX_CROSS_SECTION_UNIVERSE` на живом `iss.moex.com` / локальном кеше `chart_candles_daily`; бумаги с `< 1 000` баров либо с флагом `unadjustedSplitWarning` попадают в `excluded` с явной причиной (без подгонки списка под доходность!).

---

## §1. Архитектурные решения (ответы на вопросы 1–16 из `spec-request-stage-c.md §3`)

### A. MOEX Total Return (дивиденды и сплиты)

| # | Вопрос | Утверждённое решение |
|---|---|---|
| **1** | Где действует Total Return? | **Только в Тестере стратегий «Графика»** (и в его C3 кросс-секции / C4 WFO) для акций `TQBR` (`isTqbrTicker`). **Сырые свечи графика** (`useChartRender.ts`, рисунки, уровни цен) и `chart_candles_daily` **не трогать** — на графике всегда реальные исторические цены. Калькуляторы и «Портфель» не трогать (`MCFTR` и `portfolio_events` уже учитывают TR). В шапке настроек Тестера добавить тумблер `Режим цен: Total Return (с дивидендами)` (дефолт `true` для акций `TQBR`, скрыт/неактивен для FX/крипты/индексов), позволяющий в 1 клик сравнить Price vs TR. |
| **2** | Метод корректировки и НДФЛ | **Мультипликативная обратная корректировка OHLC** (последний бар сохраняет текущую рыночную цену; бары строго до экс-даты умножаются на коэффициент `f_k = 1 - D_net / C_cum`, где `D_net = div * (1 - divTaxPct / 100)`). **Почему не виртуальный кэш-поток:** обратная корректировка OHLC одним чистым проходом решает сразу обе P0-находки аудита — (a) устраняет ложные срабатывания `Supertrend` / `Donchian` на дивидендных гэпах `7–15%`; (b) автоматически включает дивидендную доходность и в стратегию (на периодах удержания), и в `B&H TR` — без раздувания 262-строчного `chart-backtest.ts`. **Каузальное правило экс-даты:** на MOEX режим торгов сменился с `T+2` на `T+1` **`2023-07-31`**: для `registryCloseDate >= "2023-07-31"` → `exIdx` = первый торговый бар `>= registryCloseDate`, `cumIdx = exIdx - 1`; для `registryCloseDate < "2023-07-31"` → `exIdx` = торговый бар на 1 индекс **раньше** первого бара `>= registryCloseDate` (`cumIdx = exIdx - 1`, т. к. при `T+2` последняя покупка под дивиденд за 2 торговых дня до отсечки, гэп — за 1 торговый день до отсечки). **Валюта:** применять строго дивиденды с `currency ∈ { "SUR", "RUB" }`; валютные дивиденды (`USD`/`EUR`) пропускать с счётчиком `skippedForeignDivCount` (никогда не вычитать доллары из рублей). **НДФЛ (`divTaxPct`):** настройка в `BacktestConfig`, **дефолт `13`** (согласовано с `RATE_13` в `src/shared/tax.ts`), быстрые пресеты **`0%` (Gross / ИИС-3 / сверка с MCFTR) · `13%` · `15%`**. В дисклеймере Тестера зафиксировать оговорку для шортов (`allowShort` по умолчанию `false`): в шорте инвестор платит `100%` валового дивиденда, при `allowShort: true` обратная корректировка с `divTaxPct > 0` слегка оптимистична. |
| **3** | Сплиты и консолидации | У MOEX ISS нет структурированного эндпоинта сплитов. Двойная защита в `src/shared/chart-total-return.ts`: (1) **детерминированная таблица `MOEX_KNOWN_SPLITS`** (кандидаты для проверки в Шаге 0: `GMKN` `2024-04-08` `factor=100`, `TRNFP` `2024-02-21` `factor=100`, `VTBR` `2024-07-15` `factor=1/5000`; включать только те, где в Шаге 0 подтверждён реальный скачок в `chart_candles_daily`!) — нормализация сплита применяется к pre-split свечам **и** к pre-split дивидендам *до* дивидендной корректировки (делим цены и объём-инверсно, чтобы шкала дивиденда совпадала со шкалой свечи); (2) **автодетектор несклеенных сплитов**: если на любом баре `|ln(open[i] / close[i-1])| > ln(4)` и эта дата не покрыта `MOEX_KNOWN_SPLITS` (и не объясняется дивидендом) → выставлять `unadjustedSplitWarning: true` + `unadjustedSplitDates: string[]` в метаданных TR и показывать жёлтое предупреждение в UI (а в C3 исключать такую бумагу из корзины). |
| **4** | Где хранить сырые цены vs TR? | Сырые свечи остаются нетронутыми в `chart_candles_daily`. Для дивидендов — новая таблица `chart_dividends` в `server/chart-schema.ts` (TTL 24 ч, переиспользуем тот же ISS-эндпоинт `/securities/{secid}/dividends.json?iss.meta=off`, что и `server/sandbox-iss.ts`). Пересчёт TR выполняется **на лету в чистом TS** (`applyTotalReturn`, `O(n)` < 0.2 мс на 3 000 баров) — переключение тумблера `TR` и `divTaxPct` в UI мгновенное, без повторных HTTP-запросов. |
| **5** | Глубина и поведение для недивидендных бумаг | Один запрос `/securities/{secid}/dividends.json?iss.meta=off` возвращает всю доступную историю дивидендов MOEX за 1 обращение (пагинация не требуется). Для не-`TQBR` тикеров (`IMOEX`, `RGBI`, `xauusd`, `btc.v`, `USDRUB.CETS` и др.) и акций без дивидендов возвращать `{ ticker, supported: false | true, dividends: [], stale: false }` со статусом `HTTP 200`; `applyTotalReturn` на пустом массиве дивидендов возвращает исходные свечи (`TR === Price`, без падения). |

### B. Историческая кривая RUONIA

| # | Вопрос | Утверждённое решение |
|---|---|---|
| **6** | Источник и хранение RUONIA | **Официальный HTML ЦБ РФ (проверено вживую):** `https://www.cbr.ru/hd_base/ruonia/dynamics/?UniDbQuery.Posted=True&UniDbQuery.From={DD.MM.YYYY}&UniDbQuery.To={DD.MM.YYYY}` (4 170 дневных точек `11.01.2010..10.12.2026`, `<table class="data">`, строки от новых к старым, десятичная запятая, без ключей и пагинации). **Хранение:** отдельная таблица **`ruonia_daily(rate_date TEXT PRIMARY KEY, rate_pct REAL NOT NULL, fetched_at TEXT NOT NULL)`** в `server/chart-schema.ts` — **не смешивать** с `market_history_daily` (там хранятся цены активов `StoredSeriesId`, а RUONIA — годовая процентная ставка). Инкрементальное обновление с 7-дневным перекрытием хвоста (перехватывает уточнения ЦБ), TTL 12 ч, фоновый прогрев после старта сервера (`setTimeout` с задержкой, не блокируя `listen`), `GET /api/ruonia[?from=YYYY-MM-DD&refresh=true]`. **Неторговые/выходные дни:** строгий каузальный **LOCF** (последняя известная ставка с `rate_date <= d`, никакого `forward-looking`). Даты раньше `2010-01-11`: fallback на `0%` (или ручной `cashYieldPct`), в метаданных метрик — `ruoniaCoveragePct`. |
| **7** | Роль RUONIA в системе | **(a) Безрисковая ставка `rf` в Тестере стратегий:** переменная дневная ставка `rfStep[i] = (1 + ruonia(d_{i-1}) / 100)^(Δdays / 365.25) - 1` для `Sharpe`, `Sortino`, `DSR` и `Exposure-Matched B&H` (при наличии RUONIA; для не-RUB тикеров FX/крипты — режим `fixed` `0%` по умолчанию с явной подписью, что RUONIA — рублёвая ставка). **(b) Доходность кэша вне позиции:** в `BacktestConfig` добавить `cashYieldMode: "fixed" | "ruonia"` (**дефолт `"fixed"` с `cashYieldPct = 0`** ради обратной совместимости и «чистой альфы»); в UI Тестера рядом с быстрыми пресетами `0% · 8% · 14%` добавить кнопку **`RUONIA`**. **(c) Портфель / гейты / `μ`:** **ВНЕ СКОУПА** — портфель продолжает использовать `RUSFARIND` (реальная доходность фонда денежного рынка с учётом TER, уже согласовано в v2.4). |

### C. Кросс-секционная валидация (20–30 бумаг)

| # | Вопрос | Утверждённое решение |
|---|---|---|
| **8** | Состав корзины | Фиксированный воспроизводимый список **`MOEX_CROSS_SECTION_UNIVERSE` (25 ликвидных `TQBR`-бумаг, срез `2026-12-14`)**, покрывающий все основные сектора индекса без ручной подгонки под доходность: **Финансы (4):** `SBER`, `VTBR`, `BSPB`, `MOEX`; **Нефть и газ (6):** `LKOH`, `GAZP`, `ROSN`, `NVTK`, `TATN`, `SNGS`; **Металлы и добыча (6):** `GMKN`, `NLMK`, `CHMF`, `MAGN`, `PLZL`, `ALRS`; **Химия (2):** `PHOR`, `AKRN`; **Ритейл и потребсектор (2):** `MGNT`, `LENT`; **Электроэнергетика (2):** `IRAO`, `HYDR`; **Телеком и транспорт (3):** `MTSS`, `RTKM`, `AFLT`. *(Примечание: `T`, `X5`, `YDEX` не берём в основной список из-за редомициляционных разрывов/короткой новой истории; при `< 1 000` баров (~4 года) или флаге `unadjustedSplitWarning` любая бумага из списка автоматически уходит в `excluded` с причиной.)* В отчёте обязательно фиксировать оговорку **survivorship bias** (включены ныне торгующиеся голубые фишки; делистингованные/переехавшие бумаги отсутствуют в `TQBR`). |
| **9** | Метрики, режимы и диагностические критерии | Прогон дефолтного `DEFAULT_BACKTEST_CONFIG` на `D` в **2 обязательных режимах**: (1) **`TR Net 13% + RUONIA`** (основной реалистичный бенчмарк: `useTotalReturn: true`, `divTaxPct: 13`, `cashYieldMode: "ruonia"`); (2) **`TR Gross 0% + Fixed 0%`** (чистая сигнальная альфа без вклада кэша и налогов). **Агрегаты корзины:** медиана + IQR (`Q25–Q75`) по `Net %`, `CAGR`, `B&H TR %`, `Exposure-Matched %`, `Sharpe`, `Sortino`, `Max DD`, `MAR`, `Exposure %`, `Trades`; доли бумаг (hit-rates): `Net > B&H TR`, `Net > Exposure-Matched`, `Sharpe > 0`, `|DD| < 0.6 * |B&H DD|`, `OOS Net > 0` (среди бумаг с `oosTrades >= 10`); плюс справка по `MCFTR` на общем пересечении дат. **Диагностические пороги (НЕ тюнить стратегию под них!):** `Сильная альфа` — `median Sharpe > 0.3` и hit-rate против `Exposure-Matched ≥ 60%`; `Риск-редуктор` — `median |DD| ≤ 0.5 × median |B&H DD|` и `median Sharpe > 0`; иначе `Нет статистического преимущества` (сигнал к пересмотру модели до разморозки Этапа 4). |
| **10** | Поверхность | Чистое расчётное ядро `src/shared/chart-cross-section.ts` + юнит-тесты Vitest + CLI-раннер `scripts/backtest-cross-section.ts` (принимает `--db <path>`, read-only по локальной БД с опциональным `--fetch` для докачки недостающих баров/дивидендов в указанную БД) + коммиченный Markdown-отчёт `docs/reports/pro-5axis-cross-section-2026-12-14.md`. **Никаких тяжёлых UI-вкладок и блокирующих HTTP-маршрутов** (`AGENTS.md §6.7`). |

### D. Walk-Forward (WFO) и DSR

| # | Вопрос | Утверждённое решение |
|---|---|---|
| **11** | Скоуп WFO | **Только WFO Тестера стратегий «Графика»** (`src/shared/chart-walkforward.ts` + CLI `scripts/backtest-walkforward.ts`). Портфельный WFO (`server/walkforward-routes.ts` + `src/shared/portfolio-walkforward.ts`) на `b59073e` **уже закрывает `HIGH-1` и `MEDIUM-5`** — его логику не трогаем (только убедиться, что `sampleMoments` экспортируется для переиспользования рядом с `deflatedSharpeRatio`). |
| **12** | Дизайн окон и сетки | Скользящие окна на `D`: **`train = 756` баров (~3 года) / `test = 252` баров (~1 год) / `step = 252`** (минимум истории `1 008` баров; короче → `{ insufficientHistory: true, windows: [] }`). **2 обязательных режима:** (1) **`Fixed-default Rolling OOS`** — дефолтный `DEFAULT_BACKTEST_CONFIG` на каждом годовом `test`-окне (показывает стабильность по годам без оптимизации); (2) **`A priori 6-profile WFO`** — фиксированная малая сетка из `N_trials = 6` профилей: `{ entryMode: "donchian55" | "supertrend" } × { exitMode: "supertrend" | "donchian20" | "combo" }` (все остальные параметры фиксированы по умолчанию — **никакого брутфорса порогов**). Выбор лучшего профиля на `train` — по `excess Sharpe` относительно RUONIA; если на `train` ни один профиль не набрал `tradesCount >= 3`, падаем в `DEFAULT_BACKTEST_CONFIG`. **Строгий zero-leakage:** для `test`-окна `[testStart, testEnd)` в `runBacktest` подаётся срез `candles[0..testEnd)` с явным параметром **`activeFromDate = candles[testStart].date`** (предшествующие бары используются *только* для прогрева индикаторов `SMA200/ATR/Supertrend`, капитал на `testStart` стартует с `1.0` в кэше, открытая позиция из `train` на `test` не переносится, в конце `test`-окна позиция закрывается mark-to-market по `close[testEnd - 1]`). OOS-кривая склеивается мультипликативно по всем `test`-окнам. |
| **13** | Метрики WFO | Склеенный OOS: `netPct`, `cagrPct`, `maxDrawdownPct`, `sharpe` (vs RUONIA), `sortino`, `mar`, `oosTradesTotal`, `profitableWindowsPct`, **`deflatedSharpeRatio (DSR)` с фактическими `skew` и `kurt` склеенного ряда `excessReturns`** (переиспользуем `deflatedSharpeRatio` + `sampleMoments` из `src/shared/portfolio-walkforward.ts`, `nTrials = 6` для WFO-режима и `nTrials = 1` для Fixed-default), плюс явная строка дельты **`WFO-adaptive vs Fixed-default OOS`** (диагностика переобучения). |

### E. Процесс, бэкенд/SQLite и разбиение на подэтапы

| # | Вопрос | Утверждённое решение |
|---|---|---|
| **14** | Разрешение на `server/*` и SQLite | **Да, точечно разрешено** (см. §2): 2 таблицы `CREATE TABLE IF NOT EXISTS` в `server/chart-schema.ts` (`chart_dividends`, `ruonia_daily`), 2 модуля `server/chart-dividends.ts` и `server/ruonia.ts`, 2 GET-роута в `server/chartRoutes.ts`. Никаких миграционных фреймворков, никаких write-операций от клиента. |
| **15** | Разбиение на коммиты | **4 последовательных независимых подэтапа (4 коммита):** **C1** (MOEX Total Return) → **C2** (RUONIA) → **C3** (Кросс-секция 25 бумаг) → **C4** (WFO Тестера + DSR). Каждый коммит проходит полный цикл гейтов (`typecheck` ×2, `npm test`, `npm run build`) самостоятельно. |
| **16** | Ограничения и гигиена | Файл `< 300` стр., функция `< 80` стр.; `src/styles/chart-workspace.css` не трогать; `.vue` без нетривиальной математики и позиционных кортежей (из-за слепого пятна TS 7 / `vue-shim.d.ts`); CLI-скрипты обязаны принимать `--db <path>` (`INC-002`); `git add` строго поимённый. |

---

## §2. План реализации по подэтапам (C1 → C4) и бюджеты строк

### Подэтап C1 — MOEX Total Return (дивиденды + сплиты + Тестер)

**Затрагиваемые файлы и бюджеты:**

| Файл | Было (`b59073e`) | План | Роль |
|---|---:|---:|---|
| `server/chart-schema.ts` | ~55 | ≤ 85 | Таблица `chart_dividends` (`CREATE TABLE IF NOT EXISTS`) |
| `server/chart-dividends.ts` *(новый)* | 0 | ≤ 150 | Загрузка `/securities/{secid}/dividends.json?iss.meta=off`, SQLite TTL 24 ч, stale-fallback, фильтр `isTqbrTicker` |
| `server/chartRoutes.ts` | 106 | ≤ 140 | `GET /api/chart/dividends?ticker=...[&refresh=true]` (`HTTP 503` на ошибке апстрима) |
| `src/shared/chart-total-return.ts` *(новый)* | 0 | ≤ 190 | `applyTotalReturn`, `MOEX_KNOWN_SPLITS`, `detectUnadjustedSplits`, правило ex-date `T+2 / T+1`, типы `DividendRecord` / `TotalReturnMeta` |
| `src/shared/chart-backtest-types.ts` | 136 | ≤ 165 | Поля `useTotalReturn`, `divTaxPct` в `BacktestConfig`; `totalReturnMeta` в `BacktestResult` |
| `src/shared/chart-backtest.ts` | 262 | ≤ 280 | Опциональный `dividends?: DividendRecord[]` в `runBacktest`, вызов `applyTotalReturn` до расчёта индикаторов/B&H (при приближении к 280 — вынести чистый хелпер прогрева/кэша в `C2`) |
| `src/app/components/useChartBacktest.ts` | 112 | ≤ 155 | Ленивая подгрузка `/api/chart/dividends` (RAM-кеш + `AbortController` + отмена устаревших запросов при смене тикера) |
| `src/app/components/ChartBacktestDrawer.vue` | 146 | ≤ 200 | Тумблер `Total Return`, пресеты НДФЛ `0% / 13% / 15%`, бейдж числа учтённых дивидендов и предупреждение `unadjustedSplitWarning` *(если превысит 210 стр. — вынести настройки в `ChartBacktestSettings.vue` ≤ 140 стр.)* |
| `src/shared/__tests__/chart-total-return.test.ts` *(новый)* | 0 | ≤ 220 | Обязательные тесты C1 |
| `server/__tests__/chart-dividends.test.ts` *(новый)* | 0 | ≤ 120 | Парсер ISS `dividends.json`, кеш/TTL, `503` при ошибке |

**SQLite DDL (`server/chart-schema.ts`):**
```sql
CREATE TABLE IF NOT EXISTS chart_dividends (
  secid TEXT NOT NULL,
  registry_close_date TEXT NOT NULL,
  value REAL NOT NULL,
  currency TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (secid, registry_close_date, currency)
);
```
CREATE INDEX IF NOT EXISTS idx_chart_dividends_secid ON chart_dividends(secid);
```
**Контракт API (GET /api/chart/dividends):
Query: ticker (обязателен; валидация по существующему формату тикера), refresh=true (опц.).
Для не-TQBR тикеров: 200 { ticker, supported: false, dividends: [], stale: false }.
Для TQBR:
```
interface ChartDividendsResponse {
  ticker: string;
  supported: boolean;
  dividends: { registryCloseDate: string; value: number; currency: string }[];
  stale: boolean;
}
```
При сбое ISS и наличии данных в chart_dividends → 200 с stale: true; при пустом кеше и сбое ISS → 503 { error }. Запрос через fetchWithTimeout + isHostCoolingDown("iss.moex.com").
Алгоритм applyTotalReturn(candles, dividends, opts) (псевдокод):
```
1. Проверить вход: если !opts.enabled или candles.length < 2 → вернуть копию + meta (appliedCount = 0).
2. Фаза 1 — Сплиты (из MOEX_KNOWN_SPLITS[secid], только подтверждённые в Шаге 0):
   Для каждого split { exDate, factor } (factor > 1 для дробления, e.g. 100; factor < 1 для консолидации, e.g. 1/5000):
     - Для всех свечей с date < exDate: open/high/low/close /= factor; volume *= factor.
     - Для всех дивидендов с registryCloseDate < exDate: value /= factor.
3. Фаза 2 — Автодетектор несклеенных сплитов:
   Пройти i = 1..n-1: если prevClose > 0 && open > 0 && |ln(open / prevClose)| > ln(4)
   и дата не в MOEX_KNOWN_SPLITS[secid] → добавить candles[i].date в unadjustedSplitDates.
4. Фаза 3 — Дивидендная обратная корректировка:
   Отсортировать дивиденды по registryCloseDate возрастанию; объединить выплаты с одной датой (суммировать value).
   Отфильтровать currency ∈ {"SUR", "RUB"} (остальные → skippedForeignDivCount++).
   Для каждого дивиденда найти exIdx:
     firstGe = binarySearchFirst(candles, c => c.date >= div.registryCloseDate)
     если firstGe === -1 → пропустить (выплата после последнего бара).
     exIdx = div.registryCloseDate >= "2023-07-31" ? firstGe : firstGe - 1
     если exIdx <= 0 → пропустить (выплата до или на первом баре).
     cumClose = adjusted[exIdx - 1].close
     netDiv = div.value * (1 - clamp(divTaxPct, 0, 50) / 100)
     если netDiv <= 0 или netDiv >= cumClose * 0.95 → skippedInvalidCount++; continue.
     factor = (cumClose - netDiv) / cumClose
     Накопить мультипликатор mult[exIdx - 1] *= factor (или один обратный проход справа налево O(n)!).
   Обратный проход i = n-1..0:
     runningMult = 1; на каждом i применить runningMult к O/H/L/C, затем умножить runningMult *= barFactor[i].
   Инвариант: последний бар adjusted[n-1] === raw[n-1] (до точности float).
```
**Важно про агрегацию W/M/Y:** если пользователь запускает Тестер на W/M/Y, applyTotalReturn на W/M/Y работает корректно, только если cumClose — закрытие бара до бакета экс-даты. Для максимальной точности на D данные подаются напрямую, а для W/M/Y firstGe ищет первый бакет с bucketEnd(bar.date, tf) >= div.registryCloseDate (либо документировать, что точный TR-режим рассчитан на D, и при tf !== "D" применять ту же обратную корректировку по бакету экс-даты с тестом на W).
Подэтап C2 — Историческая кривая RUONIA (ЦБ РФ → SQLite → Тестер)
Затрагиваемые файлы и бюджеты:
Файл	Было (b59073e)	План	Роль
server/chart-schema.ts	≤ 85	≤ 105	Таблица ruonia_daily
server/ruonia.ts (новый)	0	≤ 170	Парсер HTML cbr.ru/hd_base/ruonia/dynamics/, инкрементальная догрузка (overlap 7 дн.), TTL 12 ч, stale-fallback, фоновый прогрев
server/chartRoutes.ts	≤ 140	≤ 165	GET /api/ruonia[?from=YYYY-MM-DD&refresh=true] (HTTP 503 на ошибке)
server/server.ts	~180	≤ 190	Запуск отложенного фонового прогрева scheduleRuoniaWarmup(db) (не блокируя старт)
src/shared/ruonia-curve.ts (новый)	0	≤ 110	Чистый каузальный LOCF-лукап (buildRuoniaLookup, stepRiskFreeReturn(prevDate, currDate, lookup)), расчёт ruoniaCoveragePct
src/shared/chart-backtest-types.ts	≤ 165	≤ 185	`cashYieldMode: "fixed"
src/shared/chart-backtest-metrics.ts	166	≤ 225	Переменный дневной rfStep[i] в Sharpe/Sortino (обратная совместимость: если rfSeries не передан → прежний скаляр cashYieldPct)
src/shared/chart-backtest.ts	≤ 280	≤ 265	Передача ruonia?: RuoniaPoint[] в runBacktest, переменная ставка кэша при cashYieldMode === "ruonia" и в Exposure-Matched B&H; вынести хелпер chart-backtest-cash.ts (≤ 90 стр.) чтобы не упираться в 300 строк
src/app/components/useChartBacktest.ts	≤ 155	≤ 195	Однократная ленивая загрузка /api/ruonia при открытии Тестера (модульный кеш + in-flight дедуп + AbortController)
src/app/components/ChartBacktestDrawer.vue	≤ 200	≤ 235	Кнопка-пресет RUONIA рядом с 0% / 8% / 14%, подсказка «рублёвая ставка» на не-RUB тикерах
src/shared/__tests__/ruonia-curve.test.ts (новый)	0	≤ 140	Тесты LOCF, Δdays / 365.25, pre-2010 fallback, переменный Sharpe/Exposure-Matched
server/__tests__/ruonia.test.ts (новый)	0	≤ 120	Парсинг реального фрагмента HTML ЦБ РФ, запятые, перевёрнутый порядок дат, защита от пустой таблицы
SQLite DDL (server/chart-schema.ts):
```
CREATE TABLE IF NOT EXISTS ruonia_daily (
  rate_date TEXT PRIMARY KEY,
  rate_pct REAL NOT NULL,
```
  fetched_at TEXT NOT NULL
);
```
Парсер ЦБ РФ (server/ruonia.ts):
URL: https://www.cbr.ru/hd_base/ruonia/dynamics/?UniDbQuery.Posted=True&UniDbQuery.From={DD.MM.YYYY}&UniDbQuery.To={DD.MM.YYYY} (стартовая дата при пустой таблице: 01.01.2010).
Парсинг без внешних библиотек: извлечь строки <tr> внутри <table class="data">, в каждой строке первые 2 ячейки <td>DD.MM.YYYY</td> и <td ...>14,08</td> → валидация ^\d{2}\.\d{2}\.\d{4}$, перевод в YYYY-MM-DD, Number(raw.replace(",", ".")), проверка Number.isFinite(v) && v >= 0 && v <= 100.
Защита от тихой порчи кеша: если распарсено 0 валидных строк — бросать ошибку, не перезаписывать SQLite; отдавать кеш со stale: true или HTTP 503 если кеш пуст.
Ответ GET /api/ruonia: { points: { date: string; ratePct: number }[], stale: boolean, fetchedAt: string | null } (отсортировано по date по возрастанию!).
Формула переменного дневного начисления (src/shared/ruonia-curve.ts):
```
Для шага от prevDate к currDate (строго i > firstActiveIdx — сохраняем фикс 6561d9c!):
  ratePct = lookupLocf(prevDate)  // ставка, известная ДО наступления шага (zero look-ahead!)
  days = clamp(calendarDaysBetween(prevDate, currDate), 1, 30)
  stepReturn = (1 + ratePct / 100) ^ (days / 365.25) - 1
Exposure-Matched B&H при cashYieldMode === "ruonia" (или при переданной кривой RUONIA для RUB-активов): на шаге i доходность expMatchStep = exposure * bhStep + (1 - exposure) * rfStep[i].
В Sharpe / Sortino: excess[i] = eqRet[i] - rfStep[i], аннуализация mean(excess) / std(excess) * sqrt(barsPerYear) (для Sortino — downside deviation относительно 0 по ряду excess).
```
Подэтап C3 — Кросс-секционная валидация 25 бумаг MOEX
Затрагиваемые файлы и бюджеты:
Файл	План	Роль
src/shared/chart-cross-section.ts (новый)	≤ 240	MOEX_CROSS_SECTION_UNIVERSE (25 бумаг с секторами), runCrossSection, summarizeCrossSection (медиана, IQR Q25–Q75, hit-rates, диагностический вердикт)
scripts/backtest-cross-section.ts (новый)	≤ 220	CLI-раннер: --db <path> (дефолт data/invest.db, чтение в read-only по умолчанию; флаг --fetch для докачки недостающих тикеров/дивидендов/RUONIA в указанную БД), генерация Markdown-отчёта
src/shared/__tests__/chart-cross-section.test.ts (новый)	≤ 160	Тесты агрегации (медиана/IQR, исключение коротких/сплитовых рядов, детерминизм 2 режимов)
docs/reports/pro-5axis-cross-section-2026-12-14.md (новый)	отчёт	Зафиксированный живой прогон по 25 бумагам в 2 режимах + MCFTR + сектора + вердикт
Ключевые инварианты C3:
Включаются только тикеры с candles.length >= 1000 и !totalReturnMeta.unadjustedSplitWarning. Остальные попадают в excluded: { ticker, reason }[].
runCrossSection — 100% чистая функция (принимает Map<string, Candle[]> + Map<string, DividendRecord[]> + RuoniaPoint[]), не ходит в сеть и SQLite.
CLI при --fetch соблюдает вежливую паузу между запросами к iss.moex.com (300 мс, последовательно, без шторма соединений) и не запускает никаких деструктивных операций с БД.
Подэтап C4 — Walk-Forward (WFO) Тестера + DSR
Затрагиваемые файлы и бюджеты:
Файл	Было (b59073e)	План	Роль
src/shared/portfolio-walkforward.ts	276	≤ 278	Только экспорт sampleMoments (если ещё не экспортирован); логику не менять!
src/shared/chart-backtest-types.ts	≤ 185	≤ 195	Опциональный activeFromDate?: string в BacktestOptions (прогрев до activeFromDate, торговля и учёт equity строго с activeFromDate)
src/shared/chart-backtest.ts	≤ 265	≤ 278	Поддержка activeFromDate (сдвигаем firstActiveIdx = max(warmupBars, idxOf(activeFromDate)) — 5–8 строк, нулевое дублирование логики!)
src/shared/chart-walkforward.ts (новый)	0	≤ 250	WFO_DEFAULT_GRID (6 профилей), runChartWalkForward (режимы "fixed" и "grid"), склейка OOS, расчёт DSR через deflatedSharpeRatio + sampleMoments, сравнение adaptive vs fixed
scripts/backtest-walkforward.ts (новый)	0	≤ 190	CLI-раннер --db <path> по контрольным тикерам (SBER, LKOH, GAZP, ROSN, NVTK, TATN, IMOEX) + опционально --all по всей корзине C3
src/shared/__tests__/chart-walkforward.test.ts (новый)	0	≤ 180	Тесты zero-leakage (мутация хвоста после testStart не влияет на выбор профиля на train), склейка OOS, insufficientHistory, DSR
docs/reports/pro-5axis-walkforward-2026-12-14.md (новый)	отчёт	Живой прогон Fixed-default OOS vs 6-profile WFO + DSR + пооконная таблица	
§3. Граничные случаи и защита от регрессий
Двойная корректировка сплита: в Шаге 0 обязательно проверить GMKN/TRNFP/VTBR в реальных ответах ISS. Если ISS сам пересчитал старую историю свечей, но оставил дивиденды в старых ценах (или наоборот) — в MOEX_KNOWN_SPLITS разделить флаги adjustCandles: boolean и adjustDividends: boolean.
Инвариант прогрева (6561d9c): и при useTotalReturn, и при cashYieldMode: "ruonia", и при activeFromDate сохраняется строгий инвариант: equityCurve[0] = { strategyPct: 0, buyHoldPct: 0 }, кэш/RUONIA начисляется строго с i = firstActiveIdx + 1, тождество (1 + IS) * (1 + OOS) === 1 + Net выполняется с точностью до 0.02 п.п..
Запрет утечки будущего (Zero Look-Ahead):
RUONIA на шаге i берётся строго по candles[i - 1].date (не candles[i].date).
В WFO выбор профиля выполняется строго на срезе candles.slice(0, testStart) — данные с индекса testStart физически не передаются в функцию оценки train.
Слепое пятно TS 7 (vue-shim.d.ts): в ChartBacktestDrawer.vue (и ChartBacktestSettings.vue, если выделен) держать только биндинги и форматирование; всю сборку опций, маппинг пресетов и тексты предупреждений — в useChartBacktest.ts / чистых .ts модулях, никаких позиционных кортежей.
Ошибки сети и кеш: HTTP 503 (никогда 502!) на ошибках ЦБ/ISS без кеша; при наличии кеша — HTTP 200 + stale: true; никаких пустых перезаписей SQLite.
Git-гигиена: git add строго поимённо; локальный WIP владельца (server/tv-candles.ts, src/app/components/chart-tickers.ts и др.) не трогать.
§4. Обязательные юнит-тесты и критерии приёмки (DoD AGENTS.md §9)
Обязательные юнит-тесты
C1 (chart-total-return.test.ts + server/__tests__/chart-dividends.test.ts):
Один дивиденд после 2023-07-31 (T+1): последний бар равен сырому, бар cumIdx уменьшен на (C - D_net) / C, B&H TR выше B&H Price ровно на (1 + D_net / (C - D_net)) (проверка на ручных числах: C = 100, D = 10, tax = 0% → factor = 0.90, рост цены 100 → 100 даёт TR = +11.11%; при tax = 13% → D_net = 8.7, factor = 0.913, TR = +9.53%).
Дивиденд до 2023-07-31 (T+2): exIdx сдвинут на 1 торговый день раньше registryCloseDate.
Два дивиденда подряд: мультипликативное накопление f1 * f2 без дрейфа.
Отсутствие ложного стопа Supertrend на синтетическом гэпе -10% в день отсечки D = 10% (tax = 0%): в Price-режиме позиция закрывается по стопу, в TR-режиме позиция удерживается.
Валютный дивиденд (currency: "USD") пропускается (skippedForeignDivCount === 1), ряд не искажается.
Сплит 100:1 в MOEX_KNOWN_SPLITS склеивает свечи и pre-split дивиденды без разрыва; неизвестный разрыв 5× выставляет unadjustedSplitWarning: true.
Не-TQBR тикер / пустой список дивидендов → TR === Price.
Серверный тест chart-dividends: парсинг dividends.json, кеш TTL 24 ч, stale: true при сбое, 503 при пустом кеше.
C2 (ruonia-curve.test.ts + server/__tests__/ruonia.test.ts):
Парсер HTML ЦБ РФ на реальном фрагменте <table class="data"> (запятые, перевёрнутый порядок дат, пропуск заголовков/пустых ячеек, отказ от перезаписи на пустом HTML).
Каузальный LOCF: выходной день и дата между публикациями берут строго предыдущую ставку; дата до 2010-01-11 → 0%, ruoniaCoveragePct < 100.
Начисление cashYieldMode: "ruonia" на шаге с Δdays = 3 (выходные) равно (1 + r/100)^(3/365.25) - 1; тождество (1 + IS) * (1 + OOS) === 1 + Net выполняется при cashYieldMode: "ruonia" (инвариант прогрева 6561d9c).
Sharpe с высокой RUONIA (16%) строго ниже Sharpe с rf = 0% на одинаковой кривой доходности.
C3 (chart-cross-section.test.ts):
Корректный расчёт медианы, Q25, Q75 и hit-rates на синтетическом наборе из 5 тикеров.
Тикер с < 1 000 баров и тикер с unadjustedSplitWarning уходят в excluded с явной причиной и не искажают медианы.
Два режима (TR Net 13% + RUONIA vs TR Gross 0% + Fixed 0%) дают детерминированные различающиеся результаты на дивидендном ряде.
C4 (chart-walkforward.test.ts):
Zero-leakage тест: изменение цен после testStart (на test-окне) никак не меняет выбранный на train профиль.
activeFromDate прогревает SMA200/Supertrend на train, но не переносит открытую позицию и стартует капитал test-окна с 1.0.
Склейка 2–3 test-окон: итоговый oosNetPct === ∏(1 + win_k) - 1.
Ряд короче 1 008 баров → insufficientHistory: true.
DSR вычисляется через deflatedSharpeRatio с nTrials = 6 и фактическими skew/kurt (и строго меньше DSR при nTrials = 1 на положительном Sharpe).
Общий DoD для каждого из 4 коммитов (C1, C2, C3, C4)

npm run typecheck и npm run typecheck:node — exit 0

npm test — 100% зелёные (включая все новые тесты подэтапа)

npm run build — exit 0

wc -l всех новых/изменённых файлов < 300, каждая функция < 80

grep -rn "as any\|@ts-ignore\|v-html" src/ server/ scripts/ → 0 новых попаданий

git status — только файлы подэтапа, WIP владельца не затронут, src/styles/chart-workspace.css не изменён

В отчёте кодера — секция «Пропущенное и оставшиеся риски» (AGENTS.md §9)
§5. Порядок прогона гейтов и контрольных замеров
После каждого подэтапа кодер прикладывает к отчёту живые замеры (локальный сервер + data/invest.db в read-only или с --db):
После C1 (Total Return) — контрольная таблица на D (дефолтный конфиг, cashYieldPct = 0%):
Тикеры: SBER, LKOH, GAZP, TATN, GMKN, IMOEX (контроль supported: false).
3 режима на каждом TQBR-тикере: Price (TR off) · TR Gross (0%) · TR Net (13%).
Колонки: Divs (cnt) · SplitWarn · Trades · Net % · B&H % · Exposure-Matched % · Sharpe · Max DD %.
Ручная сверка на SBER (2015–2026) и LKOH: B&H TR Gross сопоставим по порядку с динамикой MCFTR / известной дивидендной доходностью; число сделок не растёт на датах дивидендных гэпов.
Smoke API: curl -s "localhost:7777/api/chart/dividends?ticker=SBER" (supported: true, dividends.length > 0) и ?ticker=IMOEX (supported: false).
После C2 (RUONIA) — контрольная таблица на D (TR Net 13%):
Smoke API: curl -s "localhost:7777/api/ruonia" (число точек > 4000, мин/макс даты 2010-01-11..2026-12-*, время ответа из кеша < 50 мс).
Тикеры: SBER, LKOH, GAZP, IMOEX, btc.v (контроль не-RUB).
2 режима: Fixed 0% vs RUONIA (cashYieldMode: "ruonia").
Колонки: RuoniaCov % · Net % · B&H TR % · Exp-Match % · Sharpe (vs rf) · Sortino · Max DD % · IS % · OOS % · Δ (1+IS)(1+OOS) - (1+Net).
После C3 (Кросс-секция 25 бумаг):
Запуск: npx tsx scripts/backtest-cross-section.ts --db data/invest.db [--fetch] --out docs/reports/pro-5axis-cross-section-2026-12-14.md.
Отчёт обязан содержать: (a) список включённых и исключённых (excluded) тикеров с причинами; (b) сводку медиана + IQR и все 5 hit-rates в обоих режимах (TR Net 13% + RUONIA и TR Gross 0% + Fixed 0%); (c) потикерную таблицу; (d) сравнение с MCFTR; (e) итоговый диагностический вердикт (Сильная альфа / Риск-редуктор / Нет статистического преимущества).
После C4 (Walk-Forward + DSR):
Запуск: npx tsx scripts/backtest-walkforward.ts --db data/invest.db --out docs/reports/pro-5axis-walkforward-2026-12-14.md.
Обязательные тикеры: SBER, LKOH, GAZP, ROSN, NVTK, TATN, IMOEX (плюс агрегат по всей валидной корзине C3).
Для каждого тикера в режиме TR Net 13% + RUONIA: Windows (cnt) · Fixed OOS Net % · Fixed OOS Sharpe · Fixed DSR (N=1) · WFO OOS Net % · WFO OOS Sharpe · WFO DSR (N=6) · WFO Max DD % · Profitable Windows % · Δ WFO − Fixed (п.п.), а для SBER и LKOH — дополнительно развёрнутая пооконная таблица (год, выбранный профиль, OOS Net %, B&H TR %).


---

## Аддендум C1 (решения архитектора 14.12.2026: dohod.ru)

- **Источник дивидендов — dohod.ru HTML** (`https://www.dohod.ru/ik/analytics/dividend/<ticker_lower>`): ISS `/iss/securities/{secid}/dividends.json` больше не отдаёт таблицу `dividends`, CCI-эндпоинт платный.
- **dohod.ru уже нормализует исторические дивиденды под текущий номинал** ⇒ в `MOEX_KNOWN_SPLITS` `adjustCandles: true, adjustDividends: false` (подтверждены живьём: GMKN ÷100, TRNFP ÷100, VTBR ×5000, PLZL ÷10).
- **Фильтр прогнозов 4-слойный**: `/прогноз/i`, `n/a` в объявлении или годе, дата > today, нечисловое/≤0 значение.
- **Дубли даты реестра суммируются** до записи в `chart_dividends` (VTBR 15.07.2021: 0.087 + 6.91 = 6.997).
- **404 → пустой список**; `200` без таблицы «Все выплаты» но с маркером страницы → пустой список; сеть/капча/HTML без маркера → ошибка (stale или 503).
- **sandbox-iss.ts / screener-equities-iss.ts** (тот же битый ISS-эндпоинт) — отдельная P1-задача, не в C1; `loadDividends` экспортируется для переиспользования.
