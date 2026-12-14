# План-ТЗ: Ремедиация 5-осной системы (`Pro 5-Axis`) по итогам 4-модельного аудита (ТЗ-1 + ТЗ-2)

- **Дата:** 2026-12-14
- **Роль:** Architect & TechLead (`docs/ai/architect.md`, `AGENTS.md`)
- **Базовый срез:** `origin/master HEAD e2f14f2` (после Этапов 1–3, калибровки объёма `63993fd`, 790 тестов; в рабочем дереве владельца возможен WIP `server/tv-candles.ts`, `src/app/components/chart-tickers.ts`).
- **Основание:** независимый аудит 4 семейств моделей (**Sonnet 5.5**, **ChatGPT**, **Qwen 4**, **DeepSeek**) + внутренний аудит спецификаций Этапов 1–3.
- **Новые npm-зависимости:** **0**.
- **Бэкенд (`server/*`) и схема SQLite:** **0 правок** для обоих этапов.
- **Связанные решения:**
  1. **Этап 4 родмапа (`Pro Anchored VWAP/TWAP`, ATR-дивергенции `OBV + RSI`) ЗАМОРОЖЕН** (единогласно 4/4 моделей) до закрытия Этапов A–B и кросс-секционной валидации (Этап C).
  2. **Порядок относительно `docs/ai/spec-sector-light-upgrade.md` («Светофор секторов»):** **Этап A выполняется ДО (или первым коммитом до) «Светофора секторов»**, так как Светофор напрямую переиспользует `atrPro`, `bollingerSqueezePro`, `mansfieldRs` и `buildSignalReport` на плоских TR-свечах (`MREFTR`, `O=H=L=C`), где баг `VolRank <=` выдавал ложный «Шторм (P100)», а `weightedScorePct` упирался в потолок `±83%`.

---

## Общая последовательность выполнения (2 этапа + 1 отложенный)

Этап A (ТЗ-1: Математическое ядро индикаторов и «Сигналов»)
   ↓  [Гейт приёмки A: typecheck + vitest + build + смок обеих тем + коммит]
   ├──► (параллельно разблокируется spec-sector-light-upgrade.md)
   ↓
Этап B (ТЗ-2: Честность, риск-модель, кэш и метрики «Тестера стратегий»)
   ↓  [Гейт приёмки B: typecheck + vitest + build + замер SBER/XAUUSD/BTC + коммит]
   ↓
Этап C (ТЗ-3, отдельный горизонт — НЕ входит в этот план):
   MOEX Total Return (дивиденды/сплиты) + историческая кривая RUONIA + кросс-секция 20–30 бумаг + Walk-Forward.

---

## Шаг 0 (обязательный для кодера до старта каждого этапа)

git log --oneline -10
wc -l src/shared/indicators.ts src/shared/indicators-pro.ts src/shared/obv-icalc.ts \
      src/shared/chart-trend-indicators.ts src/shared/chart-signal-guide.ts \
      src/shared/chart-confluence.ts src/shared/chart-backtest-types.ts \
      src/shared/chart-backtest.ts src/shared/chart-backtest-metrics.ts \
      src/app/components/useChartIndicators.ts src/app/components/useChartBacktest.ts \
      src/app/components/ChartSignalPanel.vue src/app/components/ChartBacktestDrawer.vue \
      src/app/components/ChartBacktestSettings.vue 2>/dev/null || true

**Неизменные ограничения для обоих этапов (`AGENTS.md`, `ARCHLEAD-MEMORY.md`):**
- Каждый новый/изменённый файл строго **`< 300` строк**, каждая функция **`< 80` строк**.
- `src/styles/chart-workspace.css` (398 стр.) **НЕ трогать**; при необходимости стилей использовать `chart-indicators.css` / `chart-backtest.css`.
- **Правило TS 7 / `.vue` (`6ca5688`):** всю математику и сборку view-model держать в `.ts`; **0** позиционных кортежей в `<script setup>`.
- `as any` / `@ts-ignore` / `v-html` / `onXxx`-пропы / `alert()` / тихие `.catch(() => {})` = **`0`**.
- **Запрещён `git add -A` / `git add .`:** стейджить только свои файлы поимённо (не захватывать WIP владельца).
- **LWC v5 инварианты:** никаких `rightOffset`/`handleScroll` в `applyTheme()`, скрытие панелей через `IPaneApi.setVisible(boolean)`, маркеры отсортированы по `time`.

---

# ЭТАП A (ТЗ-1) — Чистка математического ядра индикаторов и «Сигналов»

## A.1 Blast Radius и бюджеты строк

| Файл | Бюджет | Изменения |
|---|---:|---|
| `src/shared/indicators.ts` | `< 265` | `applyLag1SpikeCap`: медиана с `i >= 3`; добавить общий чистый хелпер `percentileMidRank(values, current)` (`< 20` стр.) |
| `src/shared/indicators-pro.ts` | `< 260` | `atrPro`: поднять `trCapMult` с `3.0` до `5.0`, перевести `volRank` на `percentileMidRank`, добавить `effAtr` (`max(robustAtr, 0.75 * medTr60)`) для сквозного переиспользования; `ε`-guards (`ATR_EPS = 1e-12`) |
| `src/shared/chart-trend-indicators.ts` | `< 255` | `supertrendPro`: использовать `trCapMult = 5.0` и единый `effAtr`; `bollingerSqueezePro`: перевести `bwRank` на `percentileMidRank`; `donchianPro`: явная защита `entryHigh === entryLow` в `posPct` |
| `src/shared/obv-icalc.ts` | `< 230` | Стационарный `flowZScore` по `flowPct` (EMA 20 / population stdev 20 с `ε`-guard `1e-12`) для использования в оси `volume`, конфлюенсе и бэктесте (визуальные режимы графика `Накоп.` / `Поток %` сохраняются!) |
| `src/shared/chart-signal-guide.ts` | `< 275` | `role: "primary" \| "filter" \| "modifier"` (`volatility` исключена из знаменателя `weightedScorePct` → честный потолок `±100%` + поле `volatilityRegime`); полуоткрытые интервалы RSI; единая 2×2 матрица оси `RS` (`mansfieldPct` × `rsDelta20`); `distAtr` через floored `effAtr`; включение `true_breakout` в `overallVerdict` |
| `src/shared/chart-confluence.ts` | `< 235` | `healthy_pullback`: `distAtr ∈ [-1.0, +0.8] && !isFlat && stDir === 1`; `overheated_chase`: floored `distAtr`, флаг `isExtreme` (`distAtr > 3.0 \|\| rsi >= 80`); `rs_leadership`: симметричные пороги `±2%` |
| `src/app/components/ChartSignalPanel.vue` | `< 260` | У оси «Волатильность» бейдж **`Режим · риск`** вместо `15%`; в шапке рядом с `Баланс: ±XX %` компактный тег режима волатильности (`Сжатие` / `Норма` / `Растянута` / `Шторм`) |
| `src/shared/__tests__/*` | `< 295`/файл | Обновить/добавить тесты на все пункты A.2 (при приближении к 290 стр. вынести в `chart-5axis-audit.test.ts` `< 180` стр.) |

---

## A.2 Математическая спецификация Этапа A

### A.2.1 `applyLag1SpikeCap` и `percentileMidRank` (`src/shared/indicators.ts`)
1. **`applyLag1SpikeCap(values, period = 20, mult = 3.0)`:**
   - При `prevWin.length >= period` — без изменений (медиана + anti-zero-lockup).
   - При `3 <= i < period`: `med = median(prevWin)`, `base = med > 0 ? med : (cumClean / i)` *(устраняет заражение прогрева выбросом на баре `0` — находка `A18`)*.
   - При `i === 1 || i === 2`: `base = cumClean / i`; при `i === 0`: `base = 0`.
2. **`percentileMidRank(window: number[], current: number): number`:**
   - Посчитать `less` (`x < current`) и `equal` (`x === current`).
   - Вернуть `window.length > 0 ? ((less + 0.5 * equal) / window.length) * 100 : 50`.
   - **Инвариант:** на постоянном ряде (`[2, 2, ..., 2]`) возвращает строго **`50`** (нейтрально), а не `100` («Шторм» — фикс `A09`, критичен для `MREFTR`).

### A.2.2 `atrPro`, `supertrendPro`, `bollingerSqueezePro`, `donchianPro`
1. **Повышение `TR`-капа до `5.0×` (`F-04` / `F-15`):**
   - В `atrPro` дефолт `capMult = 5.0` (`TR_SPIKE_CAP_MULT = 5.0`); в `supertrendPro` использовать тот же `5.0` (или принимать предвычисленный `atrSeries` из `atrPro`, не дублируя расчёт!).
   - Для `volumePro` и `obv-icalc` оставить `capMult = 3.0` без изменений.
2. **Единый floored `effAtr` в `atrPro` (`F-11`):**
   - Вычислять `medTr60 = median(cleanTr[max(0, i - 59) .. i])` и `effAtr = robustAtr !== null ? Math.max(robustAtr, 0.75 * medTr60) : null`.
   - Добавить `effAtr: number | null` в `AtrProPoint` (обратно совместимо).
   - Использовать `effAtr` для `distAtr = (close - ema20) / effAtr` (при `effAtr === null || effAtr <= 1e-12` → `distAtr = null`) во всех сигналах, правилах и тестере — устраняет ложный `overheated_chase` на первом баре пробоя после `Squeeze`!
3. **`volRank` и `bwRank`:** оба перевести на `percentileMidRank(...)` (при `< 20` валидных точек — `null`).
4. **`donchianPro.posPct` (`A17`):**
   - Если `entryHigh === null || entryLow === null` → `null`.
   - Если `entryHigh - entryLow <= 1e-12` → `50` (`0 NaN`).

### A.2.3 Стационарный `flowZScore` в `Pro Clean OBV` (`src/shared/obv-icalc.ts`)
- В точках `obv-icalc.ts` (сверить точный интерфейс в Шаге 0!) вычислять независимо от выбранного визуального режима графика (`cumulative` / `flowPct`):
  - `flowPct` (`EMA50(step) / EMA50(cleanVol) * 100`, `∈ [-100, +100]`);
  - `flowMa = EMA(flowPct, 20)`, `flowStd = population stdev(flowPct, 20)`;
  - **`flowZScore = flowStd > 1e-12 ? (flowPct - flowMa) / flowStd : null`**.
- Ось `volume`, правила конфлюенса и `useObvFilter` в Тестере читают **`flowZScore`** (`F21`/`F-13`).
- Упростить проверку (`A20`): `flowZScore !== null && flowZScore > 0.5` (`bullish`), `flowZScore !== null && flowZScore < -0.5` (`bearish`), иначе `neutral`.

### A.2.4 Полуоткрытые интервалы `Pro RSI` (`src/shared/chart-signal-guide.ts`, `A16` / `F-21`)
- **Бычий режим** (`close > sma200`, или без `sma200` при `ema20 > sma50`):
  - `rsi >= 75` → `caution` («Перекупленность в росте»);
  - `rsi >= 55 && rsi < 75` → `bullish` («Сильный импульс»);
  - `rsi >= 40 && rsi < 55` → `neutral` («Зона здорового отката»);
  - `rsi < 40` → `bearish` («Потеря бычьего импульса»).
- **Медвежий режим** (`close < sma200 && ema20 < sma50`):
  - `rsi >= 58` → `caution` («У потолка отскока в снижении»);
  - `rsi > 30 && rsi < 58` → `bearish` («Давление продаж»);
  - `rsi <= 30` → `caution` («Перепроданность в снижении»).
- **Нейтральный / боковик:**
  - `rsi >= 70` → `caution`; `rsi > 60 && rsi < 70` → `bullish`; `rsi >= 40 && rsi <= 60` → `neutral`; `rsi > 30 && rsi < 40` → `bearish`; `rsi <= 30` → `caution`.

### A.2.5 Направленные веса, `volatility` как `modifier` и матрица `RS`
1. **Веса и роли (`A01` / `F10` / `F-09`):**
   - `AXIS_WEIGHTS = { trend: 40, momentum: 20, rs: 15, volume: 10, volatility: 0 }`
   - `AXIS_ROLES   = { trend: "primary", momentum: "primary", rs: "primary", volume: "filter", volatility: "modifier" }`
   - `availWeight = sum(weightPct for axis where role !== "modifier" && tone !== "unavailable")`.
   - `weightedScorePct = availWeight > 0 ? Math.round((sum(toneSign * weightPct) / availWeight) * 100) : 0`.
   - **Критичный инвариант:** `neutral` и `caution` **направленных** осей (`trend`, `momentum`, `rs`, `volume`) **ОСТАЮТСЯ** в `availWeight`! Исключается только `role === "modifier"` (`volatility`) и `tone === "unavailable"`.
   - Добавить `volatilityRegime: "squeeze" | "normal" | "stretched" | "storm" | "unavailable"` (`isSqueeze || volRank < 15` → `"squeeze"`, `volRank > 85` → `"storm"`, `|distAtr| > 2.0` → `"stretched"`, иначе `"normal"`).
2. **Единая 2×2 матрица оси `RS` (`A06` / `F9` / `F-10`):**
   - При `mansfieldPct !== null`:
     - `mansfieldPct > 2.0 && (rsDelta20 === null || rsDelta20 > 0)` → `bullish` («Устойчивое лидерство»);
     - `mansfieldPct < -2.0 && (rsDelta20 === null || rsDelta20 < 0)` → `bearish` («Устойчивое отставание»);
     - `mansfieldPct > 2.0 && rsDelta20 !== null && rsDelta20 <= 0` → `neutral` («Лидерство ослабевает»);
     - `mansfieldPct < -2.0 && rsDelta20 !== null && rsDelta20 >= 0` → `neutral` («Восстановление отставшего»);
     - иначе → `neutral` («На уровне рынка»).
   - Фолбэк (если `mansfieldPct === null`, но `rsDelta20 !== null`, т.е. `21..49` баров): `> +2% → bullish`, `< -2% → bearish`, иначе `neutral` (с пометкой «прогрев SMA 50»).
   - В `rs_leadership` симметризовать пороги: `> +2.0%` (`confirm`), `< -2.0%` (`warning`).

### A.2.6 Правила конфлюенса и `overallVerdict` (`chart-confluence.ts`, `chart-signal-guide.ts`)
1. **`healthy_pullback` (`A08` / `F14` / `F-12`):**
   `close > sma200 && !isFlat && (stDir === null || stDir === 1) && distAtr !== null && distAtr >= -1.0 && distAtr <= 0.8 && rsi >= 40 && rsi <= 54 && (!hasVol || (flowZScore ?? 0) > -1.0)`.
2. **`overheated_chase` (`F-11` / `F13`):**
   - Считается по floored `distAtr` (`effAtr`).
   - `isExtremeOverheat = (distAtr !== null && distAtr > 3.0) || (rsi !== null && rsi >= 80)`.
   - `overheated_chase` срабатывает при `(trend === "bullish" || close > ema20) && ((distAtr !== null && distAtr > 2.0) || (rsi !== null && rsi >= 75))`.
3. **Обновлённый приоритет `overallVerdict` (`A07` / `F13` / `F-12`):**
   1. `falling_knife_conflict` ИЛИ (`trend === "bearish" && bearishCount >= 2 && primaryBullishCount === 0`) → `bearish`.
   2. `true_breakout && !isExtremeOverheat` → `bullish` («Подтверждённый пробой»).
   3. `weak_rally_conflict` ИЛИ `overheated_chase` → `caution`.
   4. `healthy_pullback` → `bullish`.
   5. `confirmed_uptrend` → `bullish`.
   6. Иначе → `neutral`.

## A.3 Обязательные юнит-тесты Этапа A
1. **`percentileMidRank`:** `[2, 2, 2, 2]` → `50`; плоский ряд свечей `O=H=L=C` в `atrPro` и `bollingerSqueezePro` → `volRank === 50`, `bwRank === 50`, ось `volatility` НЕ `caution` («Шторм»).
2. **`applyLag1SpikeCap` ранний спайк:** `[10_000, 100, 100, 100, 100]` → на `i = 4` медиана `prevWin` = `100` (не `2575`).
3. **`donchianPro` плоский канал:** `high === low === 100` → `posPct === 50`, `0 NaN`.
4. **`weightedScorePct` потолок `±100%`:** все 4 направленные оси `bullish` + `volatility: caution` → `100`; при 3 `neutral` + 1 `volume: bullish (10%)` → `12` (**не** `100`!).
5. **Матрица `RS`:** `mansfieldPct = -5%`, `rsDelta20 = +3%` → `neutral` (восстановление); `mansfieldPct = +4%`, `rsDelta20 = +2%` → `bullish`.
6. **Границы RSI:** точные `30`, `40`, `55`, `58`, `75` → детерминированный `tone`.
7. **`healthy_pullback`:** `distAtr = -2.5` → `false`; `isFlat = true` → `false`; `distAtr = -0.5, !isFlat, stDir = 1` → `true`.
8. **`overallVerdict` + `true_breakout`:** `true_breakout` + `distAtr = 2.2` → `bullish`; `distAtr = 3.5` → `caution`.
9. **Стационарный `flowZScore`:** линейно растущий OBV с постоянным потоком не зашкаливает ложно в `|z| > 1.5`; `stdev === 0` → `flowZScore === null`, `0 NaN`.

---

# ЭТАП B (ТЗ-2) — Честность, риск-модель, кэш и метрики «Тестера стратегий»

> **Пререквизит:** Этап A принят, зелёный и закоммичен.

## B.1 Blast Radius и бюджеты строк

| Файл | Бюджет | Изменения |
|---|---:|---|
| `src/shared/chart-backtest-types.ts` | `< 145` | Удалить `useExhaustionGuard`; дефолт `useFlatFilter: false`; добавить `cashYieldPct: number` (дефолт `0`), `isCrypto?: boolean`; в `BacktestMetrics` добавить `calmarRatio`, `exposureMatchedPct`, `skippedByGapCount`, `shortHistoryFallback`, `isUnsupportedTf`; в `BacktestSplitMetrics` добавить `straddlingTradesCount` |
| `src/shared/chart-backtest-metrics.ts` | `< 215` | Мультипликативный `IS/OOS netProfitPct` и `buyHoldPct`; пограничные сделки (`entryDate` + `straddlingTradesCount`); `oosLowSample = oos.tradesCount < 10`; аудит и фикс `Sharpe/Sortino` (`r[i] = eq[i]/eq[i-1] - 1`, вычет `rfBar`, `365` для крипты); `calmarRatio (MAR)` и `exposureMatchedPct` |
| `src/shared/chart-backtest.ts` | `< 285` | Удалить блок `exhaustionArmed`; фиксированный warmup `200` при `useSma200Filter` (`shortHistoryFallback` если `< 220` баров); пересчёт `Volatility Sizing` на `open[i+1]` с кризисным полом `max(effAtr, 0.6 * rawAtr)` + gap-guard; байпас `!hasVol` в `flatBreakOk`; `distAtr` на `effAtr`; стационарный `flowZScore` в `useObvFilter`; начисление `cashYieldPct` на свободный кэш; календарная нормировка ТФ (`W`) |
| `src/app/components/useChartBacktest.ts` | `< 190` | Валидация/миграция `localStorage` (`cashYieldPct ∈ [0..30]`, игнор удалённого `useExhaustionGuard`); определение `isCrypto` (`btc.v`); проброс `tf` и адаптация периодов индикаторов для `W`; баннер для `M`/`Y` |
| `src/app/components/ChartBacktestDrawer.vue` *(+ `ChartBacktestSettings.vue` при росте > 250)* | `< 265` | Убрать чекбокс `Выдыхание → стоп DC 20`; добавить поле `Доходность кэша %/год` (пресет-подсказки `0% / 8% / 14%`); вывести `MAR (Calmar)`, `B&H (по exposure)`, число пропущенных по гэпу входов (если `> 0`), предупреждения `shortHistoryFallback` и `M/Y`; обновить дисклеймер |
| `src/shared/__tests__/chart-backtest.test.ts` *(+ `chart-backtest-audit.test.ts` `< 190`)* | `< 290`/файл | Полное покрытие всех пунктов B.2 (см. B.3) |

---

## B.2 Математическая и логическая спецификация Этапа B

### B.2.1 Диагностика и исправление `chart-backtest-metrics.ts` (`F3`, `F-01`, `F-03`, `A15`, `F-18`)
1. **Обязательная диагностика на Шаге 0 (зафиксировать в отчёте кодера!):**
   - Проверить причину `Sharpe ≈ 0.04` на `SBER.TQBR (D)` (сравнить с `0.63 / √252 ≈ 0.0397`): проверить формулу `r[i]` и применение `Math.sqrt(barsPerYear)`.
   - Инвариант: `Π(1 + r[i]) === finalEquity / initialCapital` (`1e-9`).
2. **Мультипликативный `IS / OOS` сплит:**
   - `splitIdx = Math.floor(equityCurve.length * 0.7)`.
   - `isNetProfitPct = (eq[splitIdx] / eq[0] - 1) * 100`.
   - `oosNetProfitPct = (eq[last] / eq[splitIdx] - 1) * 100`.
   - Аналогично мультипликативно `isBuyHoldPct` и `oosBuyHoldPct`.
   - **Атрибуция сделок (`A15`):** `isTrades` (`entryDate < splitDate && exitDate < splitDate`), `oosTrades` (`entryDate >= splitDate`), `straddlingTradesCount` (`entryDate < splitDate && exitDate >= splitDate`).
   - `oosLowSample = oosTrades.length < 10`.
3. **Аннуализация, `Sharpe / Sortino` vs `rf`, `Calmar (MAR)` и `Exposure-Matched B&H`:**
   - `barsPerYear`: `D → (isCrypto ? 365 : 252)`, `W → 52`, `M → 12`, `Y → 1`.
   - `rfBar = cashYieldPct > 0 ? Math.pow(1 + cashYieldPct / 100, 1 / barsPerYear) - 1 : 0`.
   - `excess[i] = r[i] - rfBar`:
     - `sharpe = std(excess) > 1e-12 ? (mean(excess) / std(excess)) * Math.sqrt(barsPerYear) : null`.
     - `downsideDev = Math.sqrt(mean(excess.map(x => x < 0 ? x * x : 0)))` *(по всем `n` барам!)*; `sortino = downsideDev > 1e-12 ? (mean(excess) / downsideDev) * Math.sqrt(barsPerYear) : null`.
   - **`calmarRatio` (MAR):** `cagrPct !== null && maxDrawdownPct < -1e-9 ? cagrPct / Math.abs(maxDrawdownPct) : null`.
   - **`exposureMatchedPct`:** пассивный портфель с долей `e = exposurePct / 100` в активе и `(1 - e)` в кэше под `cashYieldPct`:
     `emEq *= 1 + e * bhRet[i] + (1 - e) * cashStepRet[i]` → `(emEq - 1) * 100`.

### B.2.2 Начисление доходности на свободный кэш (`src/shared/chart-backtest.ts`)
- В `BacktestConfig`: `cashYieldPct: number` (дефолт **`0`**, диапазон `0..30`).
- На каждом баре `i >= 1` при `cashYieldPct > 0`:
  - `deltaDays = clamp(calendarDaysBetween(candles[i - 1].date, candles[i].date), 0, 30)`.
  - `cashStepFactor = Math.pow(1 + cashYieldPct / 100, deltaDays / 365.25)`.
  - Вне позиции: `cash *= cashStepFactor`; при открытой позиции: `pos.cashReserve *= cashStepFactor` (на заблокированный шорт-залог `notional` процент не начисляется).

### B.2.3 Риск-модель исполнения `Volatility Sizing` + gap-guard (`A03`, `A14`, `F7`, `F8`, `F-07`)
При исполнении `pendingEntry` на баре `i` по цене `fillPrice` против зафиксированных на баре `i - 1` значений `signalClose`, `signalStLine`, `signalEffAtr`, `signalRawAtr`:
1. **Кризисный пол риска (`F8`):** `riskAtr = Math.max(signalEffAtr, 0.6 * signalRawAtr)`.
2. **Gap-guard (работает всегда):**
   - `gapAbs = Math.abs(candles[i].open - signalClose)`.
   - Для **Long**: если `fillPrice <= signalStLine` ИЛИ `(riskAtr > 0 && gapAbs > 1.5 * riskAtr)` → отменить вход, `skippedByGapCount++`.
   - Для **Short**: если `fillPrice >= signalStLine` ИЛИ `(riskAtr > 0 && gapAbs > 1.5 * riskAtr)` → отменить вход, `skippedByGapCount++`.
3. **Расчёт `qty` при `useVolSizing === true` (строго от `fillPrice`, без плеча):**
   - `actualStopDist = Math.max(Math.abs(fillPrice - signalStLine), riskAtr)`.
   - `riskQty = (cash * (config.riskPct / 100)) / actualStopDist`.
   - `maxQty = (cash / (1 + config.commissionPct / 100)) / fillPrice`.
   - `qty = Math.min(riskQty, maxQty)`.

### B.2.4 Чистка фильтров, warmup, ТФ и причинный `hasVol` (`chart-backtest.ts`)
1. **Удаление `useExhaustionGuard`:** полностью убрать `useExhaustionGuard`, `exhaustionArmed` и 6 констант выдыхания; при чтении старого `localStorage` игнорировать устаревшее поле.
2. **`useFlatFilter` (`flatBreakOk`):**
   - Формула: `flatBreakOk = !config.useFlatFilter || !hasVol || !(isFlat && (volRank ?? 50) < 30) || (rvol ?? 0) >= 1.8`.
   - Дефолт в `DEFAULT_BACKTEST_CONFIG`: **`useFlatFilter: false`**.
3. **`useObvFilter` / `useAntiChase`:** стационарный `flowZScore` (`<= -0.5` / `>= +0.5`) и floored `distAtr` (`effAtr`).
4. **Фиксированный warmup (`F-05`):** при `useSma200Filter === true` и `candles.length >= sma200Period + 20` стартовать строго с первого бара, где `sma200 !== null && supertrend.value !== null && donchian.entryHigh !== null` (иначе фолбэк `ema20 > sma50` + флаг `shortHistoryFallback = true`).
5. **Календарная нормировка ТФ (`getBacktestPeriods(tf)`):**
   - `"D"`: `{ ema: 20, sma50: 50, sma200: 200, dcEntry: 55, dcExit: 20, rankWin: 120, rsSma: 50 }`.
   - `"W"`: `{ ema: 10, sma50: 20, sma200: 40, dcEntry: 12, dcExit: 5, rankWin: 52, rsSma: 10 }`.
   - `"M" | "Y"`: `{ ema: 6, sma50: 12, sma200: 24, dcEntry: 6, dcExit: 3, rankWin: 24, rsSma: 6 }` + `isUnsupportedTf = true` (баннер в UI).
6. **Причинный `hasVol` (`A05`):** считать покрытие `volume > 0` на прогревочном окне `[0 .. firstActiveIdx]` (или скользящем окне 60 баров) без заглядывания в будущее.

## B.3 Обязательные юнит-тесты и замеры Этапа B
1. **Мультипликативный `IS/OOS`:** `100 → 150 → 180` даёт `is = 50%`, `oos = 20%` (не `30%`); пограничная сделка → `straddlingTradesCount === 1`, не в `oos.tradesCount`.
2. **`r[i]`, `Sharpe`, `BTC = 365`, `MAR`:** `Π(1 + r[i]) ≈ finalEquity / initialCapital`; `isCrypto: true` даёт `sharpe` в `√(365/252)` выше; `calmarRatio === cagrPct / |maxDD|`; при `exposure = 0` и `cashYieldPct = 10%` excess Sharpe = `null/0`.
3. **`Exposure-Matched B&H`:** `exposure = 50%`, `B&H = +20%`, `cashYield = 0%` → `~+10%`.
4. **Gap-guard + `Volatility Sizing` от `open[i+1]`:** гэп `+6%` пересчитывает `qty` от `fillPrice` (или пропускает при `gap > 1.5 * riskAtr`); гэп ниже `signalStLine` → вход отменён (`skippedByGapCount === 1`).
5. **Байпас `!hasVol` в `flatBreakOk`:** безобъёмный ряд в сжатии при `useFlatFilter: true` **не** блокирует вход.
6. **Фиксированный warmup:** на 300 барах при `useSma200Filter: true` первая сделка не раньше бара `200`, `shortHistoryFallback === false`.
7. **ТФ `W` / `M`:** 150 недель на `"W"` дают валидные сделки (`isUnsupportedTf === false`); `"M"` → `isUnsupportedTf === true`.
8. **Миграция `localStorage`:** старый JSON с `useExhaustionGuard: true` безопасно читается с `cashYieldPct: 0`.
9. **Контрольная таблица в отчёте кодера:** `SBER.TQBR (D)` при `cashYieldPct = 0%` и `8%`, `XAUUSD (D)`, `btc.v (D)` — `Trades`, `Net %`, `B&H %`, `Exposure-Matched %`, `Max DD %`, `PF`, `Sharpe`, `MAR`, `IS/OOS %`, `Skipped by gap`.

---

## Критерии приёмки обоих этапов (DoD — `AGENTS.md §9`, полный)

- [ ] Выполнен Шаг 0 перед каждым этапом (`git log -10`, `wc -l`, диагностика `Sharpe = 0.04` зафиксирована в отчёте).
- [ ] `npm run typecheck` **и** `npm run typecheck:node` — exit `0`.
- [ ] `npm test` — все тесты зелёные (`> 790`, включая все новые кейсы A.3 и B.3).
- [ ] `npm run build` succeeds → `dist/` + `dist/server/server.js` созданы.
- [ ] Все новые и изменённые файлы строго **`< 300` строк**, все функции **`< 80` строк**; `src/styles/chart-workspace.css` **не тронут**; **0** позиционных кортежей в `.vue`.
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → `0`; `v-html` = `0`; `alert(`/`confirm(` = `0`; `onXxx`-пропов = `0`; новых npm-зависимостей = `0`; тихих `.catch(() => {})` = `0`.
- [ ] Бэкенд (`server/*`), SQLite и секреты не затронуты (`AGENTS.md §7`); коммиты раздельные (Этап A и Этап B), файлы добавлены **поимённо** (WIP владельца цел).
- [ ] **Ручной браузерный смок (тёмная И светлая темы):**
  - Панель «Сигналы» на `SBER.TQBR (D)` и `xauusd (D)`: у Волатильности бейдж `Режим · риск`, `Баланс` достигает `±100%`, матрица RS без противоречий с `rs_leadership`, при `true_breakout` вердикт не душится мягким перегревом.
  - «Тестер стратегий» на `SBER.TQBR (D)`, `xauusd (D)`, `btc.v (D)` и на `W` / `M`: корректные `IS/OOS %`, реалистичный `Sharpe`, `MAR`, `B&H (по exposure)`, переключение `Доходность кэша %/год` мгновенно пересчитывает кривую и KPI, настройки переживают `F5`, на `390px` без горизонтального скролла, `0` ошибок в консоли.
- [ ] Диф минимален (`AGENTS.md §6.7`), `shortcut:`-маркеры занесены в `docs/tech-debt.md` (`§6.8`).
- [ ] Отчёт кодера по каждому этапу завершается таблицей замеров и списком пропущенного и оставшихся рисков.
