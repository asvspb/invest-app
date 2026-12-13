# ТЗ: Этап 1 — Усиленные индикаторы (Pro Clean OBV, Pro Volume RVOL, Pro RSI, Pro ATR) и система подсказок/корреляций «Графика»

- **Дата:** 2026-12-13 (ред. 2 — синхронизировано с локальным `HEAD b9d7420`; усилена математика всех индикаторов Этапа 1: Lag-1 RVOL, Cardwell Regime RSI, Winsorized ATR + VolRank 120, ATR-нормированный детектор боковика)
- **Роль:** Architect & TechLead (`docs/ai/architect.md`, `AGENTS.md`)
- **Родмап:** `docs/plan-chart-indicators-roadmap.md` (Этап 1 из 4)
- **Базовый срез:** `origin/master` `b9d7420` (фактические размеры на `HEAD`: `ChartView.vue` = `298`, `ChartToolbar.vue` = `296`, `useChartRender.ts` = `299`; уже используются `IPaneApi.setVisible`, `WhitespaceData`, `createSeriesMarkers` в `OBV-iCalc`).
- **Цель:**
  1. Внедрить усиленное («Pro») ядро индикаторов по 5 ортогональным осям без дублирования и без классических дефектов:
     - **Pro Clean OBV** (Lag-1 Median Spike Filter + Hybrid Trend/CLV + `Накоп.` / `Поток %` + `EMA 20` + population `BB 2.0` + `zScore` — гармонично интегрировать с существующим `OBV-iCalc` на `b9d7420`, сохранив его рабочие маркеры Bull/Bear без дублирования расчёта);
     - **Pro Volume (RVOL)** (гистограмма + Lag-1 устойчивая база без искажения новостными спайками + подсветка импульсного `≥ 1.8×` и слабого `≤ 0.6×` объёма);
     - **Pro RSI (14)** (Wilder RSI + сигнальная `EMA 9` + адаптивные режимные зоны Кардвелла `40/80` в росте и `20/60` в снижении + ускорение `rsiSlope`);
     - **Pro ATR (14)** (Winsorized Robust ATR без заражения разовым гэпом + **Volatility Percentile Rank `0..100%`** за 120 баров + дистанция от `EMA 20` в ATR);
     - **ATR-нормированный детектор боковика** для `EMA 20 / SMA 50 / SMA 200` (одинаково точен для `RGBI` 0,4%/день и `BTC` 4%/день).
  2. Добавить **систему подсказок и меж-индикаторных корреляций** для неопытного пользователя: встроенная справка `?` в сгруппированном поповере + плавающая панель **`ChartSignalPanel`** с оценкой 5 осей и 7 правилами перекрёстных подтверждений/конфликтов.
  3. Одновременно **разгрузить 3 файла у потолка 300 строк** (`ChartView.vue` 298, `ChartToolbar.vue` 296, `useChartRender.ts` 299) до `~210–245` строк.
- **Новые npm-зависимости:** **0**.
- **Бэкенд (`server/*`) и схема SQLite:** **0 правок** (все вычисления чистые на фронте из существующих `Candle[]` и `RsPoint[]`).

---

## Шаг 0 (обязательный, до первой правки кода)

Сверить локальный `HEAD` (`b9d7420`) и фактический размер/состав файлов до старта (включая существующий модуль `OBV-iCalc`):

```bash
git log --oneline -10
wc -l src/shared/indicators.ts src/app/components/ChartView.vue \
      src/app/components/ChartToolbar.vue src/app/components/ChartFloatingLegend.vue \
      src/app/components/useChartRender.ts src/app/components/chart-theme.ts \
      src/styles/chart-workspace.css
grep -rn "OBV\|obv\|createSeriesMarkers" src/
```

> **Критично:** на `b9d7420` `ChartView.vue` = **298** стр., `ChartToolbar.vue` = **296** стр., `useChartRender.ts` = **299** стр. Нельзя добавлять в них код до вынесения указанных ниже модулей (`useChartIndicators.ts`, `ChartIndicatorsPopover.vue`, `chart-render-panes.ts`). Если существующий `OBV-iCalc` на `b9d7420` уже реализует часть Clean OBV / маркеров Bull/Bear — **переиспользовать и доусилить** его в `src/shared/clean-obv.ts` (проверив отсутствие самозаражения `SMA`, zero-lockup и наличие `Hybrid CLV` + `flowPct`), а не плодить второй параллельный OBV. Соблюдать жёсткий потолок `< 300` строк на каждый файл и `< 80` строк на каждую функцию.

---

## 1. Blast Radius и бюджеты строк

| Файл | Сейчас → Бюджет | Назначение и изменения |
|---|---:|---|
| `src/shared/indicators.ts` | существующий → `< 250` | Добавить чистые `rsiPro`, `atrPro`, `volumePro` и переиспользуемый хелпер `median` / `applyLag1SpikeCap` (сохранив `sma`, `ema`, `relativeStrength` без слома старых тестов) |
| `src/shared/clean-obv.ts` | новый (или апгрейд существующего OBV-модуля) → `< 175` | Чистый расчёт **Pro Clean OBV**: Lag-1 Median Spike Filter (через общий `applyLag1SpikeCap` — без самозаражения и zero-lockup), `Hybrid (Trend+CLV)` / `Classic`, `Cumulative` / `flowPct [-100..+100]`, `EMA 20` + population `BB 2.0` + `zScore` + `isCapped` |
| `src/shared/chart-indicator-guide-text.ts` | новый → `< 105` | Константный справочник `INDICATOR_GUIDE` (8 карточек по 5 осям: суть, как читать, с чем сочетать) и тексты правил — вынесено отдельно, чтобы `chart-signal-guide.ts` остался `< 240` стр. |
| `src/shared/chart-signal-guide.ts` | новый → `< 240` | Чистый движок оценки 5 осей (`evaluateAxisStates` с Cardwell-режимом RSI, `volRank`, `RVOL`, ATR-детектором боковика) + 7 меж-индикаторных правил (`evaluateConfluence`) + сводный вердикт |
| `src/app/components/useChartIndicators.ts` | новый → `< 210` | Вынести из `ChartView.vue` состояние переключателей (`localStorage`), расчёт всех Pro-серий, `O(1)` `Map`-индексы для `FloatingLegend` и `computed`-сводку `signalReport` |
| `src/app/components/chart-render-panes.ts` | новый → `< 200` | Вынести из `useChartRender.ts` рендер `Volume` (`HistogramSeries` с 3-уровневой окраской RVOL + линия `robustBase` на `pane 0`, `priceScaleId: "volume"`), панели `OBV` (`obv` + `ema` + `bbUpper/Lower` + уровни `0/±25` + сохранение маркеров `OBV-iCalc`), панели `RSI` (`rsi` + `ema9` + уровни `30/50/70`) и `RS` через `IPaneApi.setVisible` |
| `src/app/components/useChartRender.ts` | 299 → `< 220` | Делегировать нижние панели и `Volume` в `chart-render-panes.ts`; сохранить `INITIAL_CHART_OPTIONS`, `overlaySlots`, live-update, crosshair, 2D-pan и фикс нулевого скачка шкалы времени |
| `src/app/components/chart-theme.ts` | существующий → `< 140` | Добавить токен-цвета для RVOL-баров (импульс/норма/тонкий), `Clean OBV` (линия, EMA, BB), `RSI` (линия, EMA9, уровни) — **0 `rightOffset`/`handleScroll` в `applyTheme()`** |
| `src/app/components/ChartIndicatorsPopover.vue` | новый → `< 205` | Вынести поповер «Индикаторы» из `ChartToolbar.vue`: группировка по 5 осям, справка-аккордеон `?` у каждого индикатора, настройки Clean OBV (`Накоп.` / `Поток %`, `Фильтр ×3`, `Гибрид CLV`), предупреждение при ≥ 3 нижних панелях |
| `src/app/components/ChartSignalPanel.vue` | новый → `< 200` | Плавающая панель «Разбор сигналов» поверх холста справа: сводка согласия (`N из M`), блок «Связки и конфликты», карточки 5 осей с кнопкой «Показать» (1 клик → включает индикатор), дисклеймер |
| `src/app/components/ChartToolbar.vue` | 296 → `< 230` | Заменить встроенный поповер на `<ChartIndicatorsPopover>`, добавить компактную кнопку `Сигналы` с цветной точкой сводного статуса |
| `src/app/components/ChartFloatingLegend.vue` | существующий → `< 155` | Отображать `ATR X,X % (P75)` (значение + перцентиль волатильности), `RSI XX,X`, `Clean OBV` (+ бейдж `CAP` при срабатывании фильтра), `V <объём> (×RVOL)` |
| `src/app/components/ChartView.vue` | 298 → `< 245` | Перевести расчёт индикаторов на `useChartIndicators`, подключить `<ChartSignalPanel>` и приоритет `Escape` |
| `src/styles/chart-indicators.css` | новый → `< 150` | Изолированные стили `.tv-ind-*` и `.tv-sig-*` (подключить в `src/main.ts`), чтобы `chart-workspace.css` гарантированно не пробил лимит 300 строк |
| `src/shared/__tests__/clean-obv.test.ts` | новый → `< 190` | Тесты Pro Clean OBV (Lag-1 без самозаражения, старт, zero-lockup, Hybrid vs Classic, `flowPct ∈ [-100, 100]`, population BB & zScore) |
| `src/shared/__tests__/indicators.test.ts` | существующий → `< 245` | Тесты `rsiPro` (Wilder + EMA9 + Cardwell), `atrPro` (Winsorized TR + `volRank 120` + `distAtr`), `volumePro` (Lag-1 RVOL без искажения спайком) |
| `src/shared/__tests__/chart-signal-guide.test.ts` | новый → `< 235` | Тесты всех 5 осей, ATR-боковика, адаптивных зон RSI и всех 7 корреляционных правил (+ режим без объёма и короткий ряд) |

---

## 2. Детальная спецификация усиленного расчётного ядра (чистые функции, без DOM)

### 2.1 Общий устойчивый базовый фильтр (`src/shared/indicators.ts`)

Вынести переиспользуемую чистую функцию `applyLag1SpikeCap(values: number[], period = 20, mult = 3.0): { clean: number; base: number; isCapped: boolean }[]` — её используют **сразу 3 индикатора** (`Pro Clean OBV`, `Pro Volume RVOL`, `Pro ATR Winsorized TR`), убирая дублирование (§6.7):

- Цикл `i = 0 .. n-1`, храним `cleanArr[]` и `cumClean = 0`:
  1. `v = Number.isFinite(values[i]) && values[i] > 0 ? values[i] : 0`.
  2. `prevWin = cleanArr.slice(max(0, i - period), i)` (строго **до** `i`, уже очищенные значения!).
  3. Если `prevWin.length >= period`:
     - `med = median(prevWin)` (точная медиана отсортированной копии);
     - `winMean = mean(prevWin)`;
     - `base = med > 0 ? med : (winMean > 0 ? winMean : (i > 0 ? cumClean / i : 0))` *(защита от залипания в 0 на неликвиде)*.
  4. Иначе если `i > 0`: `base = cumClean / i` *(защита стартовых баров `1..period-1`)*.
  5. Иначе (`i === 0`): `base = 0`.
  6. `maxVal = base * mult`; `isCapped = base > 0 && v > maxVal`; `clean = isCapped ? maxVal : v`.
  7. `cleanArr.push(clean)`; `cumClean += clean`.

> **Почему это важно:** один аномальный спайк ×50 больше не ломает ни OBV, ни базовую линию объёма RVOL, ни ATR (и в Этапе 2 — ни Supertrend!).

---

### 2.2 `src/shared/clean-obv.ts` — Pro Clean OBV

- **Константы:** `capPeriod = 20`, `capMult = 3.0`, `winLen = 50`, `maLen = 20`, `bbMult = 2.0`.
- **Типы:**
  - `ObvWeightMode = "hybrid" | "classic"` (по умолч. `"hybrid"`).
  - `ObvCalcMode = "cumulative" | "flowPct"` (по умолч. `"cumulative"`).
  - `CleanObvPoint = { date: string; value: number; ma: number | null; bbUpper: number | null; bbLower: number | null; zScore: number | null; isCapped: boolean; cleanVol: number }`.
- **Алгоритм:**
  1. Нормализовать `rawVols = candles.map(c => Number.isFinite(c.volume) && c.volume > 0 ? c.volume : 0)`. Если сумма `=== 0` → вернуть `[]`.
  2. При `useVolCap === true`: прогнать `applyLag1SpikeCap(rawVols, capPeriod, capMult)`; при `false`: `clean = rawVols[i], isCapped = false`.
  3. **Вес свечи `weight`:**
     - `closeSign = i === 0 ? 0 : Math.sign(c.close - candles[i - 1].close)`;
     - `range = c.high - c.low`;
     - `clv = range > 0 ? ((c.close - c.low) - (c.high - c.close)) / range : closeSign`;
     - `weight = weightMode === "classic" ? closeSign : 0.5 * closeSign + 0.5 * clv`;
     - `step = weight * cleanVol`.
  4. **Режим:**
     - `"cumulative"`: `cum += step`, `value = cum`.
     - `"flowPct"`: `alpha = 2 / (winLen + 1)`, `emaStep` и `emaVol` (старт на `i = 0`: `step`, `cleanVol`) → `value = emaVol > 0 ? clamp((100 * emaStep) / emaVol, -100, 100) : 0`.
  5. **Сглаживание и полосы:** `ma = EMA(value, maLen)` (первая точка на `maLen - 1` через SMA), `stdev = population stdev(value, maLen)` (деление на `N`, совпадает с TradingView `ta.stdev`), `bbUpper = ma + bbMult * stdev`, `bbLower = ma - bbMult * stdev`, `zScore = stdev > 0 ? (value - ma) / stdev : null`.

---

### 2.3 `src/shared/indicators.ts` — `volumePro`, `rsiPro`, `atrPro`

1. **`volumePro(candles: Candle[], period = 20, capMult = 3.0): VolumeProPoint[]`**
   - `VolumeProPoint = { date: string; volume: number; base: number | null; rvol: number | null; tier: "high" | "normal" | "low"; isUp: boolean; isCapped: boolean }`.
   - Если сумма `volume <= 0` → вернуть `[]`.
   - Вычислить `capped = applyLag1SpikeCap(rawVols, period, capMult)`.
   - `base = i >= period - 1 && capped[i].base > 0 ? capped[i].base : null`.
   - `rvol = base !== null ? rawVols[i] / base : null` *(числитель — реальный объём дня, знаменатель — устойчивая Lag-1 база, поэтому на пробое виден настоящий `RVOL = 2.4×`, не искажённый старым выбросом!)*.
   - `tier`: `rvol !== null && rvol >= 1.8 ? "high" : rvol !== null && rvol <= 0.6 ? "low" : "normal"`.
   - `isUp = c.close >= c.open`.

2. **`rsiPro(candles: Candle[], period = 14, signalPeriod = 9): RsiProPoint[]`**
   - `RsiProPoint = { date: string; value: number | null; signal: number | null; slope: number | null }`.
   - `value`: классический **Wilder RSI (14)** (`avgLoss === 0 && avgGain === 0` → `50`; `avgLoss === 0` → `100`; иначе `100 - 100 / (1 + avgGain / avgLoss)`).
   - `signal`: быстрая **`EMA (9)`** по не-null точкам `value` (первая точка — SMA первых `signalPeriod` валидных RSI).
   - `slope`: `value !== null && signal !== null ? value - signal : null` (`> 0` — импульс ускоряется вверх, `< 0` — затухает).

3. **`atrPro(candles: Candle[], period = 14, rankWindow = 120, capMult = 3.0): AtrProPoint[]`**
   - `AtrProPoint = { date: string; atr: number | null; robustAtr: number | null; atrPct: number | null; volRank: number | null }`.
   - Сырой `TR[i] = i === 0 ? high - low : max(high - low, abs(high - prevClose), abs(low - prevClose))`.
   - Очищенный `cleanTr = applyLag1SpikeCap(rawTr, 20, capMult).map(x => x.clean)`.
   - Сглаживание Уайлдера по `rawTr` → `atr`, по `cleanTr` → `robustAtr` (первая точка на `i = period - 1` как SMA).
   - `atrPct = close > 0 && robustAtr !== null ? (robustAtr / close) * 100 : null`.
   - **`volRank` (Volatility Percentile Rank `0..100`):** для каждого `i`, когда накоплено `>= 20` не-null значений `atrPct` (окно `min(validCount, rankWindow)` последних баров): доля баров в окне с `atrPct <= currentAtrPct`, умноженная на `100`.

---

### 2.4 `src/shared/chart-indicator-guide-text.ts` и `src/shared/chart-signal-guide.ts`

#### А. Справочник 8 индикаторов (`chart-indicator-guide-text.ts`)
Каждая карточка `{ id, axis, axisLabel, label, summary, howToRead, pairsWith }` объясняет простым языком:
- `ema20`, `sma50`, `sma200` (ось «Тренд»);
- `volume` (RVOL), `obv` (Pro Clean OBV) (ось «Объём и деньги»);
- `rsi` (Pro RSI 14 + режимные зоны) (ось «Импульс»);
- `atr` (Pro ATR% + перцентиль волатильности) (ось «Волатильность»);
- `rs` (Относительная сила к бенчмарку) (ось «Сила к рынку»).

#### Б. Оценка 5 осей (`evaluateAxisStates` в `chart-signal-guide.ts`)
Все пороги — именованные константы вверху модуля:

1. **Тренд (`trend`, `toggleId: "sma200"`):**
   - `< 20` баров → `unavailable`.
   - **ATR-нормированный детектор боковика (`isFlat`):**
     - если есть `ema20[t]`, `ema20[t-5]`, `sma50[t]` и `robustAtr > 0`:
       - `slopeAtr = Math.abs(ema20[t] - ema20[t - 5]) / (5 * robustAtr)`;
       - `spreadAtr = Math.abs(ema20[t] - sma50[t]) / robustAtr`;
       - `isFlat = slopeAtr < 0.08 && spreadAtr < 0.6`.
   - При наличии `sma200`:
     - `isFlat` → `neutral` («Боковик / плоский тренд», «EMA 20 и SMA 50 сплелись в пределах 0,6 ATR»);
     - `close > sma200 && ema20 > sma50 && close >= ema20` → `bullish` («Устойчивый рост», `+X,X % к SMA 200`);
     - `close > sma200 && close < ema20` → `caution` («Откат в растущем тренде»);
     - `close <= sma200 && ema20 < sma50 && close <= ema20` → `bearish` («Нисходящий тренд»);
     - иначе → `neutral` («Переходная фаза / отскок»).
   - При `50..199` барах (нет `SMA 200`): оценка по `EMA 20 / SMA 50` с пометкой «(по EMA20/SMA50, для SMA200 мало баров)».

2. **Волатильность и перегретость (`volatility`, `toggleId: "atr"`):**
   - `robustAtr === null` → `unavailable`.
   - `distAtr = ema20 !== null && robustAtr > 0 ? (close - ema20) / robustAtr : 0`.
   - Текстовый режим по `volRank`: `< 20` «сжатие волатильности (P<20)», `> 80` «всплеск волатильности (P>80)», иначе «нормальный размах (PXX)».
   - `distAtr > 2.0` → `caution` («Цена растянута вверх», `+X,X ATR от EMA 20 · ATR Y,Y % (PXX)`);
   - `distAtr < -2.0` → `caution` («Сильный отрыв вниз», `−X,X ATR от EMA 20 · ATR Y,Y % (PXX)`);
   - `volRank !== null && volRank > 85` → `caution` («Штормовая волатильность», «размах в верхних 15% за полгода — размер позиции лучше уменьшить»);
   - `volRank !== null && volRank < 15` → `neutral` («Сжатие волатильности», «спокойная пружина — часто предшествует сильному движению»);
   - иначе → `neutral` («Спокойный диапазон»).

3. **Импульс (`momentum`, `toggleId: "rsi"` — с адаптивными зонами Кардвелла!):**
   - `rsi === null` → `unavailable`.
   - **Бычий режим** (`close > sma200`, или без `sma200` при `ema20 > sma50`): перекупленность `>= 75`, сильный импульс `55..75`, **зона здорового отката `40..55`**, слабость `< 40` (пояснить в `detail`: «бычий режим зон 40–80»).
   - **Медвежий режим** (`close < sma200` и `ema20 < sma50`): потолок отскока `>= 58` (`caution` — «у потолка отскока в падающем тренде!»), давление продаж `30..58` (`bearish`), перепроданность `<= 30` (`caution`, «медвежий режим зон 20–60»).
   - **Нейтральный / боковик:** классика `>= 70` / `<= 30` / `40..60`.
   - Дописывать направление относительно `EMA 9` (`slope > 0` «ускоряется вверх», `slope < 0` «затухает»).

4. **Объём и деньги (`volume`, `toggleId: "obv"`):**
   - `!hasVolume` → `unavailable` («Нет данных об объёме — оценка строится по цене, тренду, RSI и ATR%»).
   - При наличии `cleanObv` и `volumePro`:
     - `obv > obvMa && (zScore ?? 0) > 0.5` → `bullish` («Приток объёма», `z = +X,XXσ · RVOL ×R`);
     - `obv < obvMa && (zScore ?? 0) < -0.5` → `bearish` («Отток объёма», `z = −X,XXσ · RVOL ×R`);
     - иначе → `neutral` («Баланс объёмов», `RVOL ×R`).
     - Если `isCapped === true` → дописать «Аномальный объём последнего бара сглажен фильтром ×3».

5. **Относительная сила (`rs`, `toggleId: "rs"`):**
   - `< 21` баров → `unavailable`.
   - `rsDelta20 = (rsLast / rs20Ago - 1) * 100`: `> 2%` `bullish` («Сильнее бенчмарка»), `< -2%` `bearish` («Слабее бенчмарка»), иначе `neutral`.

#### В. 7 меж-индикаторных правил корреляции и конфликтов (`evaluateConfluence`)
Возвращаются до 3 наиболее важных карточек `ConfluenceInsight[]` (`confirm` | `opportunity` | `warning` | `conflict`):

1. **`confirmed_uptrend` (`confirm`):** `trend === "bullish"` И `rsi >= 50 && rsi < 75` И `(!hasVolume || volumeTone === "bullish")`.
   - *«Подтверждённый рост: тренд, импульс и поток объёма согласованы.»*
2. **`healthy_pullback` (`opportunity`):** `close > sma200` И `(close <= ema20 || Math.abs(distAtr) <= 1.0)` И `rsi >= 40 && rsi <= 54` И `(!hasVolume || (obvZScore ?? 0) > -1.0)`.
   - *«Здоровый откат в росте: цена остыла к EMA 20, RSI в бычьей зоне поддержки 40–54, а деньги из бумаги не выходят.»*
3. **`overheated_chase` (`warning`):** `(trend === "bullish" || close > ema20)` И `(distAtr > 2.0 || rsi >= 75)`.
   - *«Перегретый вход: цена ушла на +X,X ATR от EMA 20 или RSI ≥ 75 — покупка вдогонку несёт высокий риск коррекции к средней.»*
4. **`weak_rally_conflict` (`conflict`):** цена у 20-барного максимума (`close >= maxHigh20 * 0.99` и `close > ema20`), НО есть подтверждённый конфликт:
   - `(hasVolume && volumeTone === "bearish")` ИЛИ `(hasVolume && rvol !== null && rvol < 0.65 && (rsiSlope ?? 0) < 0)` ИЛИ `(rsi < rsi20Ago - 4 && close > close20Ago * 1.02)`.
   - *«Конфликт цены и потока: цена у максимумов, но объём (RVOL / Clean OBV) или импульс ослабевают — рост хуже подтверждён деньгами.»*
5. **`hidden_accumulation` (`opportunity`):** цена у 20-барного минимума (`close <= minLow20 * 1.02` и `close < ema20`), НО `(hasVolume && volumeTone === "bullish")` ИЛИ `(rsi > rsi20Ago + 4 && close < close20Ago * 0.98)`.
   - *«Признаки скрытого накопления: цена у минимумов, но Clean OBV или RSI уже разворачиваются вверх.»*
6. **`falling_knife_conflict` (`conflict`):** `rsi <= 30` И `trend === "bearish"` И `(!hasVolume || volumeTone !== "bullish")`.
   - *«Конфликт „падающий нож“: RSI перепродан, но в нисходящем тренде (медвежий режим 20–60) без притока объёма перепроданность часто длится долго.»*
7. **`choppy_flat` (`warning`):** `isFlat` И `rsi >= 40 && rsi <= 60` И `(volRank === null || volRank < 60)`.
   - *«Боковик („пила“): средние сплелись (< 0,6 ATR), импульс нейтрален — пересечения средних сейчас часто ложные; ждите выхода из сжатия на объёме (RVOL ≥ 1,8×).»*

#### Г. Сводный вердикт (`overallVerdict`)
Полная детерминированная `if / else if / else` таблица; `availableAxesCount` строго исключает `unavailable`:
- `falling_knife_conflict` ИЛИ (`trend === "bearish"` и `bearishCount >= 2` и `bullishCount === 0`) → `bearish`, `«Подтверждённое снижение»`.
- `weak_rally_conflict` ИЛИ `overheated_chase` → `caution`, `«Перегрев или конфликт сигналов»`.
- `healthy_pullback` → `bullish`, `«Откат в растущем тренде»`.
- `confirmed_uptrend` → `bullish`, `«Подтверждённый рост»`.
- Иначе → `neutral`, `«Смешанные сигналы / ожидание»`.

---

## 3. Интеграция в UI и Lightweight Charts v5

### 3.1 `useChartIndicators.ts` (разгрузка `ChartView.vue`)
- Сохраняет выбор пользователя в `localStorage["invest.chart.indicators.v1"]` (`try/catch` + валидация полей).
- Дефолт первого запуска (чистый экран): `ema20: true`, `sma50: false`, `sma200: true`, `volume: true`, `obv: false`, `rsi: false`, `atr: true`, `obvMode: "cumulative"`, `obvWeight: "hybrid"`, `obvVolCap: true`.
- Строит `O(1)` `Map<string, ...>`-индексы для `ChartFloatingLegend.vue` и `computed` `signalReport`.

### 3.2 `chart-render-panes.ts` и `useChartRender.ts` (LWC v5 guardrails!)
1. **Pro Volume (`pane 0`, `priceScaleId: "volume"`, `scaleMargins: { top: 0.82, bottom: 0 }`):**
   - `HistogramSeries` с 3-уровневой прозрачностью по `tier` (`high` RVOL ≥ 1.8× — насыщенный, `normal` — средний, `low` ≤ 0.6× — приглушённый) + `LineSeries` устойчивой базы `base`.
2. **Стабильные нижние панели (`obv`, `rsi`, `rs`) строго через `IPaneApi.setVisible(boolean)`:**
   - **Никогда** `removePane()` и **никогда** `timeScale.rightOffset` / `handleScroll` в `applyTheme()`.
   - **`obv`:** `obvLine` (`volume` в `cumulative`, `precision: 1` в `flowPct`) + `obvMaLine` + `obvBbUpper/Lower` (пунктир) + в `flowPct` горизонтальные линии `0` и `±25` (+ сохранить маркеры `OBV-iCalc`, если они на `b9d7420`).
   - **`rsi`:** `rsiLine` (диапазон `0..100` через `autoscaleInfoProvider`) + `rsiSignalLine` (`EMA 9`) + уровни `70 / 50 / 30` (пунктир).
   - **`rs`:** без регрессии `priceFormat`.
   - `setStretchFactor`: `pane 0 = 4`, каждая видимая нижняя панель `= 1`.

### 3.3 UI-компоненты (0 `onXxx`-пропов, 0 layout shift)
- **`ChartIndicatorsPopover.vue`:** группировка по 5 осям, кнопка справки `?` (аккордеон — 1 открыта одновременно), под-настройки `Clean OBV` (`Накоп.` / `Поток %`, `Фильтр ×3`, `Гибрид CLV`), предупреждение при `lowerPanesCount >= 3`.
- **`ChartSignalPanel.vue`:** открывается кнопкой `Сигналы` в `ChartToolbar.vue` (с цветной точкой сводного статуса), плавает справа поверх `.tv-stage` (`z-index: 25`, `backdrop-filter: blur(8px)`), показывает: шапку со сводкой и `N/M` осей → карточки связок/конфликтов → 5 осей с числами и кнопкой `Показать` (в 1 клик включает индикатор) → дисклеймер (`role="note"`).
- **`ChartFloatingLegend.vue`:** `ATR X,X % (PXX)`, `RSI XX,X`, `Clean OBV` (+ бейдж `CAP` на спайках), `V <объём> (×RVOL)`.
- **Приоритет `Escape` в `ChartView.vue`:** поповер индикаторов / панель `Сигналы` → инструмент рисования / выделение → fullscreen.

---

## 4. Проверочные юнит-тесты (обязательные кейсы)

1. **`src/shared/__tests__/clean-obv.test.ts`:**
   - **Нет самозаражения спайка:** 20 баров `vol = 100`, на 21-м `vol = 10_000` → `base = 100`, `cleanVol = 300`, `isCapped = true`; на 22-м `vol = 1000` тоже режется до `300`.
   - **Стартовые бары (`i = 1`):** `vol[0] = 100`, `vol[1] = 1000` → `cleanVol = 300`, `isCapped = true`.
   - **Anti-zero-lockup:** 20 баров `vol = 0`, на 21-м `vol = 500` → `cleanVol = 500`.
   - **Hybrid vs Classic на гэп-сливе:** `prevClose = 100, O = 105, H = 106, L = 101, C = 101, V = 100` → `classic: +100`, `hybrid: 0`.
   - **`flowPct` ∈ `[-100, +100]`** на любых данных; population BB и `zScore`; нулевой объём → `[]`.
2. **`src/shared/__tests__/indicators.test.ts`:**
   - **`volumePro` (устойчивость RVOL):** 20 баров `vol = 100`, 21-й спайк `10_000`, 22-й `vol = 200` → на 22-м `base = 100` (не 595!), `rvol = 2.0`, `tier = "high"`; на `vol = 50` → `tier = "low"`; пустой объём → `[]`.
   - **`rsiPro`:** монотонный рост → `100`, падение → `0`, флэт → `50`; проверка `signal` (`EMA 9`) и `slope = value - signal`.
   - **`atrPro`:** гэп вверх (`prevClose = 100, L = 105, H = 110` → `rawTr = 10`); разовый спайк `TR = 50` при фоне `TR = 2` срезается в `robustAtr` (`robustAtr < atr`); `volRank` на максимуме окна ≈ `100`, на минимуме ≈ `0..5`.
3. **`src/shared/__tests__/chart-signal-guide.test.ts`:**
   - Все 7 корреляционных правил (`confirmed_uptrend`, `healthy_pullback`, `overheated_chase`, `weak_rally_conflict`, `hidden_accumulation`, `falling_knife_conflict`, `choppy_flat`).
   - **Адаптивный режим RSI Кардвелла:** `RSI = 60` в бычьем тренде (`close > SMA200`) → `bullish`, а `RSI = 60` в медвежьем тренде (`close < SMA200, EMA20 < SMA50`) → `caution` («у потолка отскока»).
   - **ATR-детектор боковика:** одинаково определяет `isFlat` на спокойном `RGBI` (`ATR 0.4%`) и на волатильном `BTC` (`ATR 4%`).
   - **Тикер без объёма (`hasVolume = false`)** и **короткий ряд (10 баров):** 0 `NaN`, корректный знаменатель `availableAxesCount`.

---

## 5. Критерии приёмки (DoD — `AGENTS.md §9`, полный)

- [ ] `npm run typecheck` **и** `npm run typecheck:node` — exit 0
- [ ] `npm test` — все тесты зелёные (включая `clean-obv.test.ts`, `indicators.test.ts`, `chart-signal-guide.test.ts`)
- [ ] `npm run build` succeeds → `dist/` + `dist/server/server.js` созданы
- [ ] Все новые и изменённые файлы строго `< 300` строк (`ChartView.vue` `< 245`, `ChartToolbar.vue` `< 230`, `useChartRender.ts` `< 220`, `chart-signal-guide.ts` `< 240`, `chart-indicators.css` `< 150`), все функции `< 80` строк
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → 0; `v-html` = 0; `onXxx`-пропов в Vue SFC = 0; новых npm-зависимостей = 0; тихих `.catch(() => {})` = 0
- [ ] Секреты и бэкенд не затронуты (`AGENTS.md §7`)
- [ ] **LWC v5 инварианты:** переключение `Volume`, `Clean OBV`, `RSI 14`, `RS` и смена `Накоп. ↔ Поток %` **не вызывают скачка шкалы времени**, не сбивают `priceFormat`, не ломают 2D vertical pan и live-обновление минутного контура
- [ ] **Ручной браузерный смок в тёмной И светлой темах:**
  - `SBER.TQBR`: гистограмма RVOL (яркие бары на объёмах `≥ 1.8×`) + линия базы, `Clean OBV` (`Накоп.` и `Поток %` с `0/±25`), `RSI 14 + EMA 9 + 30/50/70`, в `FloatingLegend` по ховеру обновляются `ATR% (PXX)`, `RSI`, `Clean OBV` (`CAP`), `V (×RVOL)`.
  - `xauusd` / `dx.f` (без объёма): `Volume` скрыт, `Clean OBV` показывает «Нет данных об объёме», `RSI`, `ATR%` и `Сигналы` работают корректно без объёма в знаменателе.
  - Поповер `Индикаторы`: справка `?` по каждому индикатору, предупреждение при ≥ 3 панелях, восстановление выбора после `F5`.
  - Панель `Сигналы`: не сдвигает холст, показывает сводку, связки/конфликты, 5 осей с кнопкой «Показать», закрывается по `Escape` до выхода из fullscreen, на `390px` без горизонтального скролла.
- [ ] Диф минимален (`AGENTS.md §6.7`), `shortcut:`-маркеры (если появятся) занесены в `docs/tech-debt.md` (`§6.8`)
- [ ] Отчёт кодера завершается списком пропущенного и оставшихся рисков
