# ТЗ: Этап 3 — Встроенный «Тестер стратегий» (советник `Pro 5-Axis`) на вкладке «График» (ред. 2)

- **Дата:** 2026-12-13
- **Роль:** Architect & TechLead (`docs/ai/architect.md`, `AGENTS.md`)
- **Родмап:** `docs/plan-chart-indicators-roadmap.md` (Этап 3 из 4)
- **База:** `origin/master HEAD 4cbc52f` (принятые Этап 1 + Этап 2, **766 тестов**; `ChartView.vue` 241 / `ChartToolbar.vue` 229 / `useChartRender.ts` 238 / `useChartData.ts` 248 / `chart-trend-indicators.ts` 228).
- **Цель:**
  1. Реализовать прямо в `invest-app` честный, мгновенный (`< 5 мс`) бэктест-движок торгового советника **Pro 5-Axis** (1-в-1 с логикой TradingView-советника: 3 режима входа, 3 режима выхода, 6 A/B тумблеров фильтров, `Long Only` / `Long+Short`, опциональный `Volatility Position Sizing` без плеча, комиссии + проскальзывание).
  2. Обеспечить **нулевой look-ahead bias**: сигнал вычисляется по закрытию бара `i`, ордер исполняется по **`open[i + 1]`** (с проскальзыванием и комиссией).
  3. Добавить сравнение **Strategy vs Buy & Hold**, **70/30 In-Sample / Out-of-Sample проверку** (защита от подгонки), встроенную inline-SVG кривую капитала и просадки, кликабельный журнал сделок (клик скроллит график к дате входа) и маркеры сделок на свечах через официальный `createSeriesMarkers` из `lightweight-charts@^5.4.0`.
- **Новые npm-зависимости:** **0**.
- **Бэкенд (`server/*`) и SQLite:** **0 правок**.

---

## Шаг 0 (обязательный, до первой правки кода)

1. Сверить локальный `HEAD` (ожидается `4cbc52f` или выше) и фактические размеры всех задействованных файлов:

```bash
git log --oneline -10
wc -l src/shared/indicators.ts src/shared/indicators-pro.ts src/shared/obv-icalc.ts \
      src/shared/chart-trend-indicators.ts src/shared/chart-signal-guide.ts \
      src/app/components/ChartView.vue src/app/components/ChartToolbar.vue \
      src/app/components/useChartRender.ts src/app/components/useChartIndicators.ts \
      src/app/components/useChartData.ts src/styles/chart-indicators.css
```

2. **Проверить два критичных стыка с Этапами 1–2:**
   - **Поля `src/shared/obv-icalc.ts`:** посмотреть точные имена полей точек `OBV-iCalc` (значение, MA/сглаживание, z-score/режим потока) и переиспользовать их напрямую в фильтре `useObvFilter` (не дублируя расчёт OBV!).
   - **Существующие вызовы `createSeriesMarkers`:** проверить, к какой серии сейчас привязан `createSeriesMarkers` (в `OBV-iCalc` — на панели OBV или на `candleSeries`). Если на `candleSeries` уже вешаются маркеры дивергенций — **не** создавать второй конфликтующий плагин и не стирать чужие маркеры: объединять/приоритизировать маркеры через единый `ISeriesMarkersPluginApi` на `candleSeries` с обязательной сортировкой по `time` по возрастанию (требование LWC v5).
3. **Ограничения гигиены (обязательно):**
   - Не смешивать Тестер с портфельной вкладкой «Советник» (`AdvisorCalculator.vue`): в UI «Графика» модуль называется **«Тестер стратегий»** (кнопка **`Тестер`**).
   - **НЕ добавлять строки** в `src/styles/chart-workspace.css` (398 стр. > 300) — все стили Тестера вынести в новый `src/styles/chart-backtest.css` (`< 160` стр., импорт в `src/main.ts`).
   - **Запрещён `git add -A` / `git add .`:** стейджить только свои файлы поимённо (в дереве может быть WIP владельца: `server/tv-candles.ts`, `chart-tickers.ts`).
   - Ни один файл не превышает **`300` строк**, ни одна функция — **`80` строк** (`AGENTS.md §6.1`).

---

## 1. Blast Radius и бюджеты строк

| Файл | Бюджет | Изменения |
|---|---:|---|
| `src/shared/chart-backtest-types.ts` | новый → `< 100` | Типы `BacktestConfig`, `BacktestTrade`, `BacktestEquityPoint`, `BacktestMetrics`, `BacktestSplitMetrics`, `BacktestOpenPosition`, `BacktestResult`, пресет `DEFAULT_BACKTEST_CONFIG` |
| `src/shared/chart-backtest-metrics.ts` | новый → `< 180` | Чистый расчёт `computeBacktestMetrics` (Net Profit, CAGR, Max DD, Profit Factor, Win Rate, Payoff, Sharpe, Sortino, Exposure), сравнение с `Buy & Hold` и 70/30 `In-Sample / Out-of-Sample` сплит |
| `src/shared/chart-backtest.ts` | новый → `< 245` | Чистый симулятор `runProBacktest(candles, indicators, config)`: генерация сигналов на закрытии `i`, исполнение на `open[i + 1]` с комиссией и проскальзыванием, `Long/Short`, `Volatility Position Sizing` (без плеча), `equityCurve`, `trades[]`, `openPosition` |
| `src/app/components/useChartBacktest.ts` | новый → `< 165` | Конфиг (`localStorage["invest.chart.backtest.v1"]`), флаги `isOpen` и `showMarkers`, реактивный `result = computed(...)` (считается **только** при `isOpen || showMarkers` — 0 нагрузки в обычном режиме!; сам собирает недостающие Pro-ряды из чистых функций `indicators.ts`/`indicators-pro.ts`/`obv-icalc.ts`/`chart-trend-indicators.ts`, если соответствующие оверлеи выключены на холсте), конвертер `trades → SeriesMarker<Time>[]` (строго отсортированный по `time`!) |
| `src/app/components/ChartBacktestEquitySvg.vue` | новый → `< 135` | Inline-SVG кривая капитала (`Strategy` vs `Buy & Hold`, база = 100%) + полупрозрачная зона просадки (`Drawdown`) + вертикальный пунктир 70/30 OOS; 0 зависимостей, CSS-токены |
| `src/app/components/ChartBacktestDrawer.vue` | новый → `< 250` | Выдвижная панель «Тестер стратегий» поверх `.tv-stage` (`z-index: 26`, не ломает full-bleed) с 3 вкладками: **«Сводка»**, **«Настройки»**, **«Сделки»** + дисклеймер `role="note"`. *(Если файл приближается к 250 стр. — разрешено вынести вкладку настроек в `ChartBacktestSettings.vue` `< 130` стр.)* |
| `src/app/components/useChartRender.ts` | `< 270` | Подключить/согласовать `createSeriesMarkers(candleSeries, [])`, добавить методы `setTradeMarkers(markers)` и `scrollToDate(isoDate)` (центрирование на сделке `±30` баров) |
| `src/app/components/ChartToolbar.vue` | `< 245` | Компактная кнопка **`Тестер`** (рядом с `Сигналы`, `aria-expanded`, индикаторная точка при активных маркерах на графике) |
| `src/app/components/ChartView.vue` | `< 275` | Смонтировать `useChartBacktest` + `<ChartBacktestDrawer>`, прокинуть маркеры в `useChartRender`, включить закрытие шторки в приоритет `Escape` (поповер → шторка Тестера / Сигналов → рисование → fullscreen); если включён `useRsFilter` и открыт Тестер на акции MOEX — дергать ленивый `ensureBenchmark()` *(+ попутный 1-строчный фикс: не подавать кешированный `IMOEX` в `mansfieldRs` для не-MOEX тикеров вроде `dx.f`)* |
| `src/styles/chart-backtest.css` | новый → `< 160` | Изолированные стили `.tv-bt-*` (подключить в `src/main.ts`, `chart-workspace.css` не трогать) |
| `src/shared/__tests__/chart-backtest.test.ts` | новый → `< 250` | Юнит-тесты симулятора и метрик (см. §4) |

---

## 2. Математическая спецификация движка бэктеста (строго без look-ahead!)

### 2.1 Конфигурация (`BacktestConfig`)
```ts
export type EntrySystem = "combined" | "breakout" | "pullback";
export type ExitSystem = "supertrend" | "donchian20" | "both";

export interface BacktestConfig {
  entrySystem: EntrySystem;       // по умолч. "combined"
  exitSystem: ExitSystem;         // по умолч. "supertrend"
  allowShort: boolean;            // по умолч. false (акции/БПИФ MOEX)
  useVolSizing: boolean;          // по умолч. false (100% капитала для честного сравнения с B&H)
  riskPct: number;                // по умолч. 2.0 (% капитала на риск до Pro Supertrend, кап 100%)
  initialCapital: number;         // по умолч. 1_000_000
  commissionPct: number;          // по умолч. 0.05 (MOEX брокер + биржа на сторону)
  slippageBps: number;            // по умолч. 5 (0.05% на сторону)
  useSma200Filter: boolean;       // по умолч. true
  useObvFilter: boolean;          // по умолч. true
  useRvolFilter: boolean;         // по умолч. true (breakout RVOL >= 1.25)
  useAntiChase: boolean;          // по умолч. true (|distAtr| <= 2.5 и RSI < 75 / > 25)
  useFlatFilter: boolean;         // по умолч. true (блок пробоя в боковике с volRank < 30 без RVOL >= 1.8)
  useRsFilter: boolean;           // по умолч. false (Mansfield RS > 0; при отсутствии RS — не блокирует)
  startDate: string | null;       // null = с начала доступной истории после прогрева
  endDate: string | null;
}
```

### 2.2 Честная модель исполнения (`src/shared/chart-backtest.ts`)
На входе `candles: Candle[]` (отсортированы по дате), `timeframe: ChartTf` (`"D" | "W" | "M" | "Y"`, нужен для аннуализации Sharpe/Sortino) и предвычисленные ряды Pro-индикаторов Этапов 1–2.

**Железный инвариант:** сигналы на баре `i` используют данные строго `<= i`, а исполнение ордера происходит **строго на `open[i + 1]`** (если `i + 1 < candles.length`).

**Пошаговый цикл по `i = 0 .. n - 1`:**
1. **Исполнение отложенных ордеров на `open[i]`** (поставленных по итогам бара `i - 1`):
   - **Цена исполнения с проскальзыванием:**
     - Покупка (вход Long / закрытие Short): `fillPrice = candles[i].open * (1 + slippageBps / 10_000)`.
     - Продажа (закрытие Long / вход Short): `fillPrice = candles[i].open * (1 - slippageBps / 10_000)`.
   - **Порядок приоритета:** сначала закрытие открытой позиции (`pendingExit`), затем открытие новой (`pendingEntry`) — исключает одновременные Long+Short.
   - **Комиссия:** `fee = Math.abs(qty * fillPrice) * (commissionPct / 100)`, списывается из капитала при каждом входе и выходе.
   - **Размер позиции (`qty`):**
     - если `!config.useVolSizing`: `notional = cash / (1 + commissionPct / 100)`, `qty = notional / fillPrice`;
     - если `config.useVolSizing`: `stopDist = Math.max(Math.abs(signalClose - signalStLine), signalEffAtr)`, `riskQty = (cash * (riskPct / 100)) / stopDist`, `maxQty = (cash / (1 + commissionPct / 100)) / fillPrice`, `qty = Math.min(riskQty, maxQty)` *(строго без плеча: `qty * fillPrice <= cash`!)*.
   - **Учёт Short без ошибок в знаке:** хранить структуру открытой позиции `{ side: "long" | "short", entryDate, entryIndex, entryPrice, qty, entryFee, entryReason, cashReserve }`:
     - При входе Long: `cashReserve = cash - qty * fillPrice - entryFee` (`>= 0`).
     - При выходе Long: `grossPnl = qty * (fillPrice - entryPrice)`, `netPnl = grossPnl - entryFee - exitFee`, `cash = cashReserve + qty * fillPrice - exitFee`.
     - При входе Short: блокируется залог `notional = qty * fillPrice`, `cashReserve = cash - notional - entryFee`.
     - При выходе Short: `grossPnl = qty * (entryPrice - fillPrice)`, `netPnl = grossPnl - entryFee - exitFee`, `cash = Math.max(0, cashReserve + notional + grossPnl - exitFee)` *(защита от ухода капитала ниже 0 при резком росте >100%)*.
   - При закрытии зафиксировать `BacktestTrade`:
     `{ id, side, entryDate, exitDate, entryPrice, exitPrice, qty, entryReason, exitReason, pnlRub, pnlPct, feesRub, barsHeld }`, где `pnlPct = (netPnl / (qty * entryPrice)) * 100`.
2. **Оценка рыночной стоимости (Mark-to-Market) по `close[i]`:**
   - Long: `equity = cashReserve + qty * close[i]`;
   - Short: `equity = Math.max(0, cashReserve + qty * (2 * entryPrice - close[i]))`;
   - Flat: `equity = cash`.
   - Записать точку в `equityCurve` начиная с **первого активного бара** (после `startDate` и прогрева индикаторов, напр. первый бар, где `supertrend.value !== null` и `i >= 55` или `minWarmup`):
     `{ date, strategyPct, buyHoldPct, drawdownPct, inPosition }`, где `strategyPct = (equity / initialCapital - 1) * 100`, `buyHoldPct = (close[i] / firstActiveClose - 1) * 100` — сравнение с Buy & Hold стартует строго с **одного и того же бара**!
3. **Генерация сигналов на закрытии бара `i` (только если `i + 1 < n` и бар в активном окне `[startDate, endDate]`):**
   - **Фильтры (1-в-1 с TradingView-советником):**
     - `sma200Long = !useSma200Filter || (sma200 !== null ? close > sma200 : (ema20 !== null && sma50 !== null ? ema20 > sma50 : true))`
     - `obvLong = !useObvFilter || !hasVol || isObvBullish(obvPoint)` *(по `obv-icalc.ts`: поток/значение выше MA или не в медвежьей зоне; сверить точные поля в Шаге 0!)*
     - `rvolOk = !useRvolFilter || !hasVol || (rvol ?? 1) >= 1.25`
     - `antiChLong = !useAntiChase || (distAtr <= 2.5 && (rsi ?? 50) < 75)`
     - `flatBreakOk = !useFlatFilter || !(isFlat && (volRank ?? 50) < 30) || (hasVol && (rvol ?? 0) >= 1.8)`
     - `rsLong = !useRsFilter || mansfieldPct === null || mansfieldPct > 0`
   - **Триггер Breakout Long:** `(dc.bullBreak || (st.flipped && st.dir === 1)) && st.dir === 1 && rvolOk && flatBreakOk` (при `entrySystem === "combined" || "breakout"`).
   - **Триггер Pullback Long:** `sma200Long && st.dir === 1 && ema20 !== null && (low <= ema20 * 1.005 || Math.abs(distAtr) <= 0.8) && close > ema20 && rsi !== null && rsi >= 40 && rsi <= 58 && rsiSlope > 0 && prevRsi !== null && prevRsiSig !== null && prevRsi <= prevRsiSig` (при `entrySystem === "combined" || "pullback"`).
   - Финальный вход Long: `(breakoutLong || pullbackLong) && sma200Long && obvLong && antiChLong && rsLong`.
   - Симметричные триггеры для Short (только при `allowShort === true`).
   - **Триггер выхода Long:**
     - `"supertrend"` → `st.flipped && st.dir === -1`;
     - `"donchian20"` → `dc.exitLow !== null && close < dc.exitLow`;
     - `"both"` → любая из двух.
   - Поставить `pendingExit` / `pendingEntry` на бар `i + 1`.
4. **Конец истории:** если позиция осталась открытой на последнем баре — **не** закрывать её фиктивно в `trades[]`, а вернуть в `openPosition: { side, entryDate, entryPrice, currentPrice, unrealizedPct, barsHeld }` (в `equityCurve` её плавающий PnL уже учтён).

---

### 2.3 Метрики и 70/30 Out-of-Sample проверка (`src/shared/chart-backtest-metrics.ts`)

1. **Основные метрики (`computeBacktestMetrics`):**
   - `netProfitPct`, `buyHoldPct`, `alphaPct = netProfitPct - buyHoldPct`;
   - `cagrPct`: `(finalEquity / initialCapital) ** (365.25 / calendarDays) - 1` (при `calendarDays < 30` или `finalEquity <= 0` → `null`);
   - `maxDrawdownPct` и `buyHoldMaxDrawdownPct` (неположительные, напр. `−14,2 %` vs `−48,5 %`);
   - `profitFactor`: `grossProfit / Math.abs(grossLoss)` (`null` если нет убыточных сделок при `grossProfit > 0`, `0` при 0 сделок);
   - `winRatePct`, `avgWinPct`, `avgLossPct`, `payoffRatio = avgLossPct < 0 ? avgWinPct / Math.abs(avgLossPct) : null`;
   - `sharpe` и `sortino`: по барным доходностям `equityCurve`, аннуализированы по числу баров в год (`D: 252`, `W: 52`, `M: 12`, `Y: 1`), `rf = 0` для сопоставимости с TradingView Strategy Tester (`null` при `< 5` баров или нулевой дисперсии);
   - `exposurePct`: доля активных баров с открытой позицией (`0..100%`);
   - `totalTrades`, `totalFeesRub`.
2. **In-Sample (70%) / Out-of-Sample (30%) сплит:**
   - Делит `equityCurve` на индексе `splitIdx = Math.floor(equityCurve.length * 0.7)` (`splitDate = equityCurve[splitIdx].date`).
   - Сделки делятся по `exitDate < splitDate` (IS) и `exitDate >= splitDate` (OOS) — без дублирования, `is.tradesCount + oos.tradesCount === totalTrades`.
   - Для обеих половин считаются: `netProfitPct` (прирост equity на участке), `buyHoldPct` (прирост B&H на участке), `maxDrawdownPct`, `profitFactor`, `tradesCount`.
   - Если `oos.tradesCount < 3` → флаг `oosLowSample: true` (в UI пометка «Мало сделок на OOS-участке — переключитесь на Дневной ТФ»).

---

## 3. UI и интеграция в «График»

### 3.1 `ChartBacktestDrawer.vue` и `ChartBacktestEquitySvg.vue`
- **Позиционирование:** выдвижная панель внизу `.tv-stage` (`position: absolute; left: 8px; right: 8px; bottom: 8px; height: min(320px, 52%); z-index: 26;`) с фоном из CSS-токенов, бордером и кнопкой `×` — **не сдвигает холст и не ломает full-bleed**. На `< 640px` — `height: 62%`, без горизонтального скролла.
- **Шапка шторки:**
  - Заголовок `Тестер стратегий · <TICKER> (<TF>)`
  - 3 вкладки (`role="tablist"`): `Сводка`, `Настройки`, `Сделки (N)`
  - Тумблер **`Сделки на графике`** (показывает/скрывает маркеры сделок на свечах)
  - Кнопка `×`
- **Вкладка «Сводка»:**
  - 6 компактных KPI-карточек: `Доходность (vs B&H)`, `Макс. просадка (vs B&H)`, `Profit Factor`, `Win Rate / Payoff`, `Sharpe / Sortino`, `Время в рынке (Exposure)`.
  - Рядом — `ChartBacktestEquitySvg.vue` (2 линии: `--color-primary` Стратегия, пунктир `--color-text-muted` Buy & Hold + полупрозрачная заливка просадки + вертикальный пунктир 70/30 OOS с подписью `OOS 30%`).
  - Компактная 2-строчная таблица `In-Sample (70%)` / `Out-of-Sample (30%)` + плашка текущей открытой позиции (если `openPosition !== null`).
  - Дисклеймер (`role="note"`): *«Историческая симуляция по ценам открытия следующего бара (open+1) с учётом комиссий; не является гарантией доходности и ИИР.»*
- **Вкладка «Настройки»:**
  - Селекторы `Вход` (`Combined / Breakout / Pullback`), `Выход` (`Pro Supertrend / Donchian 20 / Оба`), чекбоксы `Шорты`, `Волатильностный размер (риск %)`, поля `Комиссия %`, `Проскальзывание (bps)`.
  - Сетка из 6 A/B чекбоксов фильтров (`SMA 200`, `Clean OBV`, `RVOL ≥ 1.25×`, `Анти-перегрев`, `Анти-боковик`, `Mansfield RS > 0`) — переключение мгновенно пересчитывает метрики и маркеры!
  - Кнопка `Сбросить по умолчанию`.
- **Вкладка «Сделки»:**
  - Таблица (`№`, `Тип`, `Вход`, `Выход`, `Причина`, `PnL %`, `Баров`) — сортировка от новых к старым.
  - Клик по строке → эмитит `focusDate(trade.entryDate)` → `scrollToDate` центрирует график на `±30` барах вокруг даты входа.

### 3.2 Маркеры сделок и навигация в `useChartRender.ts` (LWC v5)
- В `mount()`: использовать единый `createSeriesMarkers(candleSeries, [])` (с учётом проверки Шага 0 — если `candleSeries` уже имеет плагин маркеров от `OBV-iCalc`, согласовать объединение без конфликта).
- Все маркеры перед передачей в `setMarkers()` **обязательно сортировать по `time` по возрастанию** (требование LWC v5).
- Формат маркеров сделок:
  - Вход Long: `position: "belowBar"`, `shape: "arrowUp"`, `color: theme.upColor`, `text: "Break L" | "Pull L"`.
  - Вход Short: `position: "aboveBar"`, `shape: "arrowDown"`, `color: theme.downColor`, `text: "Break S" | "Pull S"`.
  - Выход: `position: side === "long" ? "aboveBar" : "belowBar"`, `shape: "circle"`, `color: trade.pnlPct >= 0 ? theme.upColor : theme.downColor`, `text: "Exit ±X%"`.
  - При выключенном тумблере или смене тикера очищать маркеры Тестера (`setTradeMarkers([])`).
- `scrollToDate(isoDate)`: находит индекс `idx` в текущих `candles` (точное совпадение или ближайшая дата `>= isoDate`) и вызывает `chart.timeScale().setVisibleLogicalRange({ from: idx - 30, to: idx + 30 })`.

---

## 4. Проверочные юнит-тесты (`src/shared/__tests__/chart-backtest.test.ts`)

1. **Строгий анти-look-ahead (`open[i + 1]`):**
   - Синтетический ряд, где сигнал входа формируется на баре `k` (`close[k] = 100`), а на баре `k + 1` гэп вверх (`open[k + 1] = 110`):
   - Проверить, что `trade.entryDate === candles[k + 1].date` и `trade.entryPrice === 110 * (1 + slippageBps / 10_000)` — **никогда** не `100`.
2. **Точность комиссий, проскальзывания и PnL:**
   - 1 сделка Long (`open_in = 100`, `open_out = 120`, `commissionPct = 0.1`, `slippageBps = 0`, `initialCapital = 100_000`):
   - Проверить точные `feesRub`, `pnlRub`, `pnlPct` (`1e-4`), и что `finalEquity === initialCapital + pnlRub`.
3. **Короткая позиция (`allowShort = true`):**
   - Вход Short по `100`, выход по `80` → `pnlPct > 0` (~`+20%` минус комиссии), `equity` растёт; выход по `120` → `pnlPct < 0`.
4. **Volatility Position Sizing без плеча:**
   - При `riskPct = 2%` и узком стопе (`stopDist = 0.5%`) `qty * fillPrice <= cash` (кап 100%, без плеча!).
   - При широком стопе (`stopDist = 10%`) в сделку входит `~20%` капитала.
5. **Метрики и Buy & Hold:**
   - На линейно растущем ряде: `maxDrawdownPct === 0`, `winRatePct === 100`, `profitFactor === null`, `exposurePct ∈ [0, 100]`.
   - На ряде с обвалом `−50%`: выход по `Pro Supertrend` даёт `|maxDrawdownPct| < |buyHoldMaxDrawdownPct|`.
6. **70/30 OOS сплит и краевые случаи:**
   - `inSample.tradesCount + outOfSample.tradesCount === totalTrades` (разделение по `exitDate` без дублей).
   - Короткий ряд (`< 20` баров) → `trades: []`, без `NaN` и исключений.
   - Тикер без объёма (`hasVolume = false`) с включёнными `useObvFilter: true, useRvolFilter: true` → фильтры объёма не блокируют бэктест в 0 сделок.

---

## 5. Критерии приёмки (DoD — `AGENTS.md §9`, полный)

- [ ] `npm run typecheck` **и** `npm run typecheck:node` — exit 0
- [ ] `npm test` — все тесты зелёные (`> 766`, включая `chart-backtest.test.ts`)
- [ ] `npm run build` succeeds → `dist/` + `dist/server/server.js` созданы
- [ ] Все новые и изменённые файлы строго **`< 300` строк**, все функции **`< 80` строк**; `chart-workspace.css` не тронут
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → `0`; `v-html` = `0`; `onXxx`-пропов = `0`; новых npm-зависимостей = `0`; тихих `.catch(() => {})` = `0`
- [ ] Бэкенд (`server/*`), SQLite и секреты не затронуты (`AGENTS.md §7`); файлы закоммичены **поимённо** (чужой WIP не тронут)
- [ ] **Ручной браузерный смок (тёмная + светлая тема):**
  - На `SBER.TQBR` (`D`, полная история): кнопка `Тестер` открывает шторку без скачка холста; «Сводка» показывает KPI vs Buy & Hold, SVG-кривую с пунктиром `OOS 30%`, таблицу IS/OOS; переключение A/B галочек в «Настройках» мгновенно пересчитывает метрики и обновляет маркеры на свечах; клик по сделке в «Сделках» скроллит график к дате входа.
  - На `xauusd` (или `dx.f`, без объёма): бэктест работает без зависания в 0 сделок и без `NaN`; на `dx.f` не примешивается кешированный `IMOEX`.
  - Переключение `D ↔ W ↔ M` и смена тикера пересчитывают бэктест и очищают старые маркеры без артефактов и без скачка оси времени; `Escape` закрывает шторку Тестера до выхода из fullscreen; на `390px` нет горизонтального скролла; настройки переживают F5 (`localStorage`).
- [ ] Диф минимален (`AGENTS.md §6.7`), `shortcut:`-маркеры занесены в `docs/tech-debt.md` (`§6.8`)
- [ ] Отчёт кодера завершается списком пропущенного и оставшихся рисков
