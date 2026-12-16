# ТЗ: Сигнальные слои — интерпретирующие уточнения (Светофор секторов + График signal-guide)

> Артефакт архлидера (AI Studio, Gemini), получен 16.12.2026, закоммичен локально как есть.
> Синхронизация: контейнер архлидера на срезе 9501120 — кодер обязан перепроверить имена
> файлов/лейблов/порогов на локальном HEAD (выполнено: sector-pro-format.ts — в app/components;
> вердиктные ветки — chart-confluence.ts:169–185; остальное совпадает).

Дата: 2026-12-16 · Роль: Architect & TechLead (docs/ai/architect.md, AGENTS.md)
Новые зависимости: 0 · Бэкенд (server/*) / SQLite / базовые гейты / формулы вердиктов: 0 правок.

## Шаг 0 (обязательный для кодера до первой правки кода)

Bash: `git log --oneline -10`; `wc -l` по затронутым файлам; grep по MARGIN_TRENDS/verdictLabel/overallVerdict/weightedScorePct/Флет/Нейтрально.

Проверить на локальном HEAD и зафиксировать в отчёте:
- Точные пороги и названия вердиктов в chart-confluence.ts, chart-signal-guide.ts и sector-pro-format.ts (пороговые константы §2.3).
- Точные имена drawer-компонентов (SectorActionDrawer.vue, SectorSignalGuideDrawer.vue, ChartSignalPanel.vue).
- Работу `pnpm docs:check` до и после правок.
- Правило TS 7 / .vue (6ca5688): логику форматирования/матрицу/watchNext держать строго в .ts; стейджить файлы поимённо.

## Архитектурный разбор

Три независимых слоя без расшифровки:
1. Полугодовой слой (sector-rules.ts): RS 6м за 183 дн. к IMOEX + квартальная margin_trend/margin_streak + ручной regulatory_flag.
2. Дневной Pro-слой светофора (sector-signals.ts на sector-candles.ts): направленные оси trend 40 / momentum 20 / rs 15, availWeight = 75; сдвиг одной вторичной оси (15/75 = 20 п.п.) переключает вердикт.
3. Дневной Pro-слой «Графика» (chart-signal-guide.ts на chart-feed): другой ряд свечей (availWeight = 85 при наличии объёма) → на границе возможны «Флет» при −60 % и «Подтверждённое снижение» одновременно.

Решение: чистый слой интерпретаций (UI_TEXT-паттерн §6.6) поверх существующих данных, без изменения расчёта вердиктов, порогов и гейтов.

| Файл | Бюджет | Изменения |
|---|---|---|
| src/shared/sector-interpretation-text.ts | новый → < 170 | SECTOR_COPY: MARGIN_TREND_LABELS, тултипы, полная 3×3×4 матрица (36 ячеек + фолбэки), шаблоны watchNext |
| src/shared/sector-interpretation.ts | новый → < 160 | formatMarginLabel, formatRsTooltip, getThresholdZone, resolveTrendDirection, buildSectorSynthesis, watchNext-функции |
| src/app/components/sector-pro-format.ts | < 260 | Реэкспорт/подключение (без изменения расчёта verdict/balancePct) |
| src/shared/chart-indicator-guide-text.ts | < 240 | CHART_VERDICT_INTERPRETATIONS + CHART_WATCH_NEXT_TEXT |
| src/shared/chart-signal-guide.ts | < 285 | Аддитивные поля SignalReport: verdictCode, verdictInterpretation, watchNext |
| src/app/components/useSectorTrafficLight.ts | < 265 | Сборка view-model (marginLabel, marginTooltip, rsTooltip, thresholdZone, synthesis) |
| src/app/components/SectorTrafficLight.vue | < 245 | marginLabel + tooltip, rsTooltip, бейдж пороговой зоны, синтезирующая строка |
| src/app/components/SectorActionDrawer.vue | < 125 | «Что смотреть дальше» в формы margin/event |
| src/app/components/SectorSignalGuideDrawer.vue | < 230 | «Что смотреть дальше» в каждый блок |
| src/app/components/ChartSignalPanel.vue | < 275 | verdictInterpretation + watchNext в блоки |
| styles | +40 | Бейдж/синтез/watch-next на существующих токенах |
| src/shared/__tests__/sector-interpretation.test.ts | новый → < 260 | Все 36 ячеек матрицы, пороговые зоны, watchNext, regex-замок «0 рекомендаций» |
| src/shared/__tests__/chart-signal-copy.test.ts | новый → < 140 | 6 вердиктов: verdictInterpretation/watchNext + замок неизменности verdict/weightedScorePct |

## §2.1 Маржа

`MARGIN_TREND_LABELS: { down: "маржа ↓", up: "маржа ↑", flat: "маржа →" }`;
tooltip: «квартальная маржа компаний сектора, из еженедельного снапшота; не цена».
`formatMarginLabel(trend, streak)`: n = floor(streak) при n>0 → `маржа ↓ 2 кв.`; n≤0 → без числа; !trend → "—".

## §2.2 RS 6м

`formatRsTooltip(rs6m, coverageDays?)` — база RS_WINDOW_DAYS=183 / MIN_COVERAGE_DAYS=180:
`относительная сила к IMOEX за 183 дня: +4.02 % = сектор опередил индекс за полгода; не изменение цены` (варианты ±/0/null с coverage).

## §2.3 Пороговая зона

THRESHOLD_STEP_PP=20 (rs=15/75), THRESHOLD_NEUTRAL_EDGE_PCT=50, THRESHOLD_DIRECTED_EDGE_PCT=75.
`getThresholdZone(proSignal)`: neutral && ≤−50 → «Флет ↔ Снижение»; neutral && ≥+50 → «Флет ↔ Рост»; bearish && >−75 → «Снижение ↔ Флет»; bullish && <+75 → «Рост ↔ Флет»; иначе null. Tooltip: «±20 п.п. баланса меняют вердикт (…); расхождение с графиком ожидаемо — ряды данных разные (sector-candles vs chart-feed)».

## §2.4 Синтезирующая строка (матрица 3×3×4 = 36)

RsBucket pos/flat/neg (rs === null → фолбэк); TrendBucket up/flat/down через resolveTrendDirection: up = bullish ИЛИ (st=+1 и bal>0); down = bearish ИЛИ (st=−1 и bal<0) (кейс MOEXEU: neutral, −60, st=−1 → down); flat — иначе. MarginBucket up/flat/down/none. Полная типизированная матрица, все 36 ячеек (тексты — в spec артефакта, перенесены в код без изменений); фолбэки rs=null/proSignal=null; regulatoryFlag=1 → хвост « · действует ручной регуляторный флаг».

## §2.5 График — интерпретация под вердиктом

CHART_VERDICT_INTERPRETATIONS по 6 кодам (confirmed_downtrend, true_breakout, caution_conflict, healthy_pullback, confirmed_uptrend, mixed_neutral) — полные тексты в коде; SignalReport получает аддитивные verdictCode/verdictInterpretation/watchNext {verdict, insights, axes}.

## §2.6 Drawer'ы — «что смотреть дальше»

sectorMarginWatchNext (down/flat/up × streak), sectorEventWatchNext, sectorTrafficWatchNext (regulatory / rs=null / green / yellow / red), sectorProWatchNext (уровень Supertrend + ±20 п.п.); chart watchNext: verdict → закрытие против stopLevel; insights → squeeze/conflict ветки; axes → SMA200/EMA20/RSI/Mansfield-0%.

## Граничные случаи

null/NaN/0 streak/rs → 0 «маржа ↓ 0 кв.»; пороги импортируются из sector-rules.ts; regex-тест: 0 слов-рекомендаций (покупа/прода/фиксир/сокраща/докупа/рекоменд/совету/держите) во всех текстах; 0 v-html/innerHTML/alert/as any/@ts-ignore.

## DoD

typecheck(+node) exit 0 · test все зелёные · docs:check exit 0 · build succeeds · файлы <300/функции <80 · chart-workspace.css не тронут · UI_TEXT-константы · server/*, гейты, формулы вердиктов не затронуты · смок обеих тем · диф минимален · отчёт с wc -l и рисками.
