# Промпт архлидеру: деградация смены инструмента на «Графике» — донор сигналов блокирует ввод (база `f5959b7`..`HEAD`)

- **Роль адресата:** Architect & TechLead (`docs/ai/architect.md`, `AGENTS.md`)
- **Контекст:** триада Этапы 1–3 Pro-индикаторов принята (`3e5e017` → `4cbc52f` → `b10c79f` → `f5959b7`, 776 тестов). Симптом и замеры — от кодера на локальном HEAD (`6ca5688` + memory-патч).
- **Запрос:** диагноз подтверждён замерами, нужен ТЗ на фикс (ред. с бюджетами и Шагом 0).

## 1. Симптом (репорт владельца)

Переключение на другой инструмент на вкладке «График» стало **очень длительным** (секунды фриза UI). Предложение владельца: «Сигналы по умолчанию выключить или загружать в фоне, не влияя на другие действия».

## 2. Диагноз кодера (подтверждён замерами, `performance.now()` на ряде 5000 баров)

**Корень 1 — O(n²) в `donchianPro` (`src/shared/chart-trend-indicators.ts`):**
внутри цикла по каждому бару 4 раза вызывается `extreme(candles.map((x) => x.high|low), from, to)` — `candles.map` аллоцирует новый массив на **каждой итерации × 4**. Замер: **1378.8 ms** на 5000 барах (vs 63 ms у `supertrendPro`).

**Корень 2 — synchronous-цепочка в рендер-пути:**
`:verdict="signalReport.verdict"` прибит к `ChartToolbar` → computed `signalReport` оценивается **при каждом переключении тикера/ТФ/об live-обновлении свечи**, даже когда панель «Сигналы» закрыта. Цепочка: `signalReport` → `supertrend.value` + `donchian.value` + `bb.value` + `mansfield.value` (все — computeds `useChartIndicators`) → полный пересчёт `supertrendPro` (63 ms) + `donchianPro` (**1379 ms**) + `bollingerSqueezePro` (39 ms) + `mansfieldRs` + `buildSignalReport`.

**Суммарный синхронный блок на смене тикера: ~822 ms** (замер полного набора на 5000 барах) — и это в дополнение к сетевому fetch основного ряда и RS-пары.

**Вторичный риск:** если `mergeLiveBar` меняет идентичность `candles.value`, тот же ~800 ms блок может срабатывать на каждом live-тике минутного контура (проверить в ТЗ).

## 3. Предлагаемые направления фикса (на утверждение)

1. **`donchianPro` → O(n):** вынести `highs`/`lows` из цикла (1 раз), скользящий максимум/минимум окном — монотонический deque или (проще) `extreme` по заранее посчитанным массивам без `.map` в цикле; целевой бюджет < 30 ms на 5000 баров.
2. **Развязка сигналов от рендер-пути:** `signalReport` считать **только** при открытой панели «Сигналов» (аналогично `useChartBacktest`: computed активен при `isOpen || showMarkers`). Для точки-verdict на кнопке — кешировать последний посчитанный вердикт (последний рассчитанный при закрытии панели / debounce 300–500 ms / `requestIdleCallback`), либо точку рисовать по последнему вердикту без гарантии свежести (пометить в тултипе).
3. **Порог: выключать «Сигналы» по умолчанию** — решение владельца, не кодера; но после пп. 1–2 это перестаёт быть обязательным.
4. **Проверить live-путь:** пересчитывается ли `signalReport`/`donchian` на каждом `mergeLiveBar` — если да, добавить guard по идентичности `candles` (только при смене последней даты бара).

## 4. Ограничения

- Все файлы `< 300` строк, функции `< 80`; `as any`/`@ts-ignore`/тихие `catch` = 0; 0 новых npm-зависимостей; `chart-workspace.css` не трогать; коммиты поимённые (WIP владельца в дереве: `server/tv-candles.ts`, `chart-tickers.ts`).
- Контракты `DonchianPoint`/`SupertrendPoint` и семантика анти-drop-off не менять (тесты `chart-trend-indicators.test.ts` — регресс-щит).
- Файлы-доноры для Шага 0: `src/shared/chart-trend-indicators.ts` (228), `src/shared/chart-signal-guide.ts` (235), `src/shared/chart-confluence.ts` (154), `src/app/components/useChartIndicators.ts` (135), `src/app/components/ChartView.vue` (241), `src/app/components/ChartToolbar.vue` (229), `src/app/components/useChartRender.ts` (252).
