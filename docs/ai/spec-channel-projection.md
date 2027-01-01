# ТЗ: Проекция канала и линии тренда в будущее на вкладке «График»

> **Статус (проверка 01.01.2027): РЕАЛИЗОВАНО ПОЛНОСТЬЮ.**
> Этап 1 — `2d13ffd` (поля 25%, календарная экстраполяция, пунктир проекции, идемпотентный «Сбросить масштаб», TD-55 закрыт в `docs/tech-debt.md`),
> Этап 2 — `48afca8` (краевая автопрокрутка `chart-drag-autoscroll.ts`).
> Проверено: `chart-drawings-projection.test.ts` (36 кейсов) + `chart-drag-autoscroll.test.ts` (8 кейсов) — 44/44 зелёные.
> Единственное расхождение с исходным DoD: пункт «`logicalToCoordinate` в `src/` → 0» относился к срезу `abcb733`; позже ось будущего (`f1b005d`, FIX NOW #3) добавила **целочисленный** `logicalToCoordinate(idx)` в хвост `projectTimeToX` (обход бага дробного logical в LWC), а `chart-auto-fib-primitive`/`chart-vp-primitive` — собственные вызовы в своих ТЗ. Дефектом не является.

ТЗ: Проекция канала и линии тренда в будущее на вкладке «График»
Дата: 2026-12-14
Роль: Architect & TechLead (AGENTS.md, docs/ai/architect.md)
Базовый срез: origin/master abcb733 (запрос docs/ai/spec-request-channel-projection.md поверх 801a485/f83f945 и фикса проекции по времени 378598d).
Новые npm-зависимости: 0.
Схема SQLite и server/*: 0 правок (MAX_FUTURE_DAYS = 3650 в server/chart-drawings.ts уже действует и покрыт тестами).
.vue-файлы (ChartView.vue, ChartDrawingStyleBar.vue): 0 правок (соблюдаем правило по слепому пятну TS 7 в .vue).
Попутно закрывает: TD-55 (неидемпотентный «Сбросить масштаб»).
Шаг 0 (обязательный, до первой правки кода)
Сверить локальный HEAD, бюджеты строк (< 300 на файл, < 80 на функцию) и не трогать WIP владельца (git add строго поимённо, никогда git add -A / git add .):
```bash
git log --oneline -5
wc -l src/shared/chart-drawings-projection.ts \
      src/app/components/chart-theme.ts \
      src/app/components/useChartRender.ts \
      src/app/components/chart-drawing-helpers.ts \
      src/app/components/useChartDrawings.ts \
      src/app/components/chart-primitives.ts \
      src/app/components/chart-drawing-render.ts
```

Ожидаемые размеры на abcb733: chart-drawings-projection.ts 158, chart-theme.ts 175, useChartRender.ts 268, chart-drawing-helpers.ts 137, useChartDrawings.ts 273, chart-primitives.ts 214, chart-drawing-render.ts 262.
## 1. Архитектурный разбор, ответы на §4–§5 и скрытые баги 801a485

Аудит реального кода на abcb733 и исходников lightweight-charts v5 вскрыл три критических факта, без которых ни один из вариантов не заработает корректно:
**Критический баг №1 (уже в abcb733): projectTimeToX до сих пор клампит будущие даты на lastDate!**
В src/shared/chart-drawings-projection.ts:96 любая дата timeMs > bucketEnd(lastDate, tf) по-прежнему возвращает scale.timeToCoordinate(lastDate) (правило A2). То есть 801a485 научил pointFromEvent сохранять дату в будущее (2027-03-27), но на холсте она схлопывается обратно на последний бар, ломая наклон канала и пряча проекцию.
**Критический баг №2 (уже в abcb733): projectFutureDate считает шаг по двум последним барам (lastDate - prevDate).**
В понедельник (пн − пт) шаг равен 3 дн/бар, во вторник (вт − пн) — 1 дн/бар, после новогодних каникул — 10 дн/бар. Тот же правый отступ в 54 бара в понедельник даёт +3,5 мес., а во вторник скачкообразно сжимается в 3 раза до +1,8 мес.! Плюс perBar = xLast - xPrev на 1 баре имеет шум округления при зуме 0.5 px/бар.
**Факт LWC v5 (lightweight-charts.development.mjs:6488-6517, 6698-6702, 12584):**
Дефолтный minBarSpacing = 0.5, а жёсткий предел прокрутки вправо _private__maxRightOffset = width / barSpacing - 2 баров.
На экране 1200 px при minBarSpacing = 0.5 максимум на экране — 2400 баров (~9,5 лет на D MOEX, на ноутбуке 1000 px — только ~7,9 лет: до 10 лет на D физически не дотянуться).
Если наивно передать в setVisibleLogicalRange весь диапазон 5264 + 1484 баров (IMOEX D), LWC зажмёт barSpacing к 0.5 и отдаст 62% экрана под пустоту вместо 25%.
**Выбор варианта (§4) и ответы на 6 вопросов (§5)**
**Выбор варианта — E (A + B) + фикс биекции projectTimeToX ↔ projectFutureDate:**
A (динамические поля 25% видимой ширины) сразу после открытия/сброса/смены тикера дают ~1,7–2,4 года справа на D (IMOEX, MOEXCN) и ~6–7 лет на W/M/Y — видно, куда тянуть, без зум-аута.
B (краевая автопрокрутка при drag и создании фигуры) позволяет мышью дотянуть ручку до полных 10 лет (3650 дней) даже с приближённого зума.
C и D отклонены: C дублирует уже существующую модель (time, price) с календарными датами 378598d, требует миграции/поля style_json и спец-логики «новый день»; D ломает естественное рисование мышью (при необходимости может добавиться позже как отдельный P2-шорткат).
**По A (доля ширины, расчёт баров, TF/resize/тикер, инвариант rightOffset):**
Доля ширины: RIGHT_MARGIN_RATIO = 0.25 (75% история, 25% будущее).
Инвариант rightOffset (40d661b/c07b054) сохранён на 100%: applyOptions({ rightOffset }) никогда не вызывается. В INITIAL_CHART_OPTIONS.timeScale одноразово задаётся minBarSpacing: 0.25 (разблокирует 10-летний горизонт на D даже на 900 px), а fitWithMargin() ограничивает дефолтную плотность по DEFAULT_FIT_BAR_SPACING = 0.5 — стартовые свечи остаются привычной ширины.
При resize ничего пересчитывать не нужно: lockVisibleTimeRangeOnResize: true в INITIAL_CHART_OPTIONS автоматически держит пропорцию 75% / 25%.
При смене тикера или TF useChartRender вызывает идемпотентный fitWithMargin() (с защитой от живых тиков — см. §3.3), не трогая сохранённые (time, price) фигур.
**По B (совмещение с setScrollLock(true) и защита от случайной прокрутки):**
setScrollLock(true) (handleScroll: false, handleScale: false) НЕ СНИМАЕМ во время drag! Разблокировка handleScroll заставила бы PaneWidget скроллить график под курсором при любом движении ручки.
Вместо этого делаем программную краевую автопрокрутку в отдельном модуле chart-drag-autoscroll.ts через rAF + setVisibleLogicalRange:
внутри [36 px, plotWidth - 36 px] (95% экрана) автопрокрутка полностью выключена;
если ручка изначально находится в краевой полосе 36 px, автопрокрутка стартует только после сдвига мыши в сторону края на > 4 px (анти-рывок при обычном клике на крайнюю ручку);
вправо идут 2 фазы: (i) чистый пан (from + shift, to + shift) до предела LWC from = lastIdx - 2, (ii) затем плавный зум-аут вправо (from = lastIdx - 2, to + shift) вплоть до потолка MAX_PROJECTION_DAYS = 3650;
работает и при drag ручки, и при ведении 2-й/3-й точки создаваемой фигуры (draft.length >= 1).
**По C: не применяется — 0 правок схемы БД, 0 миграций, 0 правок style_json. Все существующие фигуры с будущими датами в БД сразу начнут корректно отображаться правее последнего бара.**
Визуальная индикация «проекция, а не факт»: ДА — для trendline и channel, выходящих за lastBarX, часть строго правее lastBarX рисуется через Canvas ctx.clip() пунктиром [6, 4] и (для канала) с 0.6× прозрачностью заливки, тогда как часть по фактическим барам (x <= lastBarX) остаётся сплошной. При появлении нового бара граница сама сдвигается вправо.
Минимальная достижимая проекция мышью на дефолтном зуме (критерий приёмки):
IMOEX (D) (ширина ≥ 1000 px) прямым кликом в правое поле без автопрокрутки и зум-аута: ≥ 1,5 года (расчётно ~2,0–2,4 года).
MOEXCN (D) (короткая история ~5 лет) прямым кликом без автопрокрутки: ≥ 1,0 год (расчётно ~1,4–1,7 года).
С краевой автопрокруткой мышью (с дефолтного или приближённого зума): до полных 10 лет (today + 3650 дней) на D / W / M / Y.
## 2. Разбиение на этапы, Blast Radius и бюджеты строк (< 300)

Задача делится на 2 последовательных атомарных коммита (оба входят в это ТЗ):
**Этап 1 (Коммит 1 — ядро проекции + динамические поля 25% + пунктир проекции + фикс TD-55):**
src/shared/chart-drawings-projection.ts (158 → < 250)
src/app/components/chart-theme.ts (175 → < 182)
src/app/components/useChartRender.ts (268 → < 285)
src/app/components/chart-drawing-helpers.ts (137 → < 160)
src/app/components/chart-primitives.ts (214 → < 230)
src/app/components/chart-drawing-render.ts (262 → < 292)
src/shared/__tests__/chart-drawings-projection.test.ts (< 270)
**Этап 2 (Коммит 2 — краевая автопрокрутка при drag и создании фигуры):**
src/app/components/chart-drag-autoscroll.ts (новый, < 120)
src/app/components/useChartDrawings.ts (273 → < 295)
src/shared/__tests__/chart-drag-autoscroll.test.ts (новый, < 120 — тесты чистой функции расчёта шага автопрокрутки)
Если useChartDrawings.ts или chart-drawing-render.ts вплотную подойдут к 295 строкам — вынести мелкий чистый хелпер в chart-drawing-helpers.ts (160 < 300), не сжимая читаемость и не нарушая < 300.
## 3. Детальные требования (алгоритм без готового кода)

Этап 1
### 3.1 src/shared/chart-drawings-projection.ts (чистая логика, без DOM)

Константы (именованные вверху модуля):
MAX_PROJECTION_DAYS = 3650 (существует, сохранить экспорт)
CALENDAR_STEP_W = 7, CALENDAR_STEP_M = 365.25 / 12, CALENDAR_STEP_Y = 365.25
DEFAULT_DAILY_STEP = 1.45 (MOEX ~252 торг. дн/год), DAILY_WINDOW = 250, MIN_DAILY_STEP = 1, MAX_DAILY_STEP = 5
BAR_WIDTH_WINDOW = 20
RIGHT_MARGIN_RATIO = 0.25, DEFAULT_FIT_BAR_SPACING = 0.5, MIN_RIGHT_MARGIN_BARS = 20
calendarStepDays(barDates: readonly string[], tf?: ChartTimeframe): number
Если tf === "W" → CALENDAR_STEP_W; "M" → CALENDAR_STEP_M; "Y" → CALENDAR_STEP_Y.
Если tf === "D":
взять окно k = Math.min(barDates.length - 1, DAILY_WINDOW);
если k <= 0 → DEFAULT_DAILY_STEP;
spanDays = (toMs(barDates[last]) - toMs(barDates[last - k])) / DAY_MS;
если spanDays <= 0 или NaN → DEFAULT_DAILY_STEP;
вернуть clamp(spanDays / k, MIN_DAILY_STEP, MAX_DAILY_STEP) (на MOEX/золоте даёт ~1.45, на 24/7 BTC — 1.00, абсолютно не зависит от дня недели и древних дыр 2007 года).
Если tf не передан (вызов из useChartRender без правки ChartView.vue):
окно k = Math.min(barDates.length - 1, 60); при k <= 0 → DEFAULT_DAILY_STEP;
avg = (toMs(barDates[last]) - toMs(barDates[last - k])) / (k * DAY_MS);
вернуть avg > 0 && Number.isFinite(avg) ? avg : DEFAULT_DAILY_STEP.
barWidthPx(barDates: readonly string[], scale: TimeScalePort): number | null
Взять span = Math.min(barDates.length - 1, BAR_WIDTH_WINDOW).
Если span <= 0 → вернуть null.
xLast = scale.timeToCoordinate(barDates[last]), xRef = scale.timeToCoordinate(barDates[last - span]).
Если xLast === null || xRef === null → null.
width = (xLast - xRef) / span; вернуть width > 1e-6 ? width : null.
Исправить projectTimeToX(time, barDates, scale, tf) — снять кламп будущего (Баг №1):
Шаги 1–3 без изменений (точное scale.timeToCoordinate(time) → бинарный поиск и пиксельная интерполяция между соседними барами [k, k+1] → внутри последнего бакета lastMs < timeMs <= bucketEnd(lastDate, tf) → scale.timeToCoordinate(lastDate)).
Левее первого бара (timeMs < firstMs): оставить кламп scale.timeToCoordinate(barDates[0]).
Правее последнего бакета (timeMs > toMs(bucketEnd(lastDate, tf))):
xLast = scale.timeToCoordinate(lastDate); если xLast === null → null.
px = barWidthPx(barDates, scale); если px === null → вернуть xLast (безопасный fallback для ряда из 1 бара).
stepDays = calendarStepDays(barDates, tf).
barsAhead = ((timeMs - lastMs) / DAY_MS) / stepDays.
вернуть xLast + barsAhead * px.
Инвариант 378598d сохраняется на 100%: внутри данных logicalToCoordinate по-прежнему не используется, а при D ↔ W ↔ M ↔ Y одно и то же календарное deltaDays (напр. +365 дн.) проецируется строго в +252 дн. / +52.1 нед. / +12.0 мес. / +1.0 год — наклон канала сохраняется!
Исправить projectFutureDate(barDates, tf, barsAhead, now) (Баг №2):
Принимать barDates: readonly string[], tf: ChartTimeframe, barsAhead: number, now: Date = new Date() (или перегрузку, если нужно сохранить чистоту сигнатуры — проверить всех вызывающих grep -rn projectFutureDate src/).
lastDate = barDates[barDates.length - 1]; stepDays = calendarStepDays(barDates, tf).
deltaDays = Math.max(1, Math.round(Math.max(0, barsAhead) * stepDays)).
limitMs = todayUtcMs(now) + MAX_PROJECTION_DAYS * DAY_MS.
вернуть toIso(Math.min(toMs(lastDate) + deltaDays * DAY_MS, limitMs)).
Биекция: pointFromEvent на x > xLast → barsAhead = (x - xLast) / barWidthPx → projectFutureDate → немедленный projectTimeToX возвращает x с точностью < 1–2 px!
Новая чистая функция computeFitLogicalRange(firstIdx, lastIdx, plotWidth, stepDays):
Вход: firstIdx: number, lastIdx: number, plotWidth: number, stepDays: number.
Если lastIdx < firstIdx → null.
dataSpan = lastIdx - firstIdx + 1.
safeWidth = plotWidth > 0 ? plotWidth : 800.
maxDefaultBars = Math.max(10, Math.floor(safeWidth / DEFAULT_FIT_BAR_SPACING)).
visibleDataBars = Math.min(dataSpan, Math.max(1, Math.floor(maxDefaultBars * (1 - RIGHT_MARGIN_RATIO)))).
ratioFactor = RIGHT_MARGIN_RATIO / (1 - RIGHT_MARGIN_RATIO) (= 1/3).
rawMargin = Math.max(MIN_RIGHT_MARGIN_BARS, Math.round(visibleDataBars * ratioFactor)).
maxHorizonBars = Math.max(1, Math.ceil(MAX_PROJECTION_DAYS / Math.max(1, stepDays))).
marginBars = Math.min(rawMargin, maxHorizonBars).
Вернуть { from: lastIdx - visibleDataBars + 1, to: lastIdx + marginBars }.
### 3.2 src/app/components/chart-theme.ts

В INITIAL_CHART_OPTIONS.timeScale добавить одноразовую опцию minBarSpacing: 0.25 (рядом с rightOffset и lockVisibleTimeRangeOnResize: true).
applyChartTheme() / axesOptions() не трогать (запрещено добавлять туда rightOffset / minBarSpacing / handleScroll — инвариант 40d661b/c07b054).
RIGHT_OFFSET_BARS удалить, если после обновления useChartRender.ts он больше нигде не импортируется (grep -rn RIGHT_OFFSET_BARS src/).
### 3.3 src/app/components/useChartRender.ts (идемпотентный fitWithMargin, закрытие TD-55)

Добавить let fitRaf: number | null = null; (отменять в dispose() и перед каждым новым fitWithMargin()!).
Отслеживать сигнатуру ряда для отличия смены тикера/TF от живого тика:
const seriesChanged = !prevCandles || prevCandles.length === 0 || input.candles.length === 0 || prevCandles[0]?.date !== input.candles[0]?.date || prevCandles[0]?.open !== input.candles[0]?.open || Math.abs(input.candles.length - prevCandles.length) > 2;
В конце render(): если dataChanged && (!prevRange || seriesChanged) → вызвать fitWithMargin().
На живом тике (обновление последнего бара или +1 бар с той же датой/open первого бара) seriesChanged === false → зум пользователя не сбрасывается.
Переписать fitWithMargin() без scale.fitContent() + двойного сдвига:
Алгоритм:
Отменить предыдущий fitRaf, если был.
Внутренняя функция applyFit():
проверить chart и lastCandles && lastCandles.length > 0;
const scale = chart.timeScale();
если scale.width() <= 0 → запланировать один fitRaf = requestAnimationFrame(applyFit) и выйти;
взять dates = lastCandles.map((c) => c.date) (или firstDate = lastCandles[0].date, lastDate = lastCandles[last].date);
firstIdx = scale.timeToIndex(firstDate as Time, true) ?? 0, lastIdx = scale.timeToIndex(lastDate as Time, true) ?? (lastCandles.length - 1);
stepDays = calendarStepDays(dates);
range = computeFitLogicalRange(firstIdx, lastIdx, scale.width(), stepDays);
если range → scale.setVisibleLogicalRange(range).
Вызвать applyFit().
Результат: два подряд клика «Сбросить масштаб» выдают побитово одинаковый { from, to } (TD-55 закрыт); applyOptions({ rightOffset }) не вызывается ни разу.
### 3.4 src/app/components/chart-drawing-helpers.ts

В pointFromEvent(api, point, barDates, tf):
Правее последнего бара (xLast !== null && point.x > xLast):
вычислять px = barWidthPx(barDates, scale);
если px !== null: return { time: projectFutureDate(barDates, tf, (point.x - xLast) / px), price };
Убрать старый неточный расчёт xLast - xPrev по двум соседним барам.
Внутри баров (point.x <= xLast) поведение 378598d (прилипание через coordinateToTime + snapDateToBars) не меняется.
Экспортировать тонкий хелпер plotBounds(api, el): { width: number; height: number } | null (переиспользуется и в inMainPlot, и в автопрокрутке Этапа 2 — без дублирования!).
### 3.5 src/app/components/chart-primitives.ts и src/app/components/chart-drawing-render.ts

В chart-primitives.ts:
В DrawingsRenderer.draw(target):
прочитать mediaSize из target.useMediaCoordinateSpace(({ context, mediaSize }) => ...);
вычислить один раз lastDate = this.owner.lastBarDate, lastBarX = lastDate ? param.chart.timeScale().timeToCoordinate(lastDate as Time) : null;
передать { lastBarX, width: mediaSize.width, height: mediaSize.height } в drawShape(...).
Хит-тест hitsShape не меняется: уже работает по спроецированным visual.xy и visual.channelShifted, которые после фикса projectTimeToX автоматически находятся в будущем пространстве!
В chart-drawing-render.ts:
Добавить константы PROJECTION_DASH = [6, 4] as const и PROJECTION_FILL_SCALE = 0.6.
Для trendline и channel, если lastBarX !== null и хотя бы одна вершина фигуры имеет x > lastBarX + 1:
Часть 1 (факт, x <= lastBarX): context.save(); context.beginPath(); context.rect(0, 0, Math.max(0, lastBarX), height); context.clip(); → рисуем фигуру обычным стилем (сплошные линии, полная alpha), context.restore().
Часть 2 (проекция, x > lastBarX): context.save(); context.beginPath(); context.rect(lastBarX, 0, Math.max(0, width - lastBarX), height); context.clip(); → рисуем ту же фигуру с dash = PROJECTION_DASH и fill = hexToRgba(..., alpha * PROJECTION_FILL_SCALE), сбрасываем setLineDash([]) и context.restore() в try/finally.
Ручки (drawHandles) рисуем один раз поверх без клипа, чтобы ручка прямо на lastBarX не обрезалась пополам!
Для fib и для фигур целиком внутри фактических баров (maxX <= lastBarX + 1) — путь отрисовки прежний (без лишних clip()).
Этап 2
### 3.6 src/app/components/chart-drag-autoscroll.ts (новый модуль, < 120 строк)

Чистая функция computeAutoScrollStep(input) (вынесена для юнит-тестов, без DOM):
Вход: { pointerX, startX, plotWidth, from, to, firstIdx, lastIdx, maxHorizonBars, dtMs }.
Константы: EDGE_ZONE_PX = 36, START_HYSTERESIS_PX = 4, SCROLL_SPEED_PER_FRAME = 0.015, MAX_DT_MS = 50, MIN_LEFT_DATA_BARS = 2.
visibleSpan = to - from; если visibleSpan <= 0 || plotWidth <= EDGE_ZONE_PX * 2 → null.
dtFactor = Math.min(Math.max(dtMs, 1), MAX_DT_MS) / 16.67.
Правый край: pointerX > plotWidth - EDGE_ZONE_PX:
Анти-рывок: если startX > plotWidth - EDGE_ZONE_PX && pointerX <= startX + START_HYSTERESIS_PX → null.
intensity = clamp((pointerX - (plotWidth - EDGE_ZONE_PX)) / EDGE_ZONE_PX, 0, 2).
shift = visibleSpan * SCROLL_SPEED_PER_FRAME * intensity * dtFactor.
maxTo = lastIdx + maxHorizonBars.
Если to >= maxTo - 1e-6 → null (достигнут потолок 10 лет).
nextTo = Math.min(maxTo, to + shift).
maxFrom = Math.max(firstIdx, lastIdx - MIN_LEFT_DATA_BARS).
Фаза 1 (чистый пан): если from + shift <= maxFrom → { from: from + shift, to: nextTo }.
Фаза 2 (плавный зум-аут вправо после лимита LWC): { from: Math.min(from, maxFrom), to: nextTo } (убедиться, что nextTo - nextFrom не превышает plotWidth / 0.25, иначе nextFrom не сжимаем дальше minBarSpacing).
Левый край: pointerX < EDGE_ZONE_PX:
Анти-рывок: если startX < EDGE_ZONE_PX && pointerX >= startX - START_HYSTERESIS_PX → null.
intensity = clamp((EDGE_ZONE_PX - pointerX) / EDGE_ZONE_PX, 0, 2).
shift = visibleSpan * SCROLL_SPEED_PER_FRAME * intensity * dtFactor.
Если from <= firstIdx + 1e-6 → null.
delta = Math.min(shift, from - firstIdx).
Вернуть { from: from - delta, to: to - delta }.
Внутренняя мёртвая зона (EDGE_ZONE_PX <= pointerX <= plotWidth - EDGE_ZONE_PX): вернуть null.
Контроллер createDragAutoScroll(deps):
Методы: begin(startX: number), update(rawX: number, rawY: number), stop().
Хранит active, startX, lastRawX, lastRawY, rafId, lastTs.
На каждом тике rAF:
читает scale.getVisibleLogicalRange(), plotBounds, firstIdx, lastIdx, maxHorizonBars = Math.ceil(MAX_PROJECTION_DAYS / calendarStepDays(barDates, tf));
вызывает computeAutoScrollStep(...);
если вернулся новый { from, to } → вызывает scale.setVisibleLogicalRange({ from, to }) и колбэк onTick(clampedX, clampedY) (чтобы пересчитать точку ручки/курсора на сдвинутой шкале прямо в том же кадре!).
stop() гарантированно делает cancelAnimationFrame(rafId), обнуляет active = false.
### 3.7 src/app/components/useChartDrawings.ts (подключение контроллера, < 295 строк)

Инициализировать const autoScroll = createDragAutoScroll(...), где onTick(cx, cy) обновляет либо cursor.value (если tool.value && draft.value.length > 0), либо текущую перетаскиваемую точку в drawings.value (если dragging !== null).
setScrollLock(true) при startDrag НЕ УБИРАТЬ!
В startDrag(id, index, startX): вызвать autoScroll.begin(startX) и повесить временный window.addEventListener("pointermove", onPointerMove, true) (чтобы при выходе мыши чуть за правый край плейта на шкалу цен автопрокрутка продолжалась плавно, а x/y клампились в plotBounds!).
В place(event): после добавления 1-й точки (draft.value.length === 1) вызвать autoScroll.begin(x) (автопрокрутка включена для 2-й/3-й точки создаваемой фигуры, но выключена до 1-го клика).
В onPointerMove:
при dragging !== null: считать (rawX, rawY) от el.value.getBoundingClientRect(), вызвать autoScroll.update(rawX, rawY), клампить x ∈ [0, bounds.width], y ∈ [0, bounds.height] (чтобы ручка не улетала в RS/OBV по вертикали, но не «замирала» на правом крае!) и обновлять точку фигуры.
при tool.value !== null && draft.value.length > 0: если курсор в границах по вертикали (0 <= rawY <= bounds.height), вызывать autoScroll.update(rawX, rawY) и обновлять cursor.value на клампнутых координатах.
В onPointerUp, cancelDrag, resetInteraction, watch(ticker), onUnmounted: обязательно вызывать autoScroll.stop() и снимать window pointermove-слушатель.
## 4. Граничные случаи и защита архитектуры

Ряд из 0 или 1 бара: barWidthPx возвращает null → projectTimeToX безопасно фолбэчит на xLast, computeFitLogicalRange не делит на ноль, calendarStepDays возвращает DEFAULT_DAILY_STEP.
Выход за 10 лет (> today + 3650): projectFutureDate клиппит дату строго к today + MAX_PROJECTION_DAYS (в UTC, идентично серверному isBeyondDateLimit), computeAutoScrollStep останавливается на lastIdx + maxHorizonBars — клиент никогда не отправит 400-дату, а ручной POST/PATCH за пределом по-прежнему получает 400 от сервера.
Смена тикера / Escape / pointercancel / unmount прямо во время автопрокрутки: rAF и window pointermove гарантированно снимаются, setScrollLock(false) восстанавливает прокрутку.
Нет as any / @ts-ignore, нет applyOptions({ rightOffset }), нет logicalToCoordinate в src/, нет правок ChartView.vue и server/*.
Canvas setLineDash и clip: всегда внутри try/finally (context.restore(), context.setLineDash([])), чтобы пунктир и маска клипа не «протекли» на следующую фигуру или фибо.
## 5. Юнит-тесты и проверочные кейсы

### 5.1 src/shared/__tests__/chart-drawings-projection.test.ts

calendarStepDays:
W → 7, M → 30.4375, Y → 365.25.
D MOEX (5 торг. дней в неделю, 250 баров): в понедельник (пн − пт = 3 дня) и во вторник (вт − пн = 1 день) даёт стабильные ~1.40–1.46 (расхождение < 0.05, без 3× скачка!).
D 24/7 BTC (250 последовательных календарных дней): ровно 1.00.
D из 1 бара → 1.45 (без NaN/Infinity).
Биекция projectFutureDate ↔ projectTimeToX:
На линейной мок-шкале (barSpacing = 2 px) клик на xLast + 200 px (+100 баров) на D MOEX даёт дату ≈ lastDate + 145 дн., а обратный projectTimeToX(date) возвращает xLast + 200 px с погрешностью ≤ 2 px.
На xLast + 100 000 px дата клиппится строго к today + 3650 дней.
Кросс-ТФ инвариантность будущих якорей (D ↔ W ↔ M ↔ Y):
Якорь +365 календарных дней от lastDate проецируется в +252 ± 5 баров на D (MOEX), +52.1 ± 0.5 на W, +12.0 ± 0.2 на M, +1.0 ± 0.05 на Y (одинаковая календарная позиция относительно баров).
Точка внутри последнего бакета (напр. 2026-12-14 на M с последним баром 2026-12-01) по-прежнему проецируется на xLast (не улетает в будущее).
computeFitLogicalRange:
IMOEX D (5264 баров, plotWidth = 1200, stepDays = 1.45): visibleDataBars = 1800, marginBars = 600 (600 * 1.45 = 870 дн. ≈ 2.38 года ≥ 1.5 года!), правое поле 600 / 2400 = 25%.
MOEXCN D (1250 баров, plotWidth = 1200, stepDays = 1.45): visibleDataBars = 1250, marginBars = 417 (605 дн. ≈ 1.66 года ≥ 1.0 года!).
Y (21 бар, stepDays = 365.25): marginBars = 7 (≤ maxHorizonBars = 10).
Идемпотентность: повторный вызов с теми же аргументами возвращает строго равный { from, to }.
### 5.2 src/shared/__tests__/chart-drag-autoscroll.test.ts (новый)

Внутренняя зона (pointerX = 500, plotWidth = 1000) → null (0 сдвига).
Анти-рывок у правого края: startX = 980, pointerX = 982 (≤ startX + 4) → null; pointerX = 990 → сдвиг вправо.
Фаза 1 (чистый пан): from = 100, to = 300, lastIdx = 400 → from и to сдвигаются на одинаковую величину (to - from не меняется).
Фаза 2 (лимит LWC from = lastIdx - 2): from остаётся на lastIdx - 2, to растёт до lastIdx + maxHorizonBars.
Потолок 10 лет: при to >= lastIdx + maxHorizonBars → null.
Левый край (pointerX = 10): сдвиг влево с остановкой на from = firstIdx.
## 6. Критерии приёмки (DoD — AGENTS.md §9, полный)


npm run typecheck и npm run typecheck:node — exit 0

npm test — все тесты зелёные (включая новые кейсы в chart-drawings-projection.test.ts и chart-drag-autoscroll.test.ts)

npm run build succeeds → dist/ + dist/server/server.js созданы

Все новые и изменённые файлы строго < 300 строк, все функции < 80 строк; ChartView.vue и server/* не изменены

grep -rn "as any\|@ts-ignore" src/ server/ → 0; grep -rn "logicalToCoordinate" src/ → 0; grep -rn "rightOffset" src/app/components/chart-theme.ts → только INITIAL_CHART_OPTIONS; новых npm-зависимостей = 0; тихих .catch(() => {}) = 0

Секреты не затронуты (AGENTS.md §7); PATCH/POST /api/chart/drawings с датой > today + 3650 по-прежнему возвращают 400

WIP владельца (server/tv-candles.ts, src/app/components/chart-tickers.ts) не задет — коммиты собраны строго поимённым git add

Ручной / браузерный смок в тёмной и светлой темах:
На IMOEX (D) (width ≥ 1000 px) при дефолтном зуме (сразу после открытия и после «Сбросить масштаб») фигуру (канал и трендлинию) можно продлить мышью прямым кликом в правое поле минимум на ≥ 1,5 года вправо (на MOEXCN (D) — минимум на ≥ 1,0 год), и точка визуально встаёт точно под курсором (|Δx| ≤ 2 px), не схлопываясь на последний бар.
Перетаскивание ручки (или ведение 2-й точки при создании) в правую краевую полосу (36 px) плавно прокручивает график вправо до 10 лет (today + 3650 дней) без ручного зум-аута — как с дефолтного зума, так и с приближённого (~100 баров).
Перетаскивание ручки внутри данных (вдали от краёв) не двигает график; клик по ручке, уже лежащей у правого края, не вызывает рывка графика.
Часть канала и трендлинии правее последнего бара отображается пунктиром [6, 4] (у канала — с приглушённой заливкой 0.6×), часть по историческим барам — сплошной; тренд-индикация канала (370a413) сохраняет цвет и на проекции в обеих темах.
Проекция переживает F5, смену тикера (IMOEX ↔ xauusd ↔ SBER), смену ТФ (D ↔ W ↔ M ↔ Y), ресайз окна и «Сбросить масштаб» (два клика подряд дают идентичный диапазон — TD-55 закрыт); существующие исторические рисунки (378598d) не сдвигаются.

Диф минимален (AGENTS.md §6.7), shortcut:-маркеры (если появятся) занесены в docs/tech-debt.md (§6.8)

Отчёт кодера завершается списком пропущенного и оставшихся рисков
