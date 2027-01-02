# ТЗ — Переработка отображения календаря событий на «Графике» (UX-эволюция ТЗ-2)

> **Статус:** ТЗ для кодера (эволюция контура ТЗ-2 `docs/ai/spec-event-calendar-ru.md`, принятого в `b7f7977..320864e`).
> **Коммит-база:** `origin/master` `c8ab461` (сверить `git log -3` в Шаге 0).
> **Роль и формат:** `docs/ai/architect.md`, эталон `docs/ai/example-spec.md`, SSOT — `AGENTS.md` (при конфликте главнее `AGENTS.md`).
> **Новых npm-зависимостей / миграций SQLite / правок `server/*`:** 0.

---

## 🏗 1. Архитектурный разбор, причины дефектов и Blast Radius

### Корневые причины проблем на скриншоте (проверено по `c8ab461`)

1. **Конфликт чипов с легендой OHLC и бейджами вверху pane 0 (`chart-calendar-primitive.ts:123`):**
   чипы рисуются от верхнего края (`y = stackIndex * (CHIP_HEIGHT + CHIP_GAP)`), прямо поверх `ChartFloatingLegend`.
2. **Слипание 8 чипов в левом углу (`chart-calendar-primitive.ts:69-79,122,142-148`) — ДВЕ причины сразу:**
   - **Причина A (клиппинг закадровых координат):** для событий левее видимого окна `scale.timeToCoordinate(date)` возвращает отрицательный `x` (например `−450`), а `drawChip` строка 122 делает `x = Math.max(0, Math.min(x, paneWidth - width))` — насильно стаскивая все закадровые чипы в `x = 0`.
   - **Причина B (прилипание `timeToIndex(..., true)` к краям ряда):** для дат раньше первого бара (напр. дивиденды 2016–2021 на ряде с 2022 г.) или дальше последнего бара `timeToCoordinate` возвращает `null`, а `scale.timeToIndex(date, true)` с `findNearest = true` прижимает их к `index = 0` (или к последней свече!).
   - **Причина C (стек только по точному `x`):** `perX = new Map<number, number>()` проверяет только `layout.x === other.x`, поэтому соседние чипы с разницей 10–30 px налегают друг на друга.
3. **Загрузка всей истории с 0000-01-01 (`useChartCalendar.ts:82`):**
   эндпоинт `GET /api/calendar/ticker/:ticker` уже поддерживает `?from=YYYY-MM-DD` (`server/calendarRoutes.ts:181-184`), но клиент вызывает его без параметров → на график приезжают дивиденды 2016–2021 гг.

### Архитектурные решения (ответы на 3 вопроса постановки)

1. **Якорение чипов (пункт 1):**
   - **Низ ценового pane 0** (`CalendarEventPrimitive` — `ISeriesPrimitive<Time>` на основной серии `api.value.series`). Когда нижние панели индикаторов (RSI/OBV/Цикл КС) закрыты, чипы лежат прямо над осью дат; когда нижние панели открыты — чипы остаются внизу ценового pane 0 (не уезжают под RSI и не мешают ни легенде сверху, ни осцилляторам снизу; `useChartRender.ts` и `ChartView.vue` не трогаются: `+0L`).
   - Стек при перекрытии растёт **снизу вверх** от нижней границы pane 0 (`row = 0` внизу, `row = 1` выше, потолок `MAX_STACK_ROWS = 4`).
   - **Вертикальные пунктиры сохраняются** на высоту pane 0 (`0 → mediaSize.height`, `alpha = 0.55`), но рисуются **только для событий, попавших в видимое окно и прошедших раскладку** (никаких «сиротских» линий и закадрового мусора).
2. **Видимое окно и 2D-раскладка без слипания (пункт 2):**
   - События, чья дата лежит вне видимого окна графика, **не рисуются вообще** (ни линия, ни чип).
   - Fallback `timeToIndex(date, true)` (нужен для выходных/праздников и таймфреймов `W`/`M`/`Y`) разрешён **строго** при `visibleRange !== null && date >= visibleRange.from && date <= visibleRange.to`. Любая дата раньше `visibleRange.from` или дальше `visibleRange.to` (если её нет на `futureAxis` в `timeToCoordinate`) возвращает `null` и отбрасывается.
   - После получения `x`: строгая отсечка `x < 0 || x > paneWidth` → отбросить (закадровые чипы никогда не клиппятся к краям!).
   - Чипы, чей `x` находится внутри `[0, paneWidth]`, раскладываются чистой функцией `layoutCalendarChips` (в новом `src/shared/chart-calendar-layout.ts`, покрывается `vitest`) с проверкой **пересечения прямоугольников `[left, right]`** (`CHIP_GAP_X = 4`) и приоритетом `high > med > low`.
3. **Период истории в месяцах (пункт 3):**
   - Новое поле `historyMonths: number` в `ChartCalendarSettings` (`src/shared/chart-settings-calendar.ts`): диапазон **`1..60` мес.**, дефолт **`12` мес.** (полный годовой див-цикл + все 8 заседаний ЦБ за год), быстрые пресеты `3М / 6М / 12М / 24М / 60М`.
   - Персист автоматически через существующий `useChartSettings` (`invest.chart.settings.v1` в `localStorage`) + `sanitizeChartCalendar` (уже подключён в `chart-settings-migrate.ts:120,156,189`, поэтому `migrate`, `resetSection`, `exportJson`/`importJson` работают без правок `chart-settings-migrate.ts`!).
   - **Окно применяется ТОЛЬКО к прошлым событиям (`?from=YYYY-MM-DD`, без `to`).** Все запланированные будущие события (предстоящие заседания ЦБ, прогнозные дивиденды, будущие `effective_date` ФЗ) видны всегда.
   - **Правок `server/*` не требуется:** `server/calendarRoutes.ts:181-184` уже фильтрует `event.date >= from` и подставляет `to = "9999-12-31"` при отсутствии `to`.
4. **Терминология (пункт 4):** в UI везде сохраняется «События календаря» (не «новости»); новостная лента вне рамок.

### Blast Radius и лимиты строк (проверено на `c8ab461`)

| Файл | Сейчас | План | Роль |
|---|---:|---|---|
| `src/shared/chart-settings-calendar.ts` | 31L | ~75L | +`historyMonths` (`1..60`, дефолт `12`), `MIN/MAX/DEFAULT_CALENDAR_HISTORY_MONTHS`, `CHART_CALENDAR_HISTORY_PRESETS`, `calendarFromDateIso(todayIso, months)`, обновление `sanitizeChartCalendar` и `CHART_CALENDAR_UI_TEXT` |
| `src/shared/chart-calendar-layout.ts` | новый | ~110L | Чистое ядро раскладки чипов снизу вверх (`layoutCalendarChips`, интервальное анти-перекрытие `[left, right]`, строгий отсев `x < 0 \|\| x > paneWidth`, `MAX_STACK_ROWS = 4`, приоритет `high > med > low`) |
| `src/app/components/chart-calendar-primitive.ts` | 204L | ~210L | Строгий `eventX` с guard по `getVisibleRange()`, делегация раскладки в `layoutCalendarChips`, отрисовка пунктиров и чипов снизу pane 0 |
| `src/app/components/useChartCalendar.ts` | 105L | ~125L | Передача `?from=${calendarFromDateIso(moscowTodayIso(), historyMonths)}`, перезагрузка при смене `historyMonths` с защитой от гонки (`ticker` + `historyMonths`) |
| `src/app/components/ChartSettingsCalendar.vue` | 23L | ~60L | Поле «Период истории, мес.» (`1..60`) + пресеты `3М/6М/12М/24М/60М` + пояснение про будущие события |
| `src/shared/__tests__/chart-calendar-layout.test.ts` | новый | ~160L | Юнит-тесты чистого ядра: кейсы `CU1–CU9` (раскладка, коллизии, отсев, `calendarFromDateIso`, санитайзер) |

**Anti-scope (`+0` строк, НЕ трогать):** `server/*`, `useChartRender.ts` (294L), `ChartView.vue` (292L), `useChartDrawings.ts` (299L), `useChartData.ts` (282L), `chart-settings-migrate.ts`, `chart-settings-types.ts`, `useChartSettings.ts`, `index.html`, SQLite, `package.json`, `ks-cycle-indicator.test.ts` (299L).

---

## 📋 2. Детальное ТЗ

### 2.1. Настройка периода истории (`src/shared/chart-settings-calendar.ts`)

1. **Константы (именованные, вверху модуля):**
   - `MIN_CALENDAR_HISTORY_MONTHS = 1`
   - `MAX_CALENDAR_HISTORY_MONTHS = 60`
   - `DEFAULT_CALENDAR_HISTORY_MONTHS = 12`
   - `CHART_CALENDAR_HISTORY_PRESETS = [3, 6, 12, 24, 60] as const`
2. **Интерфейс и санитайзер:**
   ```ts
   export interface ChartCalendarSettings {
     enabled: boolean;
     showAll: boolean;
     /** Глубина истории прошлых событий на графике, мес. (1..60); будущие видны всегда. */
     historyMonths: number;
   }
   ```
   - `DEFAULT_CHART_CALENDAR = { enabled: true, showAll: false, historyMonths: DEFAULT_CALENDAR_HISTORY_MONTHS }`.
   - `sanitizeChartCalendar(raw)`: для `historyMonths` — если `typeof record.historyMonths === "number" && Number.isFinite(record.historyMonths)`, вернуть `Math.min(MAX_CALENDAR_HISTORY_MONTHS, Math.max(MIN_CALENDAR_HISTORY_MONTHS, Math.round(record.historyMonths)))`; иначе `DEFAULT_CALENDAR_HISTORY_MONTHS`.
3. **Чистая функция `calendarFromDateIso(todayIso: string, months: number): string`:**
   - Клампит `months` в `[MIN_CALENDAR_HISTORY_MONTHS, MAX_CALENDAR_HISTORY_MONTHS]`.
   - Разбирает `todayIso` (`YYYY-MM-DD`) в UTC-год/месяц/день, вычитает `months` календарных месяцев с **клампом дня по последнему дню целевого месяца** (пример: `2027-03-31` минус `1` мес. → `2027-02-28`, не `2027-03-03`!; `2024-03-31` минус `1` мес. → `2024-02-29`). Возвращает `YYYY-MM-DD`.
4. **Тексты `CHART_CALENDAR_UI_TEXT`:** добавить `HISTORY_MONTHS_LABEL: "Период истории (мес.)"`, `HISTORY_MONTHS_HINT: "Прошлые события за выбранное число месяцев; будущие запланированные события видны всегда"`, `MONTH_SHORT: "М"`.

### 2.2. Чистая 2D-раскладка чипов (`src/shared/chart-calendar-layout.ts`)

1. **Константы (именованные, экспортируемые для примитива и тестов):**
   - `CHIP_HEIGHT = 14`
   - `CHIP_PADDING_X = 4`
   - `CHIP_GAP_X = 4`
   - `CHIP_GAP_Y = 2`
   - `CHIP_BOTTOM_MARGIN = 4`
   - `CHIP_EDGE_PADDING = 2`
   - `MAX_STACK_ROWS = 4`
2. **Контракты и алгоритм `layoutCalendarChips(items, paneWidth, paneHeight)`:**
   ```ts
   export interface ChipLayoutInput {
     id: string;
     x: number;          // координата вертикальной линии события (px)
     width: number;      // измеренная ширина чипа с паддингами (px)
     label: string;
     color: string;
     priority: number;   // 0 = high, 1 = med, 2 = low
   }

   export interface PlacedCalendarChip {
     id: string;
     lineX: number;      // исходный X события для вертикального пунктира
     x: number;          // левый край прямоугольника чипа
     y: number;          // верхний край прямоугольника чипа (растёт снизу вверх)
     width: number;
     height: number;
     row: number;        // 0 = самый нижний ряд у нижней границы pane 0
     label: string;
     color: string;
   }
   ```
   ```
   Псевдокод layoutCalendarChips(items, paneWidth, paneHeight):
   if paneWidth <= 0 or paneHeight <= 0: return []

   // 1. Строгий отсев закадровых событий (НИКАКОГО прижатия к x=0 или x=paneWidth!)
   visible = items.filter(it => Number.isFinite(it.x) && it.x >= 0 && it.x <= paneWidth && it.width > 0)

   // 2. Приоритет: при плотном зуме сначала размещаем high, затем med/low;
   //    внутри одного приоритета — слева направо (x ASC, id ASC).
   sorted = [...visible].sort((a, b) =>
     (a.priority - b.priority) || (a.x - b.x) || a.id.localeCompare(b.id)
   )

   // 3. Интервалы занятости по строкам снизу вверх: rows[r] = Array<[left, right]>
   rows: Array<Array<[number, number]>> = []
   placed: PlacedCalendarChip[] = []

   for it of sorted:
     maxLeft = Math.max(CHIP_EDGE_PADDING, paneWidth - it.width - CHIP_EDGE_PADDING)
     left = Math.max(CHIP_EDGE_PADDING, Math.min(Math.round(it.x - it.width / 2), maxLeft))
     right = left + it.width

     // Ищем самый нижний ряд r ∈ [0, MAX_STACK_ROWS - 1], где [left, right] не пересекается
     // ни с одним уже размещённым чипом с учётом зазора CHIP_GAP_X
     chosenRow = -1
     for r = 0 .. MAX_STACK_ROWS - 1:
       intervals = rows[r] ?? []
       overlaps = intervals.some(([a, b]) => !(right + CHIP_GAP_X <= a || left >= b + CHIP_GAP_X))
       if !overlaps:
         chosenRow = r
         break

     if chosenRow === -1: continue // переполнение > MAX_STACK_ROWS — чип скрыт, не заслоняет свечи

     y = Math.round(paneHeight - CHIP_BOTTOM_MARGIN - (chosenRow + 1) * CHIP_HEIGHT - chosenRow * CHIP_GAP_Y)
     if y < 0: continue // экстремально низкий pane 0

     (rows[chosenRow] ??= []).push([left, right])
     placed.push({ id: it.id, lineX: it.x, x: left, y, width: it.width, height: CHIP_HEIGHT, row: chosenRow, label: it.label, color: it.color })

   // 4. Финальный порядок отрисовки: слева направо, затем снизу вверх
   return placed.sort((a, b) => (a.x - b.x) || (a.row - b.row))
   ```

### 2.3. Примитив графика (`src/app/components/chart-calendar-primitive.ts`)

1. **Строгий `eventX(param, date)` без прилипания к краям:**
   - Вспомогательная `timeToIso(t: Time): string | null`: если `typeof t === "string"` → `t.slice(0, 10)`; если объект `{ year, month, day }` → `YYYY-MM-DD`; иначе `null`.
   - `scale = param.chart.timeScale()`.
   - `direct = scale.timeToCoordinate(date as Time)`: если `direct !== null` → вернуть `direct as unknown as number` (далее `layoutCalendarChips` отсечёт `x < 0 || x > paneWidth`).
   - Если `direct === null` (выходной/праздник или таймфрейм `W`/`M`/`Y` между барами):
     - прочитать `visible = scale.getVisibleRange()`;
     - если `visible === null` → вернуть `null`;
     - `fromIso = timeToIso(visible.from)`, `toIso = timeToIso(visible.to)`;
     - **если `fromIso === null || toIso === null || date < fromIso || date > toIso` → вернуть `null`!** (Гарантирует: события до первого видимого бара и дальние будущие даты вне `futureAxis` НИКОГДА не приклеиваются к крайнему бару через `timeToIndex(..., true)`!).
     - только когда `date ∈ [fromIso, toIso]`: `idx = scale.timeToIndex(date as Time, true)` → `idx === null ? null : scale.logicalToCoordinate(Math.round(idx) as unknown as Logical)`.
2. **Отрисовка в `CalendarPaneRenderer.draw(target)`:**
   - Установить `context.font = CHIP_FONT` один раз, измерить `width = Math.ceil(context.measureText(label).width) + CHIP_PADDING_X * 2` для каждого события с ненулевым `x`, передать массив в `layoutCalendarChips(inputs, mediaSize.width, mediaSize.height)`.
   - Сначала прорисовать `dashedVerticalLine(context, chip.lineX, mediaSize.height, state.colors.line)` для каждого `chip` из `placed` (с дедупом по `Math.round(chip.lineX)`).
   - Затем прорисовать сами чипы по `chip.x`, `chip.y`, `chip.width`, `chip.height` (текст `state.colors.chipText`, вертикально центрирован `chip.y + chip.height - 3`).
   - Инварианты LWC v5 неизменны: `0` вызовов `setData`, `0` изменений `visibleRange`/`rightOffset`, `autoscaleInfo()` возвращает `null`, `zOrder()` = `"top"`.

### 2.4. Загрузка с `?from=` (`src/app/components/useChartCalendar.ts`)

1. Реактивное `historyMonths = computed(() => settings.value.calendar?.historyMonths ?? DEFAULT_CALENDAR_HISTORY_MONTHS)`.
2. В `loadEvents()`:
   - Зафиксировать до `await`: `currentTicker = ticker.value`, `currentMonths = historyMonths.value`.
   - Если `currentTicker === ""` → `events.value = []; return;`.
   - Вычислить `from = calendarFromDateIso(moscowTodayIso(), currentMonths)`.
   - Запрос: `` `/api/calendar/ticker/${encodeURIComponent(currentTicker)}?from=${encodeURIComponent(from)}` `` (`timeoutMs: REQUEST_TIMEOUT_MS`).
   - После `await`: проверка на устаревший ответ `if (currentTicker !== ticker.value || currentMonths !== historyMonths.value) return;`.
   - При `!result.ok`: не затирать валидные события пустым массивом при сетевом сбое текущего тикера, но при смене тикера очищать `events.value = []` до запроса (чтобы на новом тикере не висели старые дивиденды предыдущего тикера на время загрузки).
3. Подписать `watch([ticker, historyMonths], () => { void loadEvents(); }, { immediate: true })` (дебаунс не нужен, если инпут в `ChartSettingsCalendar.vue` применяет по `@change` и клику пресета, а не по каждому `@input`).

### 2.5. UI настройки (`src/app/components/ChartSettingsCalendar.vue`)

1. Добавить под существующими чекбоксами `enabled` и `showAll` строку настройки глубины истории:
   - Заголовок `CHART_CALENDAR_UI_TEXT.HISTORY_MONTHS_LABEL`;
   - `<input type="number" :min="MIN_CALENDAR_HISTORY_MONTHS" :max="MAX_CALENDAR_HISTORY_MONTHS" step="1" :value="cal.historyMonths" :disabled="!cal.enabled" @change="onHistoryMonths" />`;
   - Компактные кнопки-пресеты `3М / 6М / 12М / 24М / 60М` (`@click="setHistoryMonths(m)"`, активная подсвечена, `:disabled="!cal.enabled"`);
   - Короткая подсказка `CHART_CALENDAR_UI_TEXT.HISTORY_MONTHS_HINT`.
2. Санитизация значения перед `updateSection("calendar", { historyMonths })` через `sanitizeChartCalendar({ ...cal, historyMonths: parsed })` (никакой дублирующей логики клампа в `.vue` — помним про слепое пятно TS 7!).

### 2.6. План коммитов

**1 атомарный коммит:**
- **`feat(chart): bottom calendar chips, viewport culling, overlap layout and historyMonths setting`** — `src/shared/chart-settings-calendar.ts`, `src/shared/chart-calendar-layout.ts`, `src/app/components/chart-calendar-primitive.ts`, `src/app/components/useChartCalendar.ts`, `src/app/components/ChartSettingsCalendar.vue`, `src/shared/__tests__/chart-calendar-layout.test.ts`, `pnpm docs:sync`.

---

## 🛡 3. Граничные случаи & Защита архитектуры

- **Слепое пятно TS 7 (`.vue`):** вся математика дат (`calendarFromDateIso`), санитайзер (`sanitizeChartCalendar`) и 2D-раскладка (`layoutCalendarChips`) вынесены в чистые `.ts` модули под строгий `tsc` и `vitest`.
- **Переключение тем `dark ↔ light` и ресайз:** `onThemeChanged` перечитывает `calendarThemeColors()` из `tokens.css`; `draw()` пересчитывает `layoutCalendarChips` от актуальных `mediaSize.width`/`mediaSize.height`.
- **Переполнение при сильном отдалении (5–10 лет):** потолок `MAX_STACK_ROWS = 4` (≤ 66 px у низа pane 0) + сортировка по `priority` (`high` первыми) гарантируют, что чипы не закроют свечи и важные события (`Див`, `ЦБ`, `ФЗ`) не вытеснятся второстепенными.
- **Узкий экран (`390px`) и открытые нижние панели (RSI/OBV/Цикл КС):** если `paneHeight < CHIP_HEIGHT + CHIP_BOTTOM_MARGIN`, чипы корректно пропускаются (`y < 0`), `0` ошибок в консоли.
- **Обратная совместимость `localStorage`:** старые профили `invest.chart.settings.v1` без `calendar.historyMonths` мягко мигрируют к `historyMonths = 12` через `sanitizeChartCalendar`.
- **Watch-list и anti-scope:** `useChartRender.ts` (294L), `ChartView.vue` (292L), `useChartDrawings.ts` (299L), `server/*` — строго `+0` строк. Все файлы `< 300L`, все функции `< 80L`, `0` `as any`/`@ts-ignore`.

---

## 🧪 4. Проверочные кейсы (вход → ожидаемое)

| ID | Вход / сценарий | Ожидаемый результат |
|---|---|---|
| CU1 | `layoutCalendarChips` с событиями при `x = -120`, `x = -1`, `x = paneWidth + 5` (`paneWidth = 800`, `paneHeight = 400`) | Все 3 отброшены (`placed.length === 0`); ни один чип не прижат к `x = 0` или `x = paneWidth` |
| CU2 | `layoutCalendarChips` с 1 чипом при `x = 300`, `width = 60`, `paneHeight = 400` | `row = 0`, `x = 270`, `y = 400 - 4 - 14 = 382` (у нижней границы pane 0, не у `y = 0`) |
| CU3 | `layoutCalendarChips` с 3 близкими чипами `width = 60` при `x = 200, 225, 240` (разные `x`, но прямоугольники пересекаются) | Разложены без перекрытий в 3 ряда снизу вверх (`row = 0, 1, 2`), `y = 382, 366, 350` |
| CU4 | `layoutCalendarChips` с 2 непересекающимися чипами `width = 50` при `x = 100` и `x = 200` | Оба в нижнем ряду `row = 0` (`y = 382`) |
| CU5 | `layoutCalendarChips` с 6 событиями в одной точке `x = 300` (2 `high`, 2 `med`, 2 `low`) | Размещено ровно `MAX_STACK_ROWS = 4` чипа: оба `high` и оба `med` в рядах `0..3`; оба `low` отброшены |
| CU6 | `calendarFromDateIso("2027-03-31", 1)`, `calendarFromDateIso("2024-03-31", 1)`, `calendarFromDateIso("2027-01-02", 12)` | `"2027-02-28"`, `"2024-02-29"`, `"2026-01-02"` (кламп конца месяца, без перескока на март) |
| CU7 | `sanitizeChartCalendar({})`, `sanitizeChartCalendar({ historyMonths: 0 })`, `sanitizeChartCalendar({ historyMonths: 120 })`, `sanitizeChartCalendar({ historyMonths: 18.4 })` | `historyMonths`: `12`, `1`, `60`, `18` |
| CU8 | `useChartCalendar` (ручной/DevTools check): открыт `SBER.TQBR` с дефолтом `historyMonths = 12` | Запрос уходит `GET /api/calendar/ticker/SBER.TQBR?from=2026-01-02` (без `to`); будущий `2027-07-19` виден, 2016–2021 гг. не загружаются |
| CU9 | Браузерный смок на `SBER.TQBR` и `IMOEX` (`D/W/M`, зум/пан влево-вправо, открытие RSI/Цикл КС, `dark ↔ light`, смена `historyMonths` `3М → 24М` + `F5`, «Сбросить секцию») | Чипы внизу pane 0 над осью дат (легенда OHLC свободна); при прокрутке за левый край чипы исчезают, не слипаясь в столбик; близкие события стакаются снизу вверх без налегания; настройка сохраняется после `F5` и сбрасывается на `12` по «Сбросить секцию»; 0 ошибок консоли и 0 `setData` на живом тике |

---

## DoD (из `AGENTS.md` §9)

- [ ] `pnpm typecheck` **и** `pnpm typecheck:node` — exit 0
- [ ] `pnpm test` — все тесты зелёные (включая новый `src/shared/__tests__/chart-calendar-layout.test.ts`)
- [ ] `pnpm docs:sync` + `pnpm docs:check` — exit 0
- [ ] `pnpm build` — успешно
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → 0
- [ ] Anti-scope: `git diff --stat` подтверждает `+0` строк в `server/*`, `useChartRender.ts`, `ChartView.vue`, `useChartDrawings.ts`, `index.html`, `package.json`
- [ ] Все изменённые и новые файлы `< 300` строк, функции `< 80` строк
- [ ] Ручной браузерный смок CU9 выполнен (или явно указан в списке пропущенного для стенда владельца)
- [ ] Реплика исполнителя заканчивается списком пропущенного и оставшихся рисков
