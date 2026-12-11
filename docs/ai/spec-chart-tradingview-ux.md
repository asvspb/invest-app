# ТЗ: UI/UX-редизайн вкладки «График» в стиле TradingView (full-bleed)

- **Дата:** 2026-12-11
- **Роль:** Architect & TechLead (`docs/ai/architect.md`, `AGENTS.md`)
- **Базовый срез:** `origin/master` `dd8d326` (Charts v2 Этапы 1–3 приняты, 63 тест-файла / 604 теста).
- **Цель:** перевести вкладку «График» в полноэкранную рабочую область формата TradingView (Top Bar 44px + гибкий full-bleed холст `lightweight-charts` v5 + Right Tool Rail 44px с SVG-иконками + Floating Legend с обновлением по `subscribeCrosshairMove` + плавающие статусы без скачков высоты), не затронув остальные 12 вкладок приложения.
- **Новые npm-зависимости:** **0** (только лёгкие inline SVG и существующие CSS-токены).
- **Бэкенд (`server/*`) и чистая логика (`src/shared/*`):** **0 правок** (контракты API и тесты не меняются).

---

## Шаг 0 (обязательный, до первой правки кода)

Сверить локальный `HEAD` и бюджет строк (все файлы строго `< 300` строк, все функции `< 80` строк):

```bash
git log --oneline -5
wc -l index.html src/main.ts src/styles/layout.css src/styles/data-workspace.css \
      src/app/components/ChartView.vue src/app/components/ChartToolbar.vue \
      src/app/components/useChartRender.ts src/app/components/useChartDrawings.ts \
      src/app/components/chart-theme.ts
Ожидаемые размеры на dd8d326: index.html 291, src/main.ts 61, layout.css 238, data-workspace.css 205, ChartView.vue 137, ChartToolbar.vue 135, useChartRender.ts 123, useChartDrawings.ts 286 (критически близко к лимиту 300!), chart-theme.ts 75.
Примечание: корневого styles.css в репозитории нет — все стили лежат в src/styles/*.css и подключаются в src/main.ts.
1. Blast Radius и изоляция full-bleed режима
1.1 Как изолировать full-bleed строго на вкладку «График»
В index.html:279-280 у секции #panel-chart заменить только один атрибут (0 новых строк):
data-layout="wide" → data-layout="fullbleed".
В src/styles/layout.css после блока @media (max-width: 768px) (чтобы мобильный padding не перебил padding: 0) добавить изолированные правила через :has():
CSS
/* Full-bleed режим только для вкладок с data-layout="fullbleed" (График).
   Все вкладки calc / wide этим селектором не затрагиваются. */
.app-main:has(> .tab-panel[data-layout="fullbleed"].active) {
  padding: 0;
  display: flex;
  flex-direction: column;
  height: calc(100dvh - var(--topbar-height));
  overflow: hidden;
}

.tab-panel[data-layout="fullbleed"].active {
  max-width: none;
  min-height: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
}

.tab-panel[data-layout="fullbleed"].active > #chart-root {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
Остальные 12 вкладок (data-layout="calc" и data-layout="wide") не меняют ни одного пикселя.
min-height: 0 на каждом flex-уровне обязателен, чтобы .tv-canvas сжимался/растягивался строго в пределах calc(100dvh - var(--topbar-height)) без вертикального скролла страницы.
1.2 Карта изменений и бюджеты строк
Файл	Сейчас → Бюджет	Что меняется
index.html	291 → 291	#panel-chart: data-layout="wide" → data-layout="fullbleed"
src/styles/layout.css	238 → < 265	Изолированные full-bleed правила (после @media (max-width: 768px))
src/styles/data-workspace.css	205 → ~162	Удалить старые .chart-* правила (строки 162–205), перенести в chart-workspace.css
src/styles/chart-workspace.css	новый → < 240	Вся TradingView-раскладка: .tv-shell, .tv-topbar, .tv-body, .tv-stage, .tv-canvas, .tv-legend, .tv-rail, .tv-popover, .tv-toast-layer, .tv-fullscreen, responsive @media
src/main.ts	61 → 62	Добавить import "./styles/chart-workspace.css";
src/app/components/ChartToolbar.vue	135 → < 190	Компактная 44px Top Bar: тикер, компактный ввод <SECID>.TQBR, D/W/M/Y, поповер Индикаторы (N), статус источника + stale + кнопка Обновить + кнопка Во весь экран (кнопки рисования переносятся в ChartToolRail)
src/app/components/ChartToolRail.vue	новый → < 115	Вертикальная 44px панель справа (на < 640px — нижний горизонтальный док) с inline SVG-иконками: Курсор, Линия, Канал, Фибо, Удалить
src/app/components/ChartFloatingLegend.vue	новый → < 110	Плавающая полупрозрачная легенда в левом верхнем углу канваса (тикер, дата, O/H/L/C, ±%, объём V при наличии, значения активных EMA/SMA/OBV/RS)
src/app/components/ChartView.vue	137 → < 185	Компоновка .tv-shell, isFullscreen, приоритет Escape, быстрые Map-индексы для FloatingLegend по hoveredDate, подписка на tab:changed
src/app/components/useChartRender.ts	123 → < 160	Убрать MAIN_HEIGHT = 420 и height ref; createChart(el, { autoSize: true }); пропорции панелей через setStretchFactor; подписка subscribeCrosshairMove → hoveredDate; метод fit()
src/app/components/useChartDrawings.ts	286 → < 296	Лимит 300! Не раздувать: отсекать клики в правую ценовую шкалу (x <= pane0Width), вернуть hasActiveInteraction для приоритета Escape (если не влезает в < 296 — вынести toPoint / константы TOKENS/ERROR_TEXT в отдельный хелпер)
src/app/components/chart-theme.ts	75 → < 95	Явные токен-цвета для crosshair (линии и подложки меток на осях) в светлой и тёмной темах
2. Точная CSS-сетка рабочей области (TradingView layout)
Code
┌─────────────────────────────────────────────────────────────────────────┐
│ .tv-topbar (44px, flex, border-bottom)                                  │
│ [Тикер ▾] [SBER.TQBR +] | [D W M Y] | [Индикаторы (3) ▾]   [src][↻][⤢] │
├───────────────────────────────────────────────────────────────────┬─────┤
│ .tv-stage (minmax(0, 1fr), position: relative, overflow: hidden)  │.tv- │
│ ┌───────────────────────────────────────────────────────────────┐ │rail │
│ │ .tv-legend (abs top:8 left:10 right:76, pointer-events:none)  │ │44px │
│ │ IMOEX · 2026-12-11  O 2250  H 2270  L 2235  C 2243 (−0.3%)    │ │ [↖] │
│ │ ● EMA 20 2295.4  ● SMA 200 2448.7  ● RS 98.4                  │ │ [╱] │
│ └───────────────────────────────────────────────────────────────┘ │ [⫽] │
│                                                                   │ [≡] │
│                         .tv-canvas                                │ ─── │
│                  (flex: 1; min-height: 0;                         │ [🗑] │
│                   LWC v5 autoSize: true)                          │     │
│                                                                   │     │
│              [ .tv-toast-layer (abs bottom:34px) ]                │     │
└───────────────────────────────────────────────────────────────────┴─────┘
2.1 Контейнер и режим «Во весь экран»
.tv-shell: display: flex; flex-direction: column; flex: 1; min-height: 0; width: 100%; background: var(--color-surface); overflow: hidden;
.tv-shell.tv-fullscreen: position: fixed; inset: 0; z-index: 400; width: 100vw; height: 100dvh;
Использовать именно CSS-псевдофуллскрин, не Browser Fullscreen API (в iframe и при ограничениях политики Fullscreen API может тихо падать; CSS position: fixed; inset: 0; z-index: 400 перекрывает .topbar z:100 и .sidebar z:110/300 надёжно везде).
2.2 Верхняя панель .tv-topbar
min-height: 44px; flex-shrink: 0; display: flex; align-items: center; gap: 0.5rem; padding: 0.25rem 0.75rem; border-bottom: 1px solid var(--color-divider); background: var(--color-surface);
Запрещено вешать overflow-x: auto на .tv-topbar, иначе position: absolute поповер «Индикаторы» будет обрезаться по вертикали! На < 1024px разрешить flex-wrap: wrap с плотным gap: 0.35rem 0.5rem.
Состав слева направо:
Селектор тикеров (<select> с <optgroup> «Внешние» / «MOEX», компактная ширина 10.5rem).
Компактная форма ввода <SECID>.TQBR (width: 7.5rem, кнопка → / Открыть; ошибка формата customError показывается как компактная плашка/тултип или в .tv-toast-layer, не ломая высоту 44px).
Вертикальный разделитель .tv-sep (width: 1px; height: 20px; background: var(--color-divider)).
Segmented-группа D | W | M | Y (height: 30px, без лишних отступов).
Вертикальный разделитель .tv-sep.
Кнопка-триггер поповера Индикаторы с счётчиком включённых (Индикаторы · 3 ▾, aria-expanded, aria-haspopup="true").
Внутри .tv-popover (position: absolute; top: calc(100% + 4px); left: 0; z-index: 30; min-width: 190px; background: var(--color-surface); border: 1px solid var(--color-border); border-radius: var(--radius-md); box-shadow: var(--shadow-lg); padding: 6px;):
4 чекбокса/переключателя с цветным индикатором-точкой (цвета из --color-primary, --color-fetch, --color-warning, --color-secondary): EMA 20, SMA 50, SMA 200, OBV.
Закрывается по клику вне поповера (pointerdown на document) и по Escape.
Правый блок (margin-left: auto; display: flex; align-items: center; gap: 0.4rem):
Компактная метка источника (MOEX ISS · кеш / Yahoo, скрывать текст на < 768px, оставляя бейдж устарело при stale);
Иконка-кнопка «Обновить» (30×30px, спиннер/disabled при loading);
Иконка-кнопка «Во весь экран / Свернуть» (30×30px, aria-pressed="isFullscreen").
2.3 Основная сетка .tv-body, .tv-stage, .tv-rail
Desktop (≥ 640px):
.tv-body: flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(0, 1fr) 44px;
.tv-stage: position: relative; min-width: 0; min-height: 300px; display: flex; flex-direction: column; overflow: hidden;
.tv-canvas: flex: 1; min-height: 0; width: 100%; height: 100%;
.tv-rail: width: 44px; border-left: 1px solid var(--color-divider); background: var(--color-surface); display: flex; flex-direction: column; align-items: center; padding: 6px 0; gap: 4px;
Mobile (< 640px):
.tv-body: grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 1fr) 44px;
.tv-rail: width: 100%; height: 44px; flex-direction: row; justify-content: center; border-left: none; border-top: 1px solid var(--color-divider); padding: 0 8px;
Кнопки в .tv-rail (ChartToolRail.vue):
34×34px, border-radius: var(--radius-sm), border: 1px solid transparent, цвет var(--color-text-secondary).
Активный инструмент: background: var(--color-primary-light); color: var(--color-primary); border-color: var(--color-primary-border);.
Hover: background: var(--color-surface-hover); color: var(--color-text-primary);.
Кнопка удаления: disabled при !hasSelection (opacity: 0.35; cursor: not-allowed), при активном выделении hover → color: var(--color-danger); background: var(--color-danger-light);.
5 лёгких inline SVG (18×18, viewBox="0 0 24 24", fill="none", stroke="currentColor", stroke-width="1.75"):
Курсор / навигация (tool === null)
Трендовая линия (trendline)
Параллельный канал (channel)
Уровни Фибоначчи (fib)
Разделитель .tv-rail-sep + Удалить выделенную фигуру (deleteSelected)
Обязательные title + aria-label + aria-pressed (для инструментов). Никаких onXxx-пропов (v-model:tool + emit('deleteSelected')).
2.4 Плавающая легенда .tv-legend (ChartFloatingLegend.vue)
Позиционирование: position: absolute; top: 8px; left: 10px; right: 76px; z-index: 5; pointer-events: none; (right: 76px — чтобы не налезать на правую ценовую шкалу LWC).
Контейнер-плашка внутри: display: inline-flex; flex-direction: column; gap: 2px; max-width: 100%; padding: 4px 8px; border-radius: var(--radius-sm); background: color-mix(in srgb, var(--color-surface) 84%, transparent); backdrop-filter: blur(4px); font-variant-numeric: tabular-nums;
Строка 1 (OHLCV):
TICKER (жирный --color-text-primary) · дата YYYY-MM-DD (--color-text-muted)
O / H / L / C (метки O/H/L/C приглушённые --color-text-muted, значения --color-text-primary или в цвет свечи --color-success/--color-danger)
изменение к предыдущему бару ±X,XX % (знак текстом + .num-pos/.num-neg)
объём V <формат K/M/B> — только если у бара volume > 0 (на спотовых тикерах без объёма скрыт).
Строка 2 (индикаторы, компактно в ряд flex-wrap: wrap; gap: 0.75rem):
Только включённые оверлеи с цветной точкой + значением на hoveredDate (или последнем баре): EMA 20, SMA 50, SMA 200;
При включённом OBV и hasVolume: OBV <формат K/M/B>;
При отображении RS (IMOEX/RGBI): RS <значение>.
При loading && !bar: показывать компактную однострочную плашку «Загрузка котировок…» внутри .tv-legend (не сдвигать холст и не скрывать .tv-canvas через v-if).
2.5 Плавающие подсказки и ошибки .tv-toast-layer
Позиционирование: position: absolute; bottom: 34px; left: 50%; transform: translateX(-50%); z-index: 6; display: flex; flex-direction: column; align-items: center; gap: 4px; max-width: calc(100% - 96px); pointer-events: none;
Содержимое (каждый элемент — компактная пилюля, pointer-events: none для подсказок и pointer-events: auto для ошибок с role="alert"):
Подсказка активного рисования (при tool !== null: «Кликните 1-ю из 2 точек…» / для канала 3 точки; при selectedId !== null: «Перетащите точки · Del — удалить · Esc — снять выделение»);
Инфо-плашка obvUnavailable («Нет данных об объёме для данного инструмента», role="status");
Плашки ошибок error / rsError / drawingError / customError (фон --color-danger-light, бордер --color-danger-border, текст --color-danger).
Нулевой layout shift: ни одна подсказка/ошибка не меняет высоту .tv-topbar и .tv-canvas.
3. Интерактив, ресайз и краевые случаи
3.1 Гибкая высота и нижние панели OBV / RS (useChartRender.ts)
Удалить MAIN_HEIGHT = 420, PANE_HEIGHT = 120 и height = ref(...).
В mount(): вызывать createChart(el.value, { autoSize: true }) без фиксированного height.
В ChartView.vue: убрать :style="{ height: ${height}px }" у <div ref="chartEl" class="tv-canvas">.
Пропорции панелей внутри одного viewport:
При открытии OBV (1 доп. панель) и/или RS (2 доп. панели) высота контейнера .tv-canvas не растёт за пределы viewport (не появляется вертикальный скролл страницы).
Управлять распределением высоты через setStretchFactor:
pane 0 (свечи): stretchFactor = 4 (при 1 доп. панели → 80% / 20%, при 2 доп. панелях → 67% / 16.5% / 16.5%);
каждая нижняя панель (pane 1, pane 2): stretchFactor = 1.
При переключении OBV / RS убедиться, что applyTheme() вызывается после ensureLower(...) (как сейчас в ChartView.vue:88-91), а также поправить баг порядка priceFormat в chart-theme.ts:69: когда OBV выключен, а RS включён, lower[0] — это RS, а не OBV! Передавать в applyChartTheme пары { kind: "obv" | "rs"; series: ChartSeries } (или массив lowerKinds), чтобы RS не получал priceFormat: { type: "volume" } и цвет OBV при выключенном OBV!
Первое открытие вкладки «График» (из hidden → active):
Когда приложение открывается на другой вкладке, #panel-chart имеет display: none (0×0px).
В ChartView.vue подписаться на document.addEventListener("tab:changed", onTabChanged) (с очисткой в onUnmounted): при detail.tab === "chart" на requestAnimationFrame вызывать fit() (chart.timeScale().fitContent()) и drawings.requestRedraw(), чтобы свечи и разметка корректно вписывались после первого показа вкладки.
3.2 subscribeCrosshairMove для Floating Legend (useChartRender.ts + ChartView.vue)
В useChartRender.ts:
Экспонировать hoveredDate = ref<string | null>(null).
Написать чистый хелпер extractIsoTime(time: Time | undefined): string | null без as any:
если typeof time === "string" → вернуть time;
если объект { year, month, day } (BusinessDay) → отформатировать YYYY-MM-DD;
иначе null.
В mount(): chart.subscribeCrosshairMove(onCrosshairMove), где onCrosshairMove(param):
если !param.point || !param.time → hoveredDate.value = null;
иначе → hoveredDate.value = extractIsoTime(param.time).
В dispose(): обязательно chart?.unsubscribeCrosshairMove(onCrosshairMove) до chart?.remove().
При смене тикера/ТФ (в render) сбрасывать hoveredDate.value = null только если новой серии нет или дата отсутствует в текущем наборе (при перерисовке без движения мыши легенда автоматически покажет последний бар).
В ChartView.vue — O(1) lookup, без линейного поиска на mousemove:
Построить computed-индексы Map<string, number> (дата → индекс свечи в candles.value) и Map<string, number | null> для каждого активного индикатора/OBV/RS.
activeCandleIndex: если hoveredDate.value найдена в dateIndexMap → её индекс; иначе candles.value.length - 1.
chgPct: к предыдущей свече candles[idx - 1] (если idx > 0), иначе (close / open - 1) * 100.
3.3 useChartDrawings.ts при ресайзе, полноэкранном режиме и смене темы
Бюджет строк (useChartDrawings.ts уже 286 строк!):
Строго соблюдать < 300 строк. Если правки ниже приближают файл к 295+ строкам — вынести константы ERROR_TEXT / TOKENS / BLOCKED_KEYS или toPoint в отдельный небольшой хелпер (chart-drawing-helpers.ts, < 50 строк).
Отсечение правой ценовой шкалы при клике/перетаскивании:
Сейчас inMainPane(y) проверяет только вертикальные границы pane 0, но не ширину графика: клик по правой ценовой шкале (для вертикального зума) при активном инструменте рисования поставит точку фигуры.
Расширить проверку до inMainPlot(x, y): y >= 0 && y <= pane0Height && x >= 0 && x <= (elWidth - chart.priceScale("right").width()).
Полноэкранный режим и ресайз:
При переключении .tv-fullscreen LWC autoSize пересчитает размер контейнера, но для мгновенной синхронизации разметки экспонировать из useChartDrawings метод requestRedraw: () => primitive.requestRedraw() и вызывать его в requestAnimationFrame после переключения isFullscreen и tab:changed.
Приоритет клавиши Escape (без случайного выхода из fullscreen):
Экспонировать из useChartDrawings геттер/метод hasActiveInteraction(): boolean (true, если активен dragging, tool.value !== null или selectedId.value !== null).
Порядок обработки Escape:
Если открыт поповер «Индикаторы» → закрыть только поповер.
Иначе если drawings.hasActiveInteraction() → отменить drag / сбросить инструмент / снять выделение фигуры (уже делает useChartDrawings).
Иначе если isFullscreen.value → выйти из полноэкранного режима (isFullscreen.value = false).
Внимание на порядок слушателей: либо обрабатывать Escape централизованно (или чтобы useChartDrawings ставил event.stopImmediatePropagation() при срабатывании отмены, либо передавать колбэк/реф — без гонки двух window.addEventListener("keydown")).
Смена темы (theme:changed):
ChartView.vue вызывает applyAllTheme() (applyTheme() + drawings.applyDrawingTheme()).
В chart-theme.ts добавить стили crosshair:
Ts
crosshair: {
  vertLine: { color: t.borderColor, labelBackgroundColor: t.surfaceSubtle },
  horzLine: { color: t.borderColor, labelBackgroundColor: t.surfaceSubtle },
}
(читать --color-surface-subtle и --color-text-primary через readToken, без хардкода hex — гарантирует контраст в обеих темах).
4. Чек-лист задач для кодера
Изоляция full-bleed: обновить data-layout="fullbleed" в index.html, добавить :has(...) правила в конец src/styles/layout.css, вынести .chart-* из data-workspace.css в новый src/styles/chart-workspace.css и подключить его в src/main.ts.
Гибкий рендер и crosshair: обновить useChartRender.ts (autoSize: true без фиксированного height, stretch-факторы 4 / 1 / 1, hoveredDate через subscribeCrosshairMove/unsubscribeCrosshairMove, fit()), обновить chart-theme.ts (crosshair + явная передача типов нижних панелей obv/rs, закрыв баг формата оси RS при выключенном OBV).
Разметка и бюджет строк: аккуратно добавить проверку правой ценовой шкалы и requestRedraw/hasActiveInteraction в useChartDrawings.ts (строго < 300 строк!).
Компоненты UI:
переработать ChartToolbar.vue в 44px Top Bar с поповером «Индикаторы» и кнопкой «Во весь экран»;
создать ChartToolRail.vue (5 inline SVG-кнопок, адаптация в нижний док на < 640px);
создать ChartFloatingLegend.vue (OHLCV + ±% + активные индикаторы с цветными точками, pointer-events: none, полупрозрачная подложка);
собрать новую компоновку в ChartView.vue с .tv-toast-layer, O(1) Map-индексами легенды, tab:changed и приоритетом Escape.
Проверки и браузерный смок (см. DoD ниже).
5. Критерии приёмки (DoD — AGENTS.md §9, полный)

npm run typecheck и npm run typecheck:node — exit 0

npm test — все 63 тест-файла / 604 теста зелёные (регрессий нет)

npm run build succeeds → dist/ + dist/server/server.js собраны чисто

Все новые и изменённые файлы строго < 300 строк (особое внимание на useChartDrawings.ts и index.html), все функции < 80 строк

grep -rn "as any\|@ts-ignore" src/ server/ → 0; v-html = 0; onXxx-пропов в Vue SFC = 0; новых npm-зависимостей = 0

Регрессия других вкладок: «Банковский», «Советник», «Портфель», «Рейтинг», «Рынок», «Книга» сохраняют прежнюю ширину (calc/wide), отступы и вертикальный скролл

Браузерный смок «Графика» в тёмной И светлой темах:
вкладка «График» занимает 100 % ширины и высоты рабочей области без вертикального скролла страницы;
переключение с другой вкладки на «График» (hidden → active) корректно вписывает свечи и разметку;
наведение курсора обновляет O/H/L/C/V, ±% и значения всех включённых индикаторов в Floating Legend, увод курсора возвращает последний бар;
включение/выключение OBV (на SBER.TQBR показывает панель и объём V, на xauusd скрывает панель и показывает плашку без скачка высоты холста) и RS (IMOEX/RGBI) не ломает высоту, формат оси RS и цветовую схему;
рисование трендовой, канала и Фибоначчи с правой панели (клики, перетаскивание ручек, удаление Delete и кнопкой корзины), клики по правой шкале цен и нижней панели OBV/RS не ставят ложных точек;
кнопка «Во весь экран» разворачивает график поверх шапки и сайдбара, Escape сначала закрывает поповер/снимает инструмент/выделение, и только затем сворачивает fullscreen;
на ширине 390px и 768px нет горизонтального переполнения, ChartToolRail перестраивается в нижнюю панель на < 640px;
контраст легенды, сетки, crosshair, разметки и кнопок читаем в обеих темах.

Диф минимален (AGENTS.md §6.7), shortcut:-маркеры (если есть) занесены в docs/tech-debt.md (§6.8)

Отчёт кодера завершается списком пропущенного и оставшихся рисков
