# ТЗ: сохранение вида «Графика» (таймфрейм и видимое окно по тикерам)

> **Статус:** **УТВЕРЖДЕНО ВЛАДЕЛЬЦЕМ (2026-12-22):** непосещённый тикер наследует `defaultTf`; `priceAutoScale` исключён из Этапа 1 (всегда `autoScale: true` на смене тикера/TF, ручное ценовое окно — Этап 2 при необходимости). Готово к передаче кодеру.
> **Дата:** 2026-12-22 · **База аудита:** `67135e0` (локальный HEAD сверить Шагом 0)

---

Проведён параноид-аудит черновика ТЗ на соответствие инвариантам Lightweight Charts v5.4.0, архитектуре invest-app (HEAD 67135e0, в т.ч. futureAxis, SWR, TD-55/TD-56, chart:select-ticker, watch-list useChartRender.ts = 293/300) и правилам AGENTS.md §6–§9.
🔍 Что найдено в черновике (8 дефектов и улучшений до старта кодинга)
P0 — candles[clampedIdx] ломает инвариант DataLayer (риск повторения INC-002):
В LWC v5 DataLayer объединяет даты всех серий (основная, futureAxis, RS-бенчмарк IMOEX на xauusd/btc.v). Индекс logicalRange не обязан совпадать с индексом массива candles[] — чтение candles[clampedIdx] даст дрейф окна на каждом F5/переключении.
Фикс: маппинг logical ↔ candle.date делать строго через бинарный поиск по timeScale.timeToIndex(candles[k].date, true) (монотонная ф-я, ≤ 13 вызовов на 8 000 баров, < 0.02 мс, иммунна к лишним датам в DataLayer и не зависит от экранных координат).
P0 — Кламп к candles уничтожает правый отступ 25% и проекцию в futureAxis:
fitter.fitWithMargin() и работа с каналами в будущее держат logicalRange.to > lastCandleIdx. Кламп к candles[last].date при каждом переключении/F5 будет прижимать последнюю свечу вплотную к правой оси (а при панорамировании в будущее вообще отбросит диапазон как < 2 баров).
Фикс (и минус shortcut:-долг): хранить { from, to, fromOffset?, toOffset? } (смещения в барах относительно якорных дат, с округлением до 0.01). Тогда правое поле futureAxis и суббарная позиция восстанавливаются пиксельно точно без записи нового техдолга в docs/tech-debt.md.
P0 — timeToIndex(date, true) молча зажимает даты вне истории:
При смене провайдера с длинной истории (Yahoo 15 лет) на короткую (MOEX 1 год) timeToIndex("2016-01-01", true) вернёт 0 вместо null, и график откроет невалидный огрызок на левом краю.
Фикс: до вызова timeToIndex явно проверять пересечение [saved.from, saved.to] с [candles[0].date, candles.at(-1).date] и итоговую ширину (toIdx + toOffset) - (fromIdx + fromOffset) >= MIN_VISIBLE_BARS (2).
P0 — Гонка тикера/свечей во время асинхронной загрузки + потеря последнего жеста в дебаунсе 250 мс:
При переключении IMOEX → SBER (сеть 400 мс), если ticker уже стал "SBER", а candles ещё от IMOEX (или []), подписка запишет окно IMOEX в SBER и преждевременно зафиксирует seriesKey = "SBER". Фикс: передавать в render() именно loadedTicker (тикер текущих candles), а при candles.length === 0 не обновлять appliedSeriesKey и не сохранять.
Если владелец подвигал график и за < 250 мс переключил тикер или нажал F5 — дебаунс либо потеряет жест, либо запишет его под новый тикер. Фикс: фиксировать (ticker, tf, capturedRange) в pendingSnapshot, сбрасывать его синхронно (flush()) при смене (ticker, tf), на pagehide/visibilitychange(hidden) и в dispose(); а в resetView() — отменять pendingSnapshot (иначе таймер через 100 мс перезапишет сброс обратно!).
P1 — Бюджет useChartRender.ts (293 / 300 строк — запас всего 7 строк!):
Прямая встройка isRestoring, подписки, restore, resetView и dispose добавит ~30–35 строк и пробьёт лимит 300 (AGENTS.md §6.1).
Фикс: вынести LWC-связку в отдельный контроллер src/app/components/chart-view-sync.ts (< 150 стр., включая runMuted(fn) строго через try/finally и защиту от событий скрытой вкладки clientWidth === 0 + защиту updateLastBar при обрезке axisSeries!). В useChartRender.ts уйдёт ≤ +5 чистых строк (заодно убрать мёртвую ветку if (chart && stage2) в dispose() → остаёмся ≤ 290/300).
P1 — priceAutoScale?: boolean в черновике — мёртвое поле с риском пустого графика:
Оно объявлено в TickerViewState, но нигде не пишется и не читается; а голое восстановление autoScale: false без сохранённого ценового диапазона { min, max } при смене тикера (xauusd 2700 → SBER 270) уводит свечи за экран.
Фикс: убрать priceAutoScale из Этапа 1 (AGENTS.md §6.7, явный non-goal — на смене тикера/TF всегда autoScale: true; вертикальный диапазон выносить отдельно, только если реально понадобится).
P1 — Двойной fetch в useChartData.ts и рассинхрон F5 для новых тикеров:
В черновике suppressNextTfSave подавляет только запись, но при раздельном watch(tf) программная смена tf всё равно запустит повторный refresh() на следующем микротике. Фикс: явный action setTf() / флаг подавления watcher'а + проверка в Шаге 0, делает ли смена tf сетевой запрос или только локальный ресемплинг.
Fallback на tf.value при переключении IMOEX (W) → SBER (M) → IMOEX (W) → новый GAZP покажет GAZP в W, а после F5 (loadSavedTf() = M) перепрыгнет в M. Фикс: единый fallback defaultTf (хранится в ChartViewStateMap с ленивой неразрушающей миграцией из chart-tf) используется одинаково и при инициализации, и при переключении на непосещённый тикер → 100% идемпотентность после F5.
P2 — Cross-tab lost update, ChartView.vue в Blast Radius, отсутствие Шага 0:
При одновременной работе двух вкладок (IMOEX в A, SBER в B) запись из кэша памяти затрёт изменения второй вкладки. Фикс: на flush выполнять read-modify-write патч (перечитать localStorage, смержить дельту (ticker, tf), записать); при входящем storage-событии обновлять только in-memory кеш (не дёргать активный график в другой вкладке).
В Blast Radius добавлены пропущенный ChartView.vue (проброс loadedTicker, помня про слепое пятно TS 7 в .vue) и обязательный Шаг 0 кодера.
🏗 Обновлённый Архитектурный разбор & Blast Radius
Зависимости и бэк: 0 новых npm-зависимостей, 0 миграций SQLite, 0 правок server/* и src/styles/*.
Хранилище: отдельный ключ localStorage["invest.chart.view.v1"] — сознательно не смешивается с invest.chart.settings.v1 (экспортируемый конфиг оформления/индикаторов, spec-chart-settings-center.md В4).
Разбиение на 2 атомарных коммита (поимённый git add, без git add -A):
Коммит A (ядро + адаптеры + TDD-тесты): chart-view-state.ts, chart-view-storage.ts, chart-view-sync.ts, тесты chart-view-state.test.ts и chart-view-sync.test.ts.
Коммит B (интеграция + смок): useChartData.ts, useChartRender.ts, ChartView.vue.
Коммит	Файл	Бюджет строк	Назначение
A	src/shared/chart-view-state.ts	новый < 175	Чистая схема v1 (defaultTf, byTicker[key] = { tf, ranges, updatedAt }), allowlist-парсер, календарная проверка дат, fromOffset/toOffset, LRU 80, no-op сравнение
A	src/app/components/chart-view-storage.ts	новый < 160	Адаптер localStorage["invest.chart.view.v1"]: ленивая миграция из chart-tf (старый ключ не удалять), дебаунс 250 мс, атомарный merge-on-flush, pagehide/visibilitychange flush, storage-sync, QuotaExceededError retry
A	src/app/components/chart-view-sync.ts	новый < 150	Контроллер LWC: бинарный поиск logical ↔ candle.date через timeToIndex, captureTimeRange/resolveLogicalRange, runMuted (try/finally), attach/dispose, защита скрытой вкладки (width === 0), отмена pending на clearCurrent
A	src/shared/__tests__/chart-view-state.test.ts	новый < 220	TDD: парсер, битый JSON, prototype pollution, невалидные даты, defaultTf/миграция, clearTickerRange сохраняет tf, LRU 85 → 80, no-op dedup
A	src/app/components/__tests__/chart-view-sync.test.ts	новый < 180	TDD со стабом ITimeScaleApi: смещённый DataLayer (RS), правое поле futureAxis (toOffset > 0), обрезанная история вне диапазона → null, ширина < 2 → null, отмена дебаунса при clearCurrent
B	src/app/components/useChartData.ts	263 → < 285	Инициализация tf через resolveTickerTf, переключение тикера (вкл. chart:select-ticker) без двойного fetch, экспорт loadedTicker
B	src/app/components/useChartRender.ts	293 → ≤ 290	Подключение chart-view-sync (минимум строк + очистка мёртвой ветки dispose()), обёртка runMuted на render/scrollToDate/updateLastBar/resetView
B	src/app/components/ChartView.vue	сущ. < 280	Проброс loadedTicker в render() (обязательный браузерный смок — слепое пятно TS 7 .vue)
Anti-Scope (запрещено трогать): server/*, SQLite, useChartSettings.ts, invest.chart.settings.v1, useChartDrawings.ts (299/300), useChartVerticalPan.ts, chart-workspace.css, priceAutoScale (вынесено из Этапа 1).
0. Шаг 0 кодера (ОБЯЗАТЕЛЕН до первой правки на локальном HEAD)
Bash
git status --short && git log -6 --oneline
wc -l src/app/components/useChartData.ts src/app/components/useChartRender.ts \
      src/app/components/ChartView.vue src/app/components/useChartSettings.ts \
      src/app/components/chart-render-panes.ts src/app/components/chart-axis-future.ts \
      src/app/components/chart-initial-ticker.ts
grep -rnE "chart-tf|fitWithMargin|resetView|scrollToDate|updateLastBar|restoreVisibleRange|subscribeVisibleLogicalRangeChange|chart:select-ticker|ChartTimeframe|ChartRenderInput" src/app/components/ src/shared/
Зафиксировать в отчёте до кода:
Точные строки и способ переключения ticker/tf в useChartData.ts (делает ли смена tf сетевой запрос или только клиентский ресемплинг; как отрабатывает chart:select-ticker).
Точный seriesChanged / kindChanged / prevRange порядок в useChartRender.ts (вкл. updateLastBar и dispose()).
Существующую функцию нормализации тикера в chart-tickers.ts / chart-session-cache.ts (переиспользовать, не дублировать — AGENTS.md §6.7).
📋 Детальное ТЗ
1. Чистое ядро — src/shared/chart-view-state.ts (без DOM/Vue/LWC)
Text
Константы:
  CHART_VIEW_STORAGE_KEY = "invest.chart.view.v1"
  LEGACY_CHART_TF_KEY    = "chart-tf"
  DEFAULT_TIMEFRAME      = "D"
  MAX_SAVED_TICKERS      = 80
  MAX_TICKER_KEY_LEN     = 32
  MAX_PAD_BARS           = 5000
  MIN_VISIBLE_BARS       = 2
  VALID_TIMEFRAMES       = ["D", "W", "M", "Y"]

Типы:
  TickerTimeRange:
    from: string             // валидная ISO-дата YYYY-MM-DD (UTC-календарь)
    to: string               // валидная ISO-дата YYYY-MM-DD, строго from <= to
    fromOffset?: number      // смещение в барах от якорной даты from (округлено до 0.01, clamp ±5000)
    toOffset?: number        // смещение в барах от якорной даты to (сохраняет правый отступ / futureAxis)

  TickerViewState:
    tf?: ChartTimeframe      // выставляется при явном выборе TF на этом тикере
    ranges: Partial<Record<ChartTimeframe, TickerTimeRange>>
    updatedAt: number        // ms timestamp для LRU

  ChartViewStateMap:
    version: 1
    defaultTf: ChartTimeframe
    byTicker: Record<string, TickerViewState>
Чистые функции:
normalizeTickerKey(raw: string): string | null — trim().toUpperCase(), проверка длины 1..32 и запрет __proto__/constructor/prototype (иначе null).
isValidIsoDate(s: string): boolean — формат /^\d{4}-\d{2}-\d{2}$/ + проверка реальности календарной даты через Date.UTC round-trip (отсекает 2026-02-31, 2026-99-99).
parseChartViewState(raw: string | null, legacyTfRaw?: string | null): ChartViewStateMap:
Строгий allowlist-парсинг; отклоняет массивы/примитивы/неверную version; игнорирует опасные ключи (Object.prototype.hasOwnProperty).
Если raw === null (первый запуск) — ленивая неразрушающая миграция defaultTf из legacyTfRaw (если валидный ChartTimeframe), иначе DEFAULT_TIMEFRAME.
Для каждого range: проверяет isValidIsoDate(from), isValidIsoDate(to), from <= to, санитизирует fromOffset/toOffset (Number.isFinite + clamp(±MAX_PAD_BARS) + round2).
В конце прогоняет LRU trim до MAX_SAVED_TICKERS.
resolveTickerTf(map, ticker): ChartTimeframe — entry?.tf ?? map.defaultTf.
getTickerRange(map, ticker, tf): TickerTimeRange | null.
isSameTimeRange(a, b): boolean — точное сравнение from, to, (fromOffset ?? 0), (toOffset ?? 0) для no-op дедупликации.
setTickerTf(map, ticker, tf, now): ChartViewStateMap — иммутабельно обновляет entry.tf, map.defaultTf = tf, entry.updatedAt = now, LRU trim.
setTickerRange(map, ticker, tf, range, now): ChartViewStateMap — если isSameTimeRange(prev, range) → вернуть исходный map (без лишней записи!); иначе обновить entry.ranges[tf] (не затирая entry.tf), updatedAt = now, LRU trim.
clearTickerRange(map, ticker, tf, now): ChartViewStateMap — удаляет только entry.ranges[tf], сохраняя entry.tf. Если у записи нет tf и пустые ranges — удалить запись тикера из byTicker.
2. Адаптер хранения — src/app/components/chart-view-storage.ts
Text
Состояние (singleton-модуль или фабрика):
  DEBOUNCE_MS = 250
  cache: ChartViewStateMap | null = null
  pending: { ticker: string; tf: ChartTimeframe; range: TickerTimeRange } | null = null
  timer: ReturnType<typeof setTimeout> | null = null

Поведение:
1. readState(): лениво читает localStorage[CHART_VIEW_STORAGE_KEY] + (при отсутствии) LEGACY_CHART_TF_KEY
   в try/catch; старый ключ chart-tf НЕ удалять.
2. commit(updater):
   - Выполняет read-modify-write поверх свежего localStorage (чтобы не терять изменения соседней вкладки!),
     проверяет ссылочное равенство (next === fresh → no-op), пишет JSON в try/catch.
   - При QuotaExceededError: console.warn с контекстом + одна попытка записи после обрезки LRU вдвое.
3. saveTickerTf(ticker, tf):
   - Немедленно (без дебаунса) вызывает commit(m => setTickerTf(m, ticker, tf, Date.now())).
   - Дублирует запись в LEGACY_CHART_TF_KEY для безопасного отката ветки (в try/catch).
4. scheduleTickerRange(ticker, tf, range):
   - Если pending существует для ДРУГОГО (ticker, tf) → сначала flushPendingRange()!
   - Кладёт pending = { ticker, tf, range }, перезапускает таймер 250 мс → flushPendingRange().
5. flushPendingRange():
   - Очищает timer; если pending === null → return.
   - Берёт snap = pending; pending = null; вызывает commit(m => setTickerRange(m, snap.ticker, snap.tf, snap.range, Date.now())).
6. cancelPendingRange(ticker?, tf?):
   - Сбрасывает timer и pending (обязательно вызывать в resetView() до clearTickerRange!).
7. clearSavedRange(ticker, tf):
   - cancelPendingRange() → commit(m => clearTickerRange(m, ticker, tf, Date.now())).
8. Подписки (attachGlobalListeners / detach):
   - window "storage" (e.key === CHART_VIEW_STORAGE_KEY): перечитать cache из e.newValue (тихо, без прыжка активного графика).
   - window "pagehide" и document "visibilitychange" (при hidden): flushPendingRange().
3. LWC-контроллер — src/app/components/chart-view-sync.ts
Text
Чисто-тестируемые хелперы (принимают минимальный интерфейс TimeScaleLike = { getVisibleLogicalRange, setVisibleLogicalRange, timeToIndex }):

1. captureTimeRange(timeScale, candles): TickerTimeRange | null
   - Если candles.length < 2 → return null.
   - logical = timeScale.getVisibleLogicalRange(); если !logical || (logical.to - logical.from) < MIN_VISIBLE_BARS → return null.
   - firstIdx = timeScale.timeToIndex(candles[0].date, true)
     lastIdx  = timeScale.timeToIndex(candles[candles.length - 1].date, true)
     если firstIdx === null || lastIdx === null → return null.
   - anchor(targetLogical):
       если targetLogical <= firstIdx → { date: candles[0].date, offset: round2(targetLogical - firstIdx) }
       если targetLogical >= lastIdx  → { date: candles[last].date, offset: round2(targetLogical - lastIdx) }
       иначе → бинарный поиск наибольшего k ∈ [0, candles.length - 1] с timeScale.timeToIndex(candles[k].date, true) <= targetLogical:
               idx = timeScale.timeToIndex(candles[k].date, true)
               вернуть { date: candles[k].date, offset: round2(targetLogical - idx) }
   - a = anchor(logical.from), b = anchor(logical.to).
   - Если a.date > b.date → return null.
   - Вернуть { from: a.date, to: b.date, ...(a.offset ? { fromOffset: a.offset } : {}), ...(b.offset ? { toOffset: b.offset } : {}) }.

2. resolveLogicalRange(timeScale, candles, saved): LogicalRange | null
   - Если candles.length < 2 → return null.
   - firstDate = candles[0].date, lastDate = candles[candles.length - 1].date.
   - Проверка пересечения с историей: если saved.to < firstDate || saved.from > lastDate → return null.
   - fromIdx = timeScale.timeToIndex(saved.from, true)
     toIdx   = timeScale.timeToIndex(saved.to, true)
     если fromIdx === null || toIdx === null → return null.
   - from = fromIdx + (saved.fromOffset ?? 0)
     to   = toIdx   + (saved.toOffset ?? 0)
   - Если !isFinite(from) || !isFinite(to) || (to - from) < MIN_VISIBLE_BARS → return null.
   - Вернуть { from, to }.

Контроллер createChartViewSync():
  - runMuted(fn): depth++; try { return fn(); } finally { depth--; }   // реентерабельный счётчик!
  - attach(chart, containerEl): подписка на subscribeVisibleLogicalRangeChange + global pagehide/storage.
      В обработчике: если depth > 0 || !ctx || ctx.candles.length < 2 || containerEl.clientWidth === 0 → return;
      captured = captureTimeRange(chart.timeScale(), ctx.candles);
      если captured → scheduleTickerRange(ctx.ticker, ctx.tf, captured).
  - setContext(ticker, tf, candles):
      если ctx изменился (ticker/tf) → flushPendingRange() со старым ctx!
      обновить ctx (если !ticker || candles.length < 2 → ctx = null).
  - restoreOrFit(chart, ticker, tf, candles, fallbackFit):
      saved = ticker ? getSavedRange(ticker, tf) : null
      resolved = saved ? resolveLogicalRange(chart.timeScale(), candles, saved) : null
      runMuted(() => {
        если resolved → chart.timeScale().setVisibleLogicalRange(resolved)
        иначе         → fallbackFit()
      })
  - clearCurrent(): если ctx → clearSavedRange(ctx.ticker, ctx.tf).
  - dispose(chart): flushPendingRange(), отписка от subscribeVisibleLogicalRangeChange и глобальных слушателей.
4. Интеграция таймфрейма — src/app/components/useChartData.ts
Инициализация: tf = ref<ChartTimeframe>(resolveSavedTickerTf(ticker.value)) (использует defaultTf с ленивой миграцией из chart-tf).
Экспортировать loadedTicker (обновляется синхронно с candles при завершении загрузки/взятии из chart-session-cache.ts), чтобы useChartRender никогда не связывал новый ticker со свечами предыдущего тикера.
Смена тикера (и из селектора, и по событию chart:select-ticker):
Вычислить nextTf = resolveSavedTickerTf(nextTicker).
Если nextTf !== tf.value: выставить suppressTfEffect = true; tf.value = nextTf; до запуска refresh(false) — ровно 1 запрос, без записи nextTf обратно в localStorage и без повторного срабатывания watch(tf).
Ручной выбор tf владельцем:
Вызывает saveTickerTf(ticker.value, frame) (обновляет byTicker[ticker].tf и defaultTf).
5. Интеграция масштаба — src/app/components/useChartRender.ts (≤ 290/300) + ChartView.vue
В ChartRenderInput добавить опциональное ticker?: string; из ChartView.vue передавать loadedTicker (а не сырой ticker во время загрузки!).
В mount(el): viewSync.attach(chart, el).
В render(input):
При input.candles.length === 0: очистить серии внутри viewSync.runMuted(...), viewSync.setContext("", input.tf, []), не фиксировать appliedSeriesKey как загруженный.
Обернуть setData + ветку восстановления/фита в viewSync.runMuted(...).
При dataChanged && (!prevRange || seriesChanged): viewSync.restoreOrFit(chart, input.ticker, input.tf, input.candles, () => fitter.fitWithMargin(...)).
При !seriesChanged && prevRange (в т.ч. toggle индикаторов TD-56, SWR-ревалидация, и проверить в Шаге 0 сохранение prevRange при смене Свечи ↔ Линия): оставить restoreVisibleRange(prevRange) внутри runMuted.
После успешного рендера: viewSync.setContext(input.ticker ?? "", input.tf, input.candles).
В updateLastBar(...) и scrollToDate(...): обернуть операции со шкалой времени (обрезку axisSeries, restoreVisibleRange, setVisibleLogicalRange) в viewSync.runMuted(...).
В resetView(): viewSync.clearCurrent() → resetPriceScale() → viewSync.runMuted(() => fitter.fitWithMargin(...)).
В dispose(): viewSync.dispose(chart) до chart.remove() (заодно убрать мёртвую ветку if (chart && stage2) после chart = null, чтобы сохранить запас строк).
🛡 Граничные случаи & Защита архитектуры
Якорь по времени + DataLayer-инвариант: бинарный поиск через timeToIndex исключает рассинхрон индексов при включённой панели RS (IMOEX) и futureAxis.
Правый отступ и проекция в будущее: fromOffset/toOffset сохраняют 25% правое поле и скролл в futureAxis без shortcut:-долга.
SWR (revalidating) и живой бар (updateLastBar): при фоновом обновлении свечей того же тикера (!seriesChanged) действует restoreVisibleRange(prevRange) внутри runMuted — ручной зум владельца не откатывается и не перезаписывается.
Переключение вкладок (hidden / clientWidth === 0): ResizeObserver на скрытом #panel-chart не затирает сохранённый зум.
Смена провайдера с более короткой историей / пустой ответ: явная проверка пересечения [saved.from, saved.to] с [firstDate, lastDate] → null → безопасный fitWithMargin().
Быстрый пан + мгновенный F5 или смена тикера (< 250 мс): flushPendingRange() на смене контекста и pagehide/visibilitychange сохраняет жест строго под исходный (ticker, tf).
Клик «Сбросить масштаб» сразу после пана (< 250 мс): cancelPendingRange() не даёт дебаунсу перебить сброс; clearTickerRange сбрасывает только окно, не трогая tf тикера.
Cross-tab гонка & безопасность: read-modify-write merge на flush, allowlist-парсер без prototype pollution, try/catch + fallback на QuotaExceededError, 0 тихих catch {}, 0 as any/@ts-ignore.
Слепое пятно TS 7 (.vue): проброс loadedTicker в ChartView.vue проверять живым браузерным смоком (не полагаться только на pnpm typecheck).
🧪 Проверочные кейсы
TDD (юнит-тесты — Коммит A)
Изоляция tf + идемпотентность defaultTf: IMOEX → W, SBER → M; переключение IMOEX → SBER → IMOEX даёт W → M → W; новый тикер GAZP получает defaultTf одинаково до и после повторного parseChartViewState.
Ленивая миграция chart-tf: при отсутствии invest.chart.view.v1 и наличии legacyTfRaw = "W" → defaultTf === "W"; при наличии v1 старый chart-tf игнорируется.
Сброс вида сохраняет tf: clearTickerRange(map, "IMOEX", "W") удаляет только ranges.W, оставляя byTicker.IMOEX.tf === "W" и не задевая ranges.D и SBER.
Санитизация и безопасность: битый JSON "{broken", version: 2, from > to, 2026-02-31, "__proto__", NaN/Infinity в offsets → безопасно отбрасываются без исключений и загрязнения прототипа.
LRU и no-op: запись 85 тикеров оставляет 80 самых свежих по updatedAt; повторный setTickerRange с тем же диапазоном возвращает тот же объект по ссылке (0 лишних записей).
DataLayer-смещение и futureAxis (chart-view-sync.test.ts): стаб timeToIndex с +5 лишними датами в DataLayer (кейс RS) + logicalRange.to = lastIdx + 40 → captureTimeRange → resolveLogicalRange восстанавливает точный { from, to } с точностью ≤ 0.01 бара.
Выход за историю и узкое окно: saved = 2015..2016 при истории 2024..2026 → resolveLogicalRange возвращает null (не 0..0); окно шириной < 2 бара → null.
Ручной браузерный смок (обе темы + 390px — Коммит B)
IMOEX на W (зум 2 года) + IMOEX на D (зум 2 мес с правым полем futureAxis) + SBER.TQBR на M → переключения туда-обратно и F5 сохраняют и TF, и точное окно, включая правый отступ.
Быстрый пан и мгновенный клик на другой тикер / F5 (< 250 мс) → жест не теряется и не «переезжает» на соседний тикер.
Вкл/выкл RSI, RS (IMOEX на xauusd), смена Свечи ↔ Линия, живой тик и SWR-ревалидация → окно не сбрасывается и не дрейфует.
Переход на «Портфель» → возврат на «График» (hidden → visible) → масштаб не сбит.
Клик сделки в «Тестере стратегий» (scrollToDate) не портит сохранённое окно, пока владелец не сдвинет график вручную.
Кнопка «Сбросить масштаб» на IMOEX (W) возвращает fitWithMargin(), оставляя IMOEX на W и не трогая SBER; переход из «Рейтинга» (openChartTicker) открывает тикер с его сохранённым TF/окном.
Две вкладки браузера: зум IMOEX во вкладке 1, затем зум SBER во вкладке 2 → после F5 сохранены оба.
✅ Definition of Done (AGENTS.md §9, полный)

Шаг 0 кодера выполнен на локальном HEAD (зафиксированы wc -l, seriesChanged/kindChanged, поведение tf и chart:select-ticker)

pnpm typecheck и pnpm typecheck:node — exit 0

pnpm test — все тесты зелёные (вкл. chart-view-state.test.ts и chart-view-sync.test.ts)

pnpm docs:check — exit 0

pnpm build — успешно (dist/ + dist/server/server.js)

Все новые и изменённые файлы строго < 300 строк (useChartRender.ts ≤ 290, useChartData.ts < 285), все функции < 80 строк

grep -rn "as any\|@ts-ignore\|v-html\|alert(" src/ server/ → 0 новых попаданий; 0 тихих .catch(() => {}) и onXxx-пропов

0 новых npm-зависимостей; 0 правок server/*, SQLite, useChartSettings.ts, useChartDrawings.ts, chart-workspace.css; секреты не затронуты

Браузерные смоки 1–7 пройдены в тёмной и светлой темах + 390px, 0 ошибок в консоли

2 поимённых коммита (Коммит A и Коммит B, без git add -A)

Отчёт исполнителя заканчивается списком пропущенного и оставшихся рисков
2 коротких уточнения перед передачей кодеру (по умолчанию принимаем рекомендации)
Непосещённый тикер: наследовать defaultTf (единообразно при переключении и после F5, как описано выше — рекомендуется) или всегда открывать новые тикеры строго на "D"?
Вертикальный масштаб (priceAutoScale): подтверждаем, что убираем его из Этапа 1 (всегда autoScale: true на смене тикера/TF), и выносим сохранение ручного ценового окна { min, max } в отдельный Этап 2 только при необходимости?
