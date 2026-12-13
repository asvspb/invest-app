# ТЗ: Этап 2 — Pro Supertrend, Pro Donchian (55/20), Pro Bollinger + Squeeze и Pro Mansfield RS (ред. 2)

- **Дата:** 2026-12-13
- **Роль:** Architect & TechLead (`docs/ai/architect.md`, `AGENTS.md`)
- **Родмап:** `docs/plan-chart-indicators-roadmap.md` (Этап 2 из 4)
- **База:** `origin/master HEAD 3e5e017` (принятый Этап 1, 751 тест; `ChartView.vue` 239 / `ChartToolbar.vue` 229 / `useChartRender.ts` 219).
- **Цель:**
  1. Добавить оба усиленных трендовых оверлея в синергии: **Pro Supertrend** (Robust ATR + Volatility Floor + Hysteresis) и **Pro Donchian (55/20)** (асимметрия CTA + ATR-буфер закрытия + анти-`drop-off`).
  2. Добавить волатильностный канал **Pro Bollinger Bands (20, 2.0) + Keltner Squeeze + Bandwidth Percentile (120)**.
  3. Прокачать панель относительной силы до **Pro Mansfield RS** (`(RS / SMA50 − 1) × 100` вокруг `0`) с ленивой кешированной подгрузкой бенчмарка `IMOEX` для акций MOEX через существующий `/api/chart` (0 новых эндпоинтов).
  4. Расширить движок корреляций (`chart-signal-guide.ts` + `chart-confluence.ts`) до **10 правил** (+ *Squeeze*, *Истинный пробой Donchian + Supertrend + RVOL*, *Лидерство Mansfield RS*) и вывести точную цену отмены идеи (`stopLevel` из `Pro Supertrend`) + позицию в канале Donchian (`posPct`).
- **Новые npm-зависимости:** **0**.
- **Бэкенд (`server/*`) и SQLite:** **0 правок**.

---

## Шаг 0 (обязательный, до первой правки кода)

1. Сверить локальный `HEAD` (ожидается `3e5e017` или выше) и фактические размеры всех модулей, затронутых Этапом 1 и Этапом 2 (см. журнал команд в отчёте кодера).
2. Проверить в `useChartData.ts` и `chart-tickers.ts`, какой идентификатор принимает `/api/chart` для индекса Мосбиржи (подтверждено: `IMOEX` без суффикса; акции — `<SECID>.TQBR`). Использовать **точный** существующий контракт `/api/chart`, не добавляя серверных правок.
3. **Ограничения гигиены (обязательно):**
   - **НЕ добавлять строки** в `src/styles/chart-workspace.css` (уже 398 строк — предсуществующий техдолг); новые стили Этапа 2 класть в отдельный CSS-файл Этапа 1 (контролируя бюджет `< 300` стр.).
   - **Запрещён `git add -A` / `git add .`:** в рабочем дереве может лежать параллельный WIP владельца (`server/tv-candles.ts`, `server/chart-moex.ts`, `chart-tickers.ts`) — стейджить только свои файлы поимённо.
   - Ни один файл не должен превысить **`300` строк**, ни одна функция — **`80` строк** (`AGENTS.md §6.1`).

---

## 1. Blast Radius и бюджеты строк

| Файл | Бюджет | Изменения |
|---|---:|---|
| `src/shared/chart-trend-indicators.ts` | новый → `< 240` | Чистые функции `supertrendPro`, `donchianPro`, `bollingerSqueezePro`, `mansfieldRs` (переиспользуют `applyLag1SpikeCap`, `median` из `indicators.ts` и при необходимости `atrPro` из `indicators-pro.ts`) |
| `src/shared/chart-indicator-guide-text.ts` | `< 160` | Добавить 3 карточки справки `?`: `supertrend`, `donchian`, `bb`; обновить описание `rs` под `Pro Mansfield RS` |
| `src/shared/chart-signal-guide.ts` | `< 250` | Принять опциональные `supertrend`, `donchian`, `bb`, `mansfieldRs`; рассчитать `stopLevel: { price: number; pct: number; dir: 1 \| -1 } \| null` (из `Pro Supertrend`), `donchianPosPct: number \| null`, `isSqueeze: boolean`, `mansfieldPct: number \| null`; передать контекст в `chart-confluence.ts` |
| `src/shared/chart-confluence.ts` | `< 210` | Добавить 3 новых правила корреляции (`true_breakout`, `squeeze_setup`, `rs_leadership`) к 7 правилам Этапа 1 (итого 10; в UI по-прежнему выводится топ-3 по приоритету) |
| `src/app/components/useChartData.ts` | `< 250` | Ленивая загрузка + RAM-кеш дневного бенчмарка `IMOEX` через существующий `/api/chart` (с `AbortController`/защитой от гонки смены тикера); триггер **только** при активной панели `RS` ИЛИ открытой панели «Сигналы» на акциях MOEX (на старте при закрытых `RS`/`Сигналах` — **0 лишних запросов**) |
| `src/app/components/useChartIndicators.ts` | `< 275` | Добавить флаги `supertrend`, `donchian`, `bb` (все **выкл. по умолчанию**, чтобы холст оставался чистым; сохраняются в `localStorage`) и `rsMode: "mansfield" \| "classic"` (по умолчанию `"mansfield"`); вычисление 4 новых рядов и `Map`-индексов |
| `src/app/components/chart-render-overlays.ts` | новый → `< 190` | Отдельный менеджер ценовых оверлеев Этапа 2: `Pro Supertrend` (2 серии с `WhitespaceData`-разрывом), `Pro Donchian 55/20` (3 линии), `Pro BB` (2 линии) — `mount`/`render`/`applyTheme`/`dispose` |
| `src/app/components/chart-render-panes.ts` | `< 255` | В панели `rs` поддержать два режима через `visible: boolean` без `removePane()`: `Mansfield RS` (`HistogramSeries` вокруг `0` + `createPriceLine(0)`) и `Classic RS` (`rsLine` + `rsSma50Line`) |
| `src/app/components/useChartRender.ts` | `< 245` | Подключить `chart-render-overlays.ts` в `mount`/`render`/`applyTheme`/`dispose` |
| `src/app/components/chart-theme.ts` | `< 175` | Токен-цвета для `Supertrend` (bull/bear), `Donchian` (entry/exit), `BB` (normal/squeeze), `Mansfield RS` (pos/neg) |
| `src/app/components/chart-view-model.ts` + `ChartFloatingLegend.vue` | `< 240` / `< 185` | Вывести в легенде при включении: `ST <цена>`, `DC <hi>/<lo>`, `BB %B` (+ бейдж `SQZ` при сжатии), `MRS ±X,X%` |
| `src/app/components/ChartIndicatorsPopover.vue` | `< 255` | Добавить чекбоксы `Pro Supertrend`, `Pro Donchian 55/20`, `Pro BB + Squeeze` со справкой `?`, переключатель `RS: Mansfield % / Классика` + предупреждение при одновременном включении `BB` и `Donchian` («График свечей может быть перегружен») |
| `src/app/components/ChartSignalPanel.vue` | `< 240` | Компактная строка **«Уровень отмены идеи (Pro Supertrend)»** (`<цена> (±X,X %)`) + позиция в канале Donchian (`DC XX %`) + бейдж `Squeeze` при сжатии |
| `src/shared/__tests__/chart-trend-indicators.test.ts` | новый → `< 240` | Юнит-тесты на `supertrendPro`, `donchianPro`, `bollingerSqueezePro`, `mansfieldRs` |
| `src/shared/__tests__/chart-signal-guide.test.ts` | `< 290` | Тесты на `true_breakout`, `squeeze_setup`, `rs_leadership`, `stopLevel` и отсутствие `NaN` без `IMOEX` |

> Если любой из файлов приближается к 260–280 строкам — дробить чистые хелперы сразу, не доводя до потолка 300.

---

## 2. Математическая спецификация (`src/shared/chart-trend-indicators.ts`)

### 2.1 `supertrendPro(candles, opt?)`
- **Параметры по умолчанию:** `atrLen = 14`, `mult = 3.0`, `floorWindow = 60`, `floorFactor = 0.75`, `hystFactor = 0.25`.
- **Выход:** `SupertrendPoint = { date: string; value: number | null; dir: 1 | -1; effAtr: number | null; flipped: boolean }`.
- **Алгоритм:**
  1. Посчитать `rawTr` и `cleanTr = applyLag1SpikeCap(rawTr, 20, 3.0).map(x => x.clean)` + `robustAtr` (сглаживание Уайлдера по `cleanTr` за `atrLen`; переиспользовать `atrPro` из `indicators-pro.ts` или единый хелпер, не дублируя формулу TR/RMA).
  2. На каждом баре `i`:
     - `medTr60`: медиана последних `min(i + 1, floorWindow)` значений `cleanTr` (строго срез `0..i`, без look-ahead).
     - **`effAtr = Math.max(robustAtr ?? cleanTr[i], floorFactor * medTr60)`** *(Volatility Floor — не даёт линии прилипнуть к свечам в узком боковике)*.
     - `hl2 = (c.high + c.low) / 2`, `basicUp = hl2 + mult * effAtr`, `basicDn = hl2 - mult * effAtr`.
     - **Защёлка (строго по `prevDir`, чтобы мелкий прокол не сбрасывал защёлку до срабатывания гистерезиса):**
       - `lower = prevDir === 1 ? Math.max(basicDn, prevLower) : basicDn`
       - `upper = prevDir === -1 ? Math.min(basicUp, prevUpper) : basicUp`
     - **Гистерезис переключения (`hyst = hystFactor * effAtr`):**
       - если `prevDir === 1`: переворот в `-1`, только если `close < lower - hyst` ИЛИ (`close < lower && prevClose < prevLower`);
       - если `prevDir === -1`: переворот в `1`, только если `close > upper + hyst` ИЛИ (`close > upper && prevClose > prevUpper`).
     - `value = dir === 1 ? lower : upper`; `flipped = dir !== prevDir`.
     - Первые `atrLen - 1` баров: `value = null`, `effAtr = null` (прогрев без мусорных линий).
     - На первом валидном баре (`i === atrLen - 1`): инициализировать `dir = close >= hl2 ? 1 : -1`, `lower = basicDn`, `upper = basicUp`, `flipped = false`.

### 2.2 `donchianPro(candles, entryLen = 55, exitLen = 20, robustAtrSeries?)`
- **Выход:**
  ```ts
  export interface DonchianPoint {
    date: string;
    entryHigh: number | null; // max(high[i-entryLen .. i-1]) — строго lag-1!
    entryLow: number | null;  // min(low[i-entryLen .. i-1])
    exitHigh: number | null;  // max(high[i-exitLen .. i-1])
    exitLow: number | null;   // min(low[i-exitLen .. i-1])
    mid: number | null;
    posPct: number | null;    // [0..100] позиция close внутри [entryLow, entryHigh] (clamp 0..100)
    bullBreak: boolean;       // close > entryHigh + 0.15 * robustAtr && !hiDropped
    bearBreak: boolean;       // close < entryLow - 0.15 * robustAtr && !loLifted
    isDropOff: boolean;       // граница сместилась ступенькой из-за выпадения старого экстремума
  }
  ```
- **Анти-`drop-off` правило:**
  - `hiDropped = prevEntryHigh !== null && entryHigh !== null && entryHigh < prevEntryHigh`;
  - `loLifted = prevEntryLow !== null && entryLow !== null && entryLow > prevEntryLow`;
  - `isDropOff = hiDropped || loLifted`;
  - `bullBreak` требует `entryHigh !== null && atr !== null && close > entryHigh + 0.15 * atr && !hiDropped` (если верхняя граница сама упала ступенькой при выпадении старого пика 55 баров назад, ложный пробой отсекается!);
  - `bearBreak` симметрично требует `entryLow !== null && atr !== null && close < entryLow - 0.15 * atr && !loLifted`.

### 2.3 `bollingerSqueezePro(candles, len = 20, bbMult = 2.0, kcMult = 1.5, rankWindow = 120, robustAtrSeries?)`
- **Выход:** `BollingerPoint = { date: string; basis: number | null; upper: number | null; lower: number | null; percentB: number | null; bandwidth: number | null; bwRank: number | null; isSqueeze: boolean }`.
- **Алгоритм:**
  - `basis = SMA(close, len)`, `sd = population stdev(close, len)` (деление на `N`), `upper = basis + bbMult * sd`, `lower = basis - bbMult * sd`.
  - `kcBasis = EMA(close, len)`, `kcUp = kcBasis + kcMult * robustAtr`, `kcDn = kcBasis - kcMult * robustAtr`.
  - `isSqueeze = upper !== null && lower !== null && kcUp !== null && kcDn !== null && upper < kcUp && lower > kcDn`.
  - `bandwidth = basis !== null && basis > 0 && upper !== null && lower !== null ? ((upper - lower) / basis) * 100 : null`.
  - `bwRank` — перцентиль (`0..100`) текущего `bandwidth` среди последних `min(validCount, rankWindow)` не-null значений (выдаётся при `>= 20` валидных точках, иначе `null`).
  - `percentB = upper !== null && lower !== null ? (upper > lower ? (close - lower) / (upper - lower) : 0.5) : null`.

### 2.4 `mansfieldRs(assetCandles, benchCandles, smaPeriod = 50)`
- **Выход:** `MansfieldRsPoint = { date: string; ratio: number; ratioSma: number | null; mansfieldPct: number | null }`.
- Выровнять `asset` и `bench` по общим датам (как в `relativeStrength`).
- `ratio = asset.close / bench.close` (пропускать бары с `bench.close <= 0` или `!Number.isFinite`).
- `ratioSma = SMA(ratio, smaPeriod)` (первая валидная точка на индексе `smaPeriod - 1`).
- **`mansfieldPct = ratioSma !== null && ratioSma > 0 ? (ratio / ratioSma - 1) * 100 : null`** — строго центрирована вокруг `0`, полностью инвариантна к дате начала графика.

---

## 3. Новые правила корреляции (`src/shared/chart-confluence.ts` + `chart-signal-guide.ts`)

Добавить к 7 правилам Этапа 1 ещё 3 (итого **10**, в UI по-прежнему выводится **топ-3** по приоритету):

8. **`true_breakout` (`confirm`):** `donchian.bullBreak === true` И `supertrend.dir === 1` И `(!hasVolume || (rvol !== null && rvol >= 1.3))`.
   - Текст: *«Истинный пробой структуры: закрытие выше 55-барного диапазона (+0,15 ATR, без артефакта drop-off) подтверждено Pro Supertrend и объёмом.»*
9. **`squeeze_setup` (`opportunity`):** `bb.isSqueeze === true` И `(bb.bwRank === null || bb.bwRank <= 25)`.
   - Текст: *«Сжатие волатильности (Squeeze): полосы Боллинджера зашли внутрь канала Кельтнера — пружина сжата, вероятен сильный направленный выход (следите за Clean OBV и пробоем границ).»*
10. **`rs_leadership` (`confirm` / `warning`):** при наличии `mansfieldPct !== null`:
    - если `mansfieldPct > 2.0` и `trend === "bullish"` → `confirm`: *«Лидер рынка: актив системно обгоняет бенчмарк (Mansfield RS +X,X %).»*
    - если `mansfieldPct < -3.0` и `trend === "bullish"` → `warning`: *«Отстающий рост: бумага растёт, но слабее рынка (Mansfield RS −X,X %).»*

В `chart-signal-guide.ts` и `ChartSignalPanel.vue`:
- Рассчитывать `stopLevel` из последнего валидного `supertrendPro`: `{ price: st.value, pct: ((st.value - close) / close) * 100, dir: st.dir }`.
- В `ChartSignalPanel.vue` под вердиктом вывести компактную строку:
  - **Уровень отмены идеи (Pro Supertrend):** `<цена> (±X,X %)` · `DC XX %` (если есть `posPct`) · бейдж `Squeeze` (если `isSqueeze === true`).
- Все новые поля опциональны: если тикер короткий (`< 55` баров) или без `IMOEX`, панель работает без `NaN` и без пустых/сломанных блоков.

---

## 4. LWC v5 правила рендера (`chart-render-overlays.ts` и `chart-render-panes.ts`)

1. **`Pro Supertrend` без диагональных перемычек:**
   - 2 отдельные `LineSeries` на `pane 0`: `stBullSeries` (`--color-success`, `lineWidth: 2`) и `stBearSeries` (`--color-danger`, `lineWidth: 2`).
   - На каждом баре:
     - если `p.value === null` → в обе серии `{ time }` (`WhitespaceData`);
     - если `p.dir === 1` → в `stBullSeries` `{ time, value: p.value }`, в `stBearSeries` **`{ time }`**;
     - если `p.dir === -1` → в `stBearSeries` `{ time, value: p.value }`, в `stBullSeries` **`{ time }`**.
   - **Никогда** не передавать `value: null` в `setData()` (урок Этапа 1!).
2. **`Pro Donchian (55/20)`:** 3 тонкие `LineSeries` на `pane 0` (`entryHigh`, `entryLow` полупрозрачный циан `lineWidth: 1`; `exitLine` — `exitLow` при `stDir === 1` или `exitHigh` при `stDir === -1`, пунктиром янтарного цвета). Для баров прогрева (`null`) — пропускать или писать `{ time }`.
3. **`Pro Bollinger Bands`:** 2 тонкие `LineSeries` (`bbUpper`, `bbLower`); при активном сжатии (`isSqueeze === true` на последнем баре) — мягкая подсветка цвета линий + бейдж `SQZ` в легенде.
4. **`Pro Mansfield RS` (панель `rs`):**
   - Режим `"mansfield"`: `HistogramSeries` (столбцы `mansfieldPct`, зелёные при `>= 0` / красные при `< 0`) + горизонтальная нулевая линия через `createPriceLine({ price: 0, ... })` (как в OBV/RSI Этапа 1).
   - Режим `"classic"`: существующие `rsLine` + `rsSma50Line`.
   - Переключение между режимами и скрытие панели `rs` — строго через `series.applyOptions({ visible })` и `IPaneApi.setVisible(boolean)`, **без `removePane()`** и **без `rightOffset`/`handleScroll` в `applyTheme()`**.
5. **Ленивая загрузка `IMOEX` (`useChartData.ts`):**
   - Для акций MOEX (и любых бумаг, не являющихся самим `IMOEX`/`RGBI` и не имеющих встроенного бенчмарка) подгружать `IMOEX` в дневном ряду через `/api/chart` и агрегировать тем же `D→W/M/Y` агрегатором, что и основной график (чтобы `mansfieldRs` работал на всех таймфреймах!).
   - Кешировать в модульном/композабл-кеше в RAM на сессию (чтобы не дёргать `/api/chart` повторно при каждом переключении тикеров).
   - Обязательный `AbortController` + guard на актуальность тикера; ошибка подгрузки `IMOEX` не ломает график (тихий фолбэк: в панели `RS` мягкое сообщение «Бенчмарк недоступен», без тихого `.catch(() => {})` — логировать `console.warn`).

---

## 5. Проверочные юнит-тесты

### 5.1 `src/shared/__tests__/chart-trend-indicators.test.ts`
1. **`supertrendPro`:**
   - Защита от спайка: разовый гэп `TR = 40` при фоне `TR = 2` не раздувает `effAtr` в 20 раз (`effAtr < 5`).
   - Volatility Floor: 60 баров `TR = 4`, затем 15 баров сжатия `TR = 0.5` → `effAtr >= 0.75 * 4 = 3.0` (линия не прилипает к свечам).
   - Гистерезис + защёлка: одиночный прокол `close = lower - 0.1 * effAtr` **НЕ** меняет `dir` и **НЕ** сбрасывает защёлку `lower`; пробой `close < lower - 0.3 * effAtr` ИЛИ 2 закрытия подряд ниже `lower` переключает `dir = -1`, `flipped = true`.
   - Прогрев: первые `atrLen - 1` точек имеют `value === null`.
2. **`donchianPro`:**
   - Строгий lag-1: `entryHigh[i]` не включает `high[i]`.
   - Анти-`drop-off`: пик `200` на баре `i - 55`, максимум `150` на барах `i - 54..i - 1` → на баре `i` `entryHigh` падает `200 → 150`, `isDropOff === true` и **`bullBreak === false`** даже при `close = 152`.
   - Истинный пробой: `entryHigh` стабилен `150`, `close = 150 + 0.2 * atr` → `bullBreak === true`, `isDropOff === false`.
3. **`bollingerSqueezePro`:**
   - Узкий боковик (`sd` мала относительно `robustAtr`) → `isSqueeze === true`, `bwRank < 20`.
   - Резкое расширение диапазона → `isSqueeze === false`, `bwRank > 80`.
4. **`mansfieldRs`:**
   - **Инвариантность к дате старта:** полный ряд (120 баров) и срез того же ряда с 30-го бара дают **идентичный** `mansfieldPct` на всех датах после прогрева (`bar >= 30 + 49`).
   - Обгоняющий актив → `mansfieldPct > 0`, отстающий → `< 0`, нулевой `bench.close` пропускается без `Infinity`/`NaN`.

### 5.2 `src/shared/__tests__/chart-signal-guide.test.ts`
- Тест `true_breakout` (срабатывает при `bullBreak + stDir=1 + rvol>=1.3`, НЕ срабатывает при `rvol < 1.3` при наличии объёмов, срабатывает на тикере без объёма).
- Тест `squeeze_setup` (`isSqueeze && bwRank <= 25`).
- Тест `rs_leadership` (оба варианта: лидер `+3.5 %` → `confirm`, отстающий рост `−4.0 %` → `warning`).
- Тест `stopLevel` (корректная цена, знак `%`, `dir`) и безопасной деградации при `< 55` барах и без `IMOEX`.

---

## 6. Критерии приёмки (DoD — `AGENTS.md §9`, полный)

- [ ] `npm run typecheck` **и** `npm run typecheck:node` — exit 0
- [ ] `npm test` — все тесты зелёные (`> 751`, включая `chart-trend-indicators.test.ts` и расширенный `chart-signal-guide.test.ts`)
- [ ] `npm run build` succeeds → `dist/` + `dist/server/server.js` созданы
- [ ] Все новые и изменённые файлы строго **`< 300` строк**, все функции **`< 80` строк**; `chart-workspace.css` не раздут
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → `0`; `v-html` = `0`; `onXxx`-пропов = `0`; новых npm-зависимостей = `0`; тихих `.catch(() => {})` = `0`
- [ ] Бэкенд (`server/*`), SQLite и секреты не затронуты (`AGENTS.md §7`); файлы закоммичены **поимённо** (без захвата чужого WIP)
- [ ] **Ручной браузерный смок — ОБЕ темы (тёмная И светлая, закрывая также долг Этапа 1 по светлой теме):**
  - `Pro Supertrend` рисуется чистой линией без диагональных перемычек при смене цвета; в `ChartSignalPanel` совпадает цена отмены идеи (`stopLevel`).
  - `Pro Donchian 55/20` и `Pro BB` включаются/выключаются без скачка оси времени; при одновременном включении поповер показывает предупреждение.
  - На `SBER` (или другой акции `TQBR`) панель `RS` лениво подгружает `IMOEX`, рисует `Mansfield RS (%)` столбцами вокруг `0` + линию `0` и переключается на классический `RS + SMA 50`; на тикере `DXY` (`dx.f`) без `IMOEX` — без ошибок и `NaN`.
  - Выбор новых оверлеев и `rsMode` переживает F5 (`localStorage`).
- [ ] Диф минимален (`AGENTS.md §6.7`), `shortcut:`-маркеры занесены в `docs/tech-debt.md` (`§6.8`)
- [ ] Отчёт кодера завершается списком пропущенного и оставшихся рисков
