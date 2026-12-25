ТЗ: Индикатор «Фибоначчи» (автоматические уровни по all-time high / low)
Статус: Архитектурное ТЗ готово к реализации · Дата: 2026-12-25 · Роль: Architect & TechLead (docs/ai/architect.md, AGENTS.md)
База: origin/master HEAD 4f8b5e9 (190 файлов / 1843 теста; watch-list: useChartDrawings.ts = 299/300, useChartRender.ts = 296/300, ChartView.vue = 295/300)
Новые npm-зависимости: 0 (официальный ISeriesPrimitive<Time> из lightweight-charts@^5.4.0)
Бэкенд (server/*) / SQLite / 5-axis ядро / ручной инструмент рисования: 0 правок (TD-49 и TD-50 строго соблюдены)
Поставка: 2 атомарных поимённых коммита (Этап A: чистое ядро + справка + юнит-тесты → Этап B: LWC v5 примитив + подключение в поповер/рендер + смок обеих тем).
0. Шаг 0 кодера (ОБЯЗАТЕЛЕН до первой правки кода)
Контейнер архитектора отстаёт от локального HEAD. До первой правки выполни локально:
Bash
git status --short && git log -10 --oneline
wc -l src/shared/chart-geometry.ts src/shared/chart-indicator-guide-text.ts \
      src/app/components/useChartIndicators.ts src/app/components/ChartIndicatorsPopover.vue \
      src/app/components/chart-render-overlays.ts src/app/components/useChartRender.ts \
      src/app/components/ChartView.vue src/app/components/chart-vp-primitive.ts \
      src/app/components/chart-theme.ts
grep -rn "ChartIndicatorFlags\|DEFAULT_FLAGS\|AXIS_TITLES\|attachPrimitive\|applyLiveBarInPlace" src/app/components/
Сверь по факту локального HEAD:
useChartRender.ts (296/300) и ChartView.vue (295/300) — жёсткий watch-list:
Цель — 0–2 новых строки в каждом из этих файлов за счёт размещения жизненного цикла AutoFibPrimitive внутри chart-render-overlays.ts и вычисления autoFib внутри useChartIndicators.ts.
Если после подключения любой из этих файлов приближается к 298–299 — до коммита вынести вспомогательную логику в тонкий хелпер, не приближая файл к лимиту 300.
useChartDrawings.ts (299/300): НЕ ТРОГАТЬ НИ ОДНОЙ СТРОКИ.
Типизация AXIS_TITLES в ChartIndicatorsPopover.vue и INDICATOR_GUIDE в chart-indicator-guide-text.ts: проверить, не завязан ли AXIS_TITLES на 5-осевой тип SignalAxis из chart-signal-guide.ts. Группа "levels" («Уровни») вводится строго на уровне UI поповера (PopoverAxis = IndicatorAxis | "levels"), не расширяя 5-осевой движок сигналов.
Точная сигнатура fibLevels в src/shared/chart-geometry.ts: убедиться, что fibLevels(p1, p2) принимает { time, price } и возвращает { ratio, price, isExtension }[] (переиспользуем напрямую).
Правило git-гигиены: стейджить строго поимённым git add <файлы> (никогда git add -A / git add .).
🏗 Архитектурный разбор & Blast Radius
Зафиксированные решения по 6 вопросам
#	Вопрос	Решение	Обоснование
1	Сдвиг «на 5 баров левее от пикового значения»	anchorIndex = highIndex (индекс all-time high); startIndex = Math.max(0, anchorIndex - 5). Правая граница линий — до правого края графика (mediaSize.width, луч вправо). При пике в барах 0..4 — кламп к 0. При равных экстремумах — первое вхождение (> / <).	(а) Буквально соответствует «пиковому значению» (ATH); (б) на растущих инструментах (XAUUSD, SBER, IMOEX, BTC) при highIndex === lastIdx (свежий ATH сегодня!) сдвиг на 5 баров влево гарантирует видимую ширину ≥ 5 баров, тогда как min(idxHigh, idxLow) - 5 всегда схлопнулся бы в 0; (в) на падающих инструментах (idxHigh < idxLow) старт от idxHigh - 5 и луч вправо охватывают и пик, и дно, и отскок.
2	Направление сетки и набор уровней	7 внутренних уровней (0, 0.236, 0.382, 0.5, 0.618, 0.786, 1), через fibLevels(p1, p2).filter(l => !l.isExtension) из src/shared/chart-geometry.ts. Направление по хронологии: idxLow <= idxHigh → "up" (p1 = low, p2 = high, 0% на пике, 100% на дне — коррекция вниз); idxHigh < idxLow → "down" (p1 = high, p2 = low, 0% на дне, 100% на пике — восстановление вверх).	Соответствует задаче «строить между ними уровни Фибоначчи» (без отрицательных/вылетевших расширений -0.618/1.618), переиспользует математику chart-geometry.ts (§6.7) и совпадает со стандартом TradingView Auto Fib Retracement.
3	Источник «всего времени», ТФ и живой тик (TD-50)	Расчёт по текущему отображаемому ряду candles (вся загруженная история выбранного ТФ D/W/M/Y). На живом тике — O(1)-гард needsAutoFibLiveUpdate(current, liveBar): если тик не пробил ATH/ATL → 0 вычислений и 0 перерисовок; если пробил → обновление через setState() → requestUpdate(), без series.setData() и без сброса масштаба (TD-50).	Агрегация D → W/M/Y сохраняет глобальные max(high) и min(low) (цены уровней идентичны на всех ТФ), сдвиг на 5 баров в единицах выбранного ТФ остаётся визуально читаемым на W/M/Y, а startDate точно совпадает с барами на timeScale.
4	Архитектура и рендер	Чистая функция в новом src/shared/chart-auto-fib.ts + юнит-тесты. Отрисовка через отдельный ISeriesPrimitive<Time> (src/app/components/chart-auto-fib-primitive.ts, zOrder: "bottom", autoscaleInfo() => null, useMediaCoordinateSpace HiDPI), управляемый из chart-render-overlays.ts. Подписи ${pct}% ${price} у левого края сетки (с прилипанием к x = 6 при прокрутке старта влево и защитой от наложения). Выключен по умолчанию (autoFib: false).	IPriceLine всегда тянется на всю ширину графика (нельзя начать с anchorIdx - 5); 7 LineSeries загрязняют DataLayer, не имеют подписей/заливок и ломают автомасштаб; ISeriesPrimitive уже проверен в chart-vp-primitive.ts и изолирован от hit-test ручных рисунков.
5	UI и место в поповере	Название: «Фибоначчи», флаг autoFib: false в ChartIndicatorFlags / DEFAULT_FLAGS (localStorage["invest.chart.indicators.v1"]). Новая группа в поповере: levels: "Уровни" в AXIS_TITLES (ChartIndicatorsPopover.vue) + справка ? в chart-indicator-guide-text.ts.	Фибоначчи — ценовые уровни, а не трендовые средние; отдельная группа «Уровни» не перегружает «Тренд» и служит точкой роста для полуавтоматического анализа, не затрагивая замороженный 5-осевой SignalAxis.
6	Контракты и ограничения	Все файлы < 300 строк, функции < 80 строк, 0 as any/@ts-ignore/v-html/alert/тихих .catch/onXxx-пропов, переиспользование fibLevels из chart-geometry.ts, watch-list защищён.	Строгое соответствие AGENTS.md §6–§9.
Anti-Scope (строго НЕ трогать)
server/* и схема SQLite (0 правок, TD-49).
src/app/components/useChartDrawings.ts (299/300), src/app/components/chart-primitives.ts, src/app/components/chart-drawing-render.ts (0 правок).
src/shared/chart-geometry.ts (0 правок — только импорт fibLevels).
src/shared/chart-signal-*.ts, src/shared/chart-confluence.ts, src/shared/sector-signals.ts, src/shared/chart-backtest*.ts (0 правок — 5-axis и DSR C4 заморожены).
src/styles/chart-workspace.css, src/ui/theme.ts, src/shared/chart-settings-*.ts (0 правок).
План реализации и бюджеты строк (< 300 стр. / < 80 стр. на функцию)
Коммит 1 (Этап A): Чистое расчётное ядро + справка ? + юнит-тесты
Файл	Статус / Бюджет	Назначение
src/shared/chart-auto-fib.ts	новый < 115	Константы AUTO_FIB_START_OFFSET_BARS = 5, AUTO_FIB_PRICE_EPS, типы AutoFibCandle, AutoFibDirection, AutoFibLevel, AutoFibResult, чистые computeAutoFib, needsAutoFibLiveUpdate, formatAutoFibPrice
src/shared/chart-indicator-guide-text.ts	изм. < 195	Добавить карточку справки ? для autoFib (строго описательный текст без рекомендаций — соблюсти regex-замок indicator-interpretation.test.ts)
src/shared/__tests__/chart-auto-fib.test.ts	новый < 185	Юнит-тесты golden-кейсов G1–G8
Коммит 2 (Этап B): LWC v5 Primitive + подключение в поповер, рендер и живой тик
Файл	Статус / Бюджет	Назначение
src/app/components/chart-auto-fib-primitive.ts	новый < 205	AutoFibPrimitive implements ISeriesPrimitive<Time>: zOrder(): "bottom", autoscaleInfo() => null, Canvas2D рендер в useMediaCoordinateSpace (уровни, мягкие заливки, стартовый вертикальный штрих, подписи с прилипанием и анти-наложением, resolveStartX через timeToIndex + целый logicalToCoordinate), палитра dark/light
src/app/components/useChartIndicators.ts	изм. < 275	autoFib: false в ChartIndicatorFlags / DEFAULT_FLAGS + безопасное чтение из invest.chart.indicators.v1; computed autoFib + onAutoFibLiveTick(bar) с O(1)-гардом
src/app/components/ChartIndicatorsPopover.vue	изм. < 270	Группа levels: "Уровни" в AXIS_TITLES (локальный тип PopoverAxis, не меняя 5-осевой SignalAxis) + строка { key: "autoFib", axis: "levels", label: "Фибоначчи" } в ROWS
src/app/components/chart-render-overlays.ts	изм. < 230	Прикрепить AutoFibPrimitive к mainSeries в mount, обновлять в render/applyTheme, откреплять в dispose, метод setAutoFib(next) для живого тика
src/app/components/useChartRender.ts	изм. ≤ 298 (watch-list!)	Пробросить mainSeries в createOverlayManager и autoFib в overlays.render(...) / live-обновление (≤ +2 строки; при риске > 296 сначала вынести хелпер!)
src/app/components/ChartView.vue	изм. ≤ 297 (watch-list!)	Передать indicators.autoFib.value в рендер и вызвать indicators.onAutoFibLiveTick(quote) в onQuote (≤ +2 строки)
📋 Детальное ТЗ (типы и псевдокод)
1. Чистое ядро (src/shared/chart-auto-fib.ts)
Константы: AUTO_FIB_START_OFFSET_BARS = 5, AUTO_FIB_PRICE_EPS = 1e-12.
Типы:
Ts
export type AutoFibDirection = "up" | "down";

export interface AutoFibCandle {
  date: string;
  high: number;
  low: number;
}

export interface AutoFibLevel {
  ratio: number;      // 0 | 0.236 | 0.382 | 0.5 | 0.618 | 0.786 | 1
  pctLabel: string;   // "0%" | "23.6%" | "38.2%" | "50%" | "61.8%" | "78.6%" | "100%"
  price: number;
}

export interface AutoFibResult {
  direction: AutoFibDirection;
  high: number;
  low: number;
  highIndex: number;
  lowIndex: number;
  highDate: string;
  lowDate: string;
  anchorIndex: number;
  startIndex: number;
  startDate: string;
  endDate: string;
  levels: AutoFibLevel[];
}
Алгоритм computeAutoFib(candles, offsetBars = AUTO_FIB_START_OFFSET_BARS):
Text
если candles.length === 0: вернуть null

maxHigh = -Infinity; highIndex = -1; highDate = ""
minLow  = +Infinity; lowIndex  = -1; lowDate  = ""
lastValidIndex = -1

для i от 0 до candles.length - 1:
  c = candles[i]
  если !c || !c.date || !Number.isFinite(c.high) || !Number.isFinite(c.low): continue
  barHigh = Math.max(c.high, c.low)
  barLow  = Math.min(c.high, c.low)
  lastValidIndex = i

  // Строгие ">" и "<": при равных экстремумах побеждает первое вхождение
  если barHigh > maxHigh: maxHigh = barHigh; highIndex = i; highDate = c.date
  если barLow < minLow:   minLow  = barLow;  lowIndex  = i; lowDate  = c.date

если highIndex < 0 || lowIndex < 0 || lastValidIndex < 0: вернуть null
если maxHigh - minLow <= AUTO_FIB_PRICE_EPS: вернуть null

direction = lowIndex <= highIndex ? "up" : "down"
p1 = direction === "up" ? { time: lowDate, price: minLow }   : { time: highDate, price: maxHigh }
p2 = direction === "up" ? { time: highDate, price: maxHigh } : { time: lowDate, price: minLow }

// Переиспользуем fibLevels из src/shared/chart-geometry.ts (строго 7 уровней [0..1]):
levels = fibLevels(p1, p2)
  .filter(level => !level.isExtension)
  .map(level => ({
    ratio: level.ratio,
    pctLabel: `${Number((level.ratio * 100).toFixed(1))}%`,
    price: level.price,
  }))

safeOffset = Number.isFinite(offsetBars) && offsetBars > 0 ? Math.floor(offsetBars) : 0
anchorIndex = highIndex
startIndex = Math.max(0, anchorIndex - safeOffset)
пока startIndex < highIndex && !candles[startIndex]?.date:
  startIndex += 1
startDate = candles[startIndex]?.date ?? highDate
endDate = candles[lastValidIndex]?.date ?? highDate

вернуть { direction, high: maxHigh, low: minLow, highIndex, lowIndex, highDate, lowDate, anchorIndex, startIndex, startDate, endDate, levels }
Гард живого тика needsAutoFibLiveUpdate(current, liveBar):
Text
если !liveBar || !Number.isFinite(liveBar.high) || !Number.isFinite(liveBar.low): вернуть false
barHigh = Math.max(liveBar.high, liveBar.low)
barLow  = Math.min(liveBar.high, liveBar.low)
если current === null: вернуть barHigh - barLow > AUTO_FIB_PRICE_EPS
вернуть barHigh > current.high || barLow < current.low
Форматирование цены formatAutoFibPrice(price): константные модульные форматтеры (abs >= 1 → до 2 знаков, < 1 → 4 знака, !isFinite → "").
2. LWC v5 Примитив (src/app/components/chart-auto-fib-primitive.ts)
Реализует ISeriesPrimitive<Time>: attached, detached, setState(data, theme), setTheme(theme), autoscaleInfo() => null, paneViews() (стабильный массив из 1 view с zOrder(): "bottom").
Разрешение xStart (resolveStartX, защита от бага LWC v5 вне экрана):
timeScale.timeToCoordinate(startDate) — если конечное число, вернуть его;
иначе idx = timeScale.timeToIndex(startDate, true) → если idx !== null, вернуть timeScale.logicalToCoordinate(idx) (целочисленный idx, т.к. LWC v5 на дробных logical возвращает 0);
fallback по getVisibleLogicalRange(): если startIndex < range.from → вернуть -1 (рисуем от xLeft = 0); если startIndex > range.to → вернуть null (сетка правее видимой области — пропуск).
Canvas2D в useMediaCoordinateSpace (строго в ctx.save(); try { ... } finally { ctx.setLineDash([]); ctx.restore(); }):
xLeft = Math.max(0, rawStartX), xRight = mediaSize.width.
Проецировать уровни через series.priceToCoordinate(level.price) (пропускать level.price <= 0 и y === null || !isFinite(y)).
Между соседними уровнями — мягкая заливка через hexToRgba (alpha = 0.05 dark / 0.06 light).
При rawStartX >= 0 — тонкий вертикальный пунктир [3, 3] (alpha = 0.28) от min(y) до max(y) на x = rawStartX (визуальный маркер старта «−5 баров от пика»).
Горизонтальные линии xLeft → xRight (Math.round(y) + 0.5):
0 и 1: сланец #787b86 / #64748b, пунктир [4, 4], 1 px, alpha 0.85;
0.236: #f23645 / #dc2626, 1 px, alpha 0.72;
0.382: #ff9800 / #d97706, 1 px, alpha 0.78;
0.5: #089981 / #059669, 1.25 px, alpha 0.88;
0.618 (золотое сечение): #2962ff / #1d4ed8, 1.5 px, alpha 0.95;
0.786: #9c27b0 / #7e22ce, 1 px, alpha 0.75.
Подписи ${pctLabel} ${formatAutoFibPrice(price)} в labelX = xLeft + 6, y - 3 (если y < 14 — под линией y + 3), с защитой от наложения (MIN_LABEL_GAP_PX = 13, приоритет 0.618 / 0.5 / 0 / 1 > 0.382 / 0.786 > 0.236).
3. Интеграция (useChartIndicators.ts, ChartIndicatorsPopover.vue, chart-render-overlays.ts)
useChartIndicators.ts: autoFib: false в ChartIndicatorFlags / DEFAULT_FLAGS; при чтении invest.chart.indicators.v1 — autoFib: Boolean(parsed.autoFib); computed autoFib + liveAutoFibOverride (сброс при смене candles/tf) + onAutoFibLiveTick(bar) через needsAutoFibLiveUpdate.
ChartIndicatorsPopover.vue: AXIS_TITLES дополнен локальным ключом levels: "Уровни", в ROWS — { key: "autoFib", axis: "levels", label: "Фибоначчи" }.
chart-render-overlays.ts: владеет AutoFibPrimitive (mount/render/applyTheme/setAutoFib/dispose); в useChartRender.ts и ChartView.vue — только проброс данных и live-обновления (≤ +2 строки, строго без позиционных кортежей в .vue).
🛡 Граничные случаи & Защита архитектуры
Пустой ряд, 1 плоская свеча, постоянный ряд (high === low) → null, 0 NaN.
Пик в барах 0..4 → кламп startIndex = 0; пик на последнем баре (highIndex === lastIdx) → минимум 5 баров ширины + луч вправо.
Битые свечи (NaN, Infinity, high < low) → пропуск / нормализация без порчи валидных экстремумов.
Зум правее startDate → resolveStartX клиппит к xLeft = 0, сетка не пропадает, подписи прилипают к x = 6; прокрутка левее startDate → чистый пропуск рендера.
applyTheme() обновляет цвета примитива без timeScale.rightOffset и handleScroll; живой тик (TD-50) никогда не вызывает series.setData().
Текст справки ? в chart-indicator-guide-text.ts строго описательный (проходит regex-замок «0 рекомендаций» в indicator-interpretation.test.ts).
🧪 Проверочные кейсы (src/shared/__tests__/chart-auto-fib.test.ts)
G1 (Восходящий импульс idxLow < idxHigh): 15 свечей, ATL на i = 2 (100), ATH на i = 10 (200) → direction: "up", startIndex: 5, 7 уровней: 0% → 200, 23.6% → 176.4, 38.2% → 161.8, 50% → 150, 61.8% → 138.2, 78.6% → 121.4, 100% → 100.
G2 (Нисходящий импульс idxHigh < idxLow): 15 свечей, ATH на i = 7 (300), ATL на i = 12 (100) → direction: "down", startIndex: 2, 7 уровней: 0% → 100, 23.6% → 147.2, 38.2% → 176.4, 50% → 200, 61.8% → 223.6, 78.6% → 257.2, 100% → 300.
G3 (Кламп в начале истории): highIndex ∈ {0, 3, 5} → startIndex = 0; highIndex = 6 → startIndex = 1.
G4 (Пик на последнем баре): 10 свечей, idxLow = 0 (100), idxHigh = 9 (250) → startIndex = 4, 50% → 175.
G5 (Равные экстремумы): два бара с high = 200 (i = 6 и i = 12) → highIndex = 6, startIndex = 1.
G6 (Краевые входы): [] → null; плоская свеча H = L = 150 → null; 1 свеча [100, 200] → direction: "up", startIndex: 0, 7 уровней; постоянный ряд → null; NaN/Infinity пропускаются; high < low нормализуется.
G7 (Живой тик needsAutoFibLiveUpdate): текущий [100, 200] → [105, 195] false, [100, 200] false, [190, 201] true, [99, 110] true, NaN false.
G8 (Метки процентов): levels.map(l => l.pctLabel) строго ["0%", "23.6%", "38.2%", "50%", "61.8%", "78.6%", "100%"].
✅ Definition of Done (AGENTS.md §9, полный)

npm run typecheck и npm run typecheck:node — exit 0

npm test — все существующие + новые тесты (chart-auto-fib.test.ts + indicator-interpretation.test.ts) зелёные

npm run build succeeds → dist/ + dist/server/server.js созданы; pnpm docs:check — exit 0

Все новые и изменённые файлы строго < 300 строк, функции < 80 строк (особо проверить wc -l для useChartRender.ts и ChartView.vue; useChartDrawings.ts не тронут)

grep -rn "as any\|@ts-ignore" src/ server/ → 0; v-html/innerHTML = 0; alert() = 0; onXxx-пропов в Vue SFC = 0; тихих .catch(() => {}) = 0; новых npm-зависимостей = 0

Бэкенд (server/*), SQLite, useChartDrawings.ts, chart-primitives.ts, chart-drawing-render.ts, chart-workspace.css, theme.ts, 5-axis ядро и секреты не затронуты (AGENTS.md §7)

Ручной браузерный смок в ОБЕИХ темах (тёмная И светлая + 390px):
По умолчанию «Фибоначчи» выключен; в поповере видна группа «Уровни» → «Фибоначчи» со справкой ?.
Восходящий тикер (xauusd / SBER.TQBR): 0% на ATH, 100% на ATL, старт на 5 баров левее ATH; при зуме правее старта сетка не пропадает, подписи прилипают к левому краю холста.
Нисходящий тикер (GAZP.TQBR / RGBI, где ATH раньше ATL): 0% на ATL, 100% на ATH.
Переключение D ↔ W ↔ M ↔ Y: цены уровней совпадают, старт сдвинут на 5 баров текущего ТФ.
Переключение dark ↔ light × 2: цвета контрастны и не сдвигают ось времени; F5 сохраняет флаг в invest.chart.indicators.v1.
Ручные рисунки (trend/channel/fib), 2D vertical pan и живой тик (TD-50) без конфликтов; на 390px нет горизонтального скролла.

Диф минимален (AGENTS.md §6.7), 2 поимённых коммита (без git add -A), shortcut:-маркеры (если появятся) в docs/tech-debt.md (§6.8)

Отчёт исполнителя завершается списком пропущенного и оставшихся рисков
Открытый нюанс для владельца (не блокирует старт)
На нисходящих бумагах (idxHigh < idxLow, напр. GAZP / RGBI) в ТЗ по умолчанию зафиксировано anchorIndex = highIndex (буквально «5 баров левее пика» — охватывает весь импульс от ATH до ATL и отскок). Если предпочтительно на падающих бумагах начинать сетку от последнего экстремума (Math.max(highIndex, lowIndex) - 5, т.е. от дна ATL), правка составит ровно 1 строку в chart-auto-fib.ts; на всех растущих активах (idxLow <= idxHigh) оба варианта идентичны.
---

## ⚡ Правка владельца (25.12.2026): индикатор аналогичен ручному инструменту «Фибоначчи»

**Приоритет: выше решения вопроса #2 исходного ТЗ.** «Фибоначчи» (авто) визуально и математически
повторяет ручной fib-инструмент панели рисования:

1. **Уровни — полный набор `FIB_RATIOS`** из `src/shared/chart-geometry.ts`
   (0, 0.191, 0.377, 0.5, 0.61, 0.809, 1, 1.618, 2.618). Фильтр `!isExtension` **отменяется** —
   расширения 1.618/2.618 проецируются за ATH/ATL (`autoscaleInfo() => null` остаётся, ось не ломается).
   `pctLabel`-формат («23.6%») отменяется.
2. **Визуал — как `drawFib` в `src/app/components/chart-drawing-render.ts`:**
   вертикальная градиентная полоса шириной `FIB_BAND_WIDTH` (12px) с центром на x координате
   `startDate`; короткие линии уровней только внутри полосы (не лучи на всю ширину); подписи
   слева от полосы в формате `<ratio с запятой> (<formatChartUnitValue(price)>)`, right-align,
   x = bandLeft − 6; заливка — тот же линейный градиент с «полкой» 0.5 между 0.61 и 0.377.
3. **Цвета зон — семантика `fibZoneColor`** (danger/warning/success через CSS-токены и `color-mix`,
   `flipped = p2.price > p1.price`). Функцию `fibZoneColor` экспортировать из
   `chart-drawing-render.ts` (файл 294/300 — только ключевое слово `export` на существующей
   функции, 0 чистых строк; строковый бюджет остальных файлов прежний). Фирменные hex-палитры
   (0.236/0.382/… из исходного ТЗ) и `MIN_LABEL_GAP_PX`-анти-наложение — **отменены**.
4. **Направление, якоря и живой тик — без изменений:** `p1/p2` по хронологии (low→high /
   high→low), `anchorIndex = highIndex`, `startIndex = anchorIndex − 5` с клампом, O(1)-гард
   `needsAutoFibLiveUpdate`, TD-50 (никогда `series.setData()`).
5. **Тесты:** G-кейсы пересчитать под 9 уровней `fibLevels` без фильтра; G8 — проверка набора
   ratio и цен уровней (формат подписей — не контракт тестов, рисуется в примитиве).
6. **Anti-Scope корректировка:** `chart-drawing-render.ts` — единственное разрешённое касание
   в списке ранее запретённых файлов, и только добавление `export` к `fibZoneColor`.
