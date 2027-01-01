# ТЗ: Комплексный опережающий индикатор цикла КС (каскад 1→2→3, OLS-наклон и перелом)

- **Статус:** Ред. 3 — синхронизирована с кодом после фикс-раунда `40d1bb2` и вердикта повторного ревью «АППРУВ С ЗАМЕЧАНИЯМИ»; фича «Цикл КС (1→2→3)» закрыта микро-коммитом документации и гигиены.
- **Дата:** 2027-01-01

### История редакций

- **Ред. 1 (2027-01-01):** исходное ТЗ, отшлифованное по локальному HEAD `fc297af` (Коммиты A + B, оба self-green).
- **Ред. 2 (2027-01-01):** фикс-раунд `40d1bb2` (P1-1/P1-2, P2-1/P2-6/P2-9) — текст ТЗ оставался в редакции Ред. 1.
- **Ред. 3 (2027-01-01, актуальная):** §2.4 п.2/п.4 (`*_working` при недоступной Стадии 2 — P2-6; коды расхождений не эмитятся против `stale`/`warmup`), §2.5 п.3 (заморозка всего структурного статуса `rgbi` на живом тике, живые — только числовые поля и величина `stageScore`; выравнивание живой точки на дату последней свечи ТФ и конвенция дат W/M/Y-баров), фактические бюджеты watch-list `294/294` (принято владельцем), перечень golden-кейсов приведён к фактическим именам тестов (KC8/KC8a/KC10b/KC11a/KC11b).
- **Роль-автор:** Architect & TechLead (`docs/ai/architect.md`, `AGENTS.md`) + локальная шлифовка контрактов HEAD (`fc297af`)
- **База:** локальный `HEAD` (`fc297af`) с SSOT-реестром макро-гистограмм `src/shared/macro-hist-specs.ts` (`ksExpect` → `SYN:KS_EXPECT_1Y`, `keyRate` → `KEYRATE`, `zcycSlope` → `SYN:ZCYC_10Y2Y`) и единым загрузчиком `loadMacroDaily` в `src/app/components/chart-fetch.ts`.

---

## Инварианты (жёсткие ворота ревью)

- **0** новых npm-зависимостей;
- **0** новых таблиц SQLite, **0** миграций БД, **0** правок `server/*` (используются существующие дневные ряды `GET /api/chart?ticker=<T>&tf=D` для `SYN:ZCYC_10Y2Y`, `SYN:KS_EXPECT_1Y`, `RGBI`);
- **TD-49:** 0 записей синтетики `SYN:*` в `chart_candles_daily` / `chart_feed_meta`;
- **TD-50 & TD-56:** на живом тике — 0 вызовов `series.setData()`, без сброса масштаба/зума (`restoreVisibleRange`) и без интрадей-мигания подтверждённой фазы/перелома;
- **Строго 0 look-ahead bias:** каузальность всех окон и выравнивания `D/W/M/Y` подтверждена prefix-тестом;
- **Бюджеты размера (`AGENTS.md §6.1`):** все новые и изменённые файлы **< 300 строк** (жёсткий лимит), все функции **< 80 строк**; watch-list файлы `useChartRender.ts` и `ChartView.vue` — фактически **по 294 строки**, что **принято владельцем** (мягкие цели ≤ 290 / ≤ 288 из Ред. 1–2 сняты решением от 2027-01-01); **правило: при следующем касании любого из этих файлов сначала выносим хелпер в смежный модуль, потом правим логику**;
- **Запреты (`AGENTS.md §6.5, §7`):** 0 `as any` / `@ts-ignore` / `v-html` / `innerHTML` / `alert()` / тихих `.catch(() => {})` / `onXxx`-пропов в Vue SFC / позиционных кортежей в `.vue`;
- **Тон (`indicator-interpretation.test.ts`):** строго нейтральный фактологический тон (0 торговых рекомендаций и повелительных глаголов);
- **Самодостаточность коммитов:** `pnpm docs:sync` выполняется **и в Коммите A, и в Коммите B** (тест `docs-freshness` в `pnpm test` считает файлы `src/shared/*` и тесты — снимок Коммита A через `git archive` обязан проходить `pnpm test` и `pnpm docs:check`);
- **Поимённый `git add`** (запрещены `git add -A` / `git add .`).

---

## 0. Факты локального HEAD (`fc297af`), сверенные перед реализацией

> Кодер перед первой правкой перепроверяет `git status --short && git log -5 --oneline` и `wc -l` затрагиваемых файлов.

1. **Точные тикеры и знаки стадий на HEAD:**
   - Стадия 1 (`zcyc`): тикер **`SYN:ZCYC_10Y2Y`** (`RU10Y − RU02Y`, `src/shared/synthetic-specs.ts:107`). Рост спреда = выход из инверсии / укручение кривой = к смягчению ДКП → **`easingSign = +1`**.
   - Стадия 2 (`ksExpect`): тикер **`SYN:KS_EXPECT_1Y`** (константа `KS_EXPECT_TICKER` из `src/shared/ks-expect-indicator.ts:12`, формула `RU01Y − KEYRATE`, `src/shared/synthetic-specs.ts:126`; **внимание:** тикера `SYN:KS_EXPECT` без `_1Y` не существует!). Снижение спреда = рынок закладывает снижение КС = к смягчению ДКП → **`easingSign = -1`**.
   - Стадия 3 (`rgbi`): тикер **`RGBI`** (ценовой индекс ОФЗ-ПД). Рост цены ОФЗ = снижение доходностей / подтверждение деньгами → **`easingSign = +1`**.
   - Для расчёта `ksCycle` всегда берутся **сырые (неинвертированные)** дневные ряды `SYN:ZCYC_10Y2Y` и `SYN:KS_EXPECT_1Y` — UI-тумблер `zcycSlopeInvert` отдельной панели не влияет на входы `computeKsCycleSeries`.
2. **Общий RAM-кэш макро-рядов уже существует:**
   - В `src/app/components/chart-fetch.ts:94` реализован `loadMacroDaily(ticker, signal, force)` с модульным `macroCache`, `macroInFlight` дедупом и мягким фолбэком. Новый/расширенный композабл обязан переиспользовать `loadMacroDaily` (0 дублирующих HTTP-запросов между `zcycSlope`, `ksExpect` и `ksCycle`).
3. **Штатный конвейер нижних панелей LWC v5:**
   - Все нижние панели управляются через `LowerPaneKind` (`chart-theme.ts` 265 стр.), `LOWER_PANE_KINDS` / `createLowerSeries` / `isHistogramSlot` / `lowerPaneLevels` (`chart-pane-styles.ts` 222 стр.), `paneLabelText` (`chart-pane-labels.ts` 86 стр.) и `applyLowerPaneData` (`chart-render-panes.ts` 189 стр.).
   - Панель `"ks-cycle"` встраивается **внутрь этого конвейера** (не создавать параллельный `chart.addSeries` в обход `ensureLower` — это сломает индексы `chart.panes()`, оверлей заголовков `syncPaneLabels`, очистку скрытых серий и `restoreVisibleRange`).
4. **Watch-list бюджеты строк (фактический итог, принято владельцем 2027-01-01):**
   - `useChartRender.ts` = **294** строки, `ChartView.vue` = **294** строки — жёсткий лимит `AGENTS.md §6.1` (< 300) соблюдён; мягкие цели ≤ 290 / ≤ 288 Ред. 1–2 сняты решением владельца после вердикта «АППРУВ С ЗАМЕЧАНИЯМИ» на `40d1bb2` (рост дали расклейки P2-1).
   - **Правило на будущее:** при следующем касании `useChartRender.ts` / `ChartView.vue` сначала выносим хелпер (`syncSlotPriceLines` → `chart-pane-styles.ts`; `resolveMaStyles` / `buildActiveOverlays` → `chart-view-model.ts`), потом правим логику.
   - `useChartDrawings.ts` = **299** строк → Anti-Scope (`+0` строк).
5. **Свободный `TD-*` ID** (если понадобится `shortcut:`): последний в `docs/tech-debt.md` — `TD-77`, следующий свободный — `TD-78` (перепроверить `grep -o "TD-[0-9]\+" docs/tech-debt.md | sort -t- -k2 -n | tail -5`).
6. **Состояние `docs:check` на исходном `HEAD` (`fc297af`):** коммит `321891a` добавил `rmli-ks-expect.ts`, `RmliKsExpectCard.vue` и `rmli-ks-expect.test.ts` без `pnpm docs:sync`, поэтому до запуска `pnpm docs:sync` на голом `fc297af` падает `docs-freshness`. Выполнение `pnpm docs:sync` в Коммите A (и повторно в Коммите B) штатно выравнивает авто-блоки.

---

## 1. 🏗 Архитектурный разбор & Blast Radius

### 1.1. Ключевые архитектурные и математические решения

1. **Единая «ось смягчения ДКП» (easing-aligned):** все 3 ряда приводятся к единой полярности (`+` = к снижению КС / смягчению, `−` = к повышению КС / ужесточению) через `easingSign` (`zcyc: +1`, `ksExpect: -1`, `rgbi: +1`).
2. **Разделение «наклона» и «уровня к MA200»:**
   - Наклон считается строго каузальной линейной регрессией OLS за `N = 20` торговых дней по **базовому ряду** (`п.п. / 20 дн.` для `ZCYC`/`KS_EXPECT_1Y`, `100·ln(close) → % / 20 дн.` для `RGBI`). Расчёт наклона по базовому ряду, а не по `close − MA200`, полностью устраняет «мираж догоняющей MA200» на плоском плато после сильного падения.
   - Уровень к MA200 (`value − SMA200` в п.п. / `(value / SMA200 − 1) × 100` в %) задаёт фазовый контекст: ранний перелом **до пересечения MA200** (`isEarlyBeforeMa200`) против зрелого тренда за MA200 (`confirmed_trend`), а также честное удержание плато за MA200 (`holding`), только когда `lastNonZeroDir === levelDir` и наклон не развернулся против уровня.
3. **Защита от шума во флэте и пилы:**
   - Адаптивный порог значимости наклона `θ_enter(t) = max(slopeEnterFloor, 1.0 × σ_mad(t) × √20)` на робастном MAD дневных приращений за 60 торговых дней (ступенька заседания ЦБ в `SYN:KS_EXPECT_1Y` не раздувает MAD).
   - Гистерезис Шмитта (`θ_exit = 0.5 × θ_enter`) + подтверждение `CONFIRM_BARS = 3` бара подряд.
   - Сброс `peakAbsSlopeSinceDir` строго при подтверждении нового направления `confirmedDir !== 0` и сохранение `lastNonZeroDir` через паузы `confirmedDir === 0` (корректная ловля реальных разворотов `-1 → 0 → +1`).
4. **Строгий каскад `1 → 2 → 3` со знакосогласованным и монотонным скором:**
   - Все комбинации голосов `(v1, v2, v3)` детерминированно мапятся в 9 фаз (`easing_early`, `easing_working`, `easing_confirmed`, `tightening_early`, `tightening_working`, `tightening_confirmed`, `divergence`, `neutral`, `insufficient_data`).
   - Если Стадия 1 (`ZCYC`) лишь пассивно в `holding` (`confirmedDir === 0`), а Стадия 2/3 активно движется в противоположную сторону, это классифицируется как `divergence`, а не ложный `early`.
   - Итоговый `score ∈ [-1..+1]` **всегда согласован по знаку с фазой** (`easing_*` → `score > 0`, `tightening_*` → `score < 0`, `neutral` → `0`) и монотонно растёт по ступеням каскада `1/3 (~15..30%) → 2/3 (~45..70%) → 3/3 (~70..100%)`, а вне порядка получает штраф `×0.55` (и кап `≤ 35%` при одиночной стадии).
5. **Единое окно актуальности РФ (`maxAlignLagDays = 14`):** синхронно с `KS_EXPECT_ASOF_MAX_DAYS = 14`, чтобы новогодние каникулы РФ (10–12 кал. дней без публикации КБД/торгов) не вызывали ложный `stale`.

### 1.2. Карта изменений и бюджеты строк (`< 300` стр. на файл / `< 80` стр. на ф-ю)

#### Коммит A — Чистое расчётное ядро, тексты, интерпретация, golden-тесты и sync авто-доков
Сообщение коммита:
`feat(macro): add leading KS cycle composite indicator (1->2->3 cascade, OLS slope, turn detection)`

| Файл | Бюджет | Назначение |
|---|---|---|
| `src/shared/ks-cycle-types.ts` (новый) | ≤ 125 | Типы, контракты, `KS_CYCLE_DEFAULTS`, `KS_CYCLE_STAGE_SPECS` (импорт `KS_EXPECT_TICKER`) |
| `src/shared/ks-cycle-math.ts` (новый) | ≤ 185 | Санитизация рядов, SMA200, OLS-наклон `N=20`, MAD60, стейт-машина `confirmedDir` (`M=3`), `isTurn`, `decelerating`, `holding` |
| `src/shared/ks-cycle-indicator.ts` (новый) | ≤ 225 | `computeKsCycleSeries`, классификация фаз/расхождений, монотонный скор, `alignKsCycleToCandles`, `lookupKsCycleAtDate`, `evaluateKsCycleLiveBar` |
| `src/shared/ks-cycle-text.ts` (новый) | ≤ 150 | Словарь `KS_CYCLE_UI_TEXT` (`as const`, §6.6): фазы, стадии, расхождения, `watchNext`, карточка справки `?` |
| `src/shared/indicator-interpretation.ts` (изм.) | ≤ 270 (сейчас 223) | `KS_CYCLE_INTERPRETATION: ValueInterpretation[]` (5 зон `-100..+100`) + `interpretKsCycle(point)` |
| `src/shared/chart-indicator-guide-text.ts` (изм.) | ≤ 190 (сейчас 172) | Карточка `id: "ksCycle"` (`axis: "macro"`) в `INDICATOR_GUIDE` из `KS_CYCLE_UI_TEXT.guide` |
| `src/shared/__tests__/ks-cycle-indicator.test.ts` (новый) | ≤ 285 | Детерминированные golden-тесты `KC1–KC10` (каскад, шум, мираж MA200, 0 look-ahead, W-выравнивание, live-бар, regex-замок) |
| `AGENTS.md`, `README.md`, `docs/project-state.md` (авто) | авто | `pnpm docs:sync` (чтобы снимок Коммита A проходил `docs-freshness` в `pnpm test` и `pnpm docs:check`) |

#### Коммит B — Отображение в «Графике» (панель LWC v5, бейдж легенды, поповер) + sync авто-доков
Сообщение коммита:
`feat(chart): wire KS cycle composite pane, legend badge and popover toggle`

| Файл | Бюджет | Назначение |
|---|---|---|
| `src/app/components/useChartKsCycle.ts` (новый) | ≤ 150 | Ленивая загрузка 3 рядов через `loadMacroDaily` (`0` HTTP при `ksCycle === false`), выравнивание `alignKsCycleToCandles`, live-тик `RGBI`, `refreshKsCycle` |
| `src/app/components/ChartKsCycleBadge.vue` (новый) | ≤ 130 | Компактный бейдж под кроссхейр: чип фазы + `N/3` + сила `%`, 3 мини-стадии `1→2→3` (перелом / до MA200 / затух.), янтарный чип расхождения с `:title` |
| `src/app/components/chart-ks-cycle-pane.ts` (новый) | ≤ 110 | Чистый LWC-модуль панели `ks-cycle`: `createKsCycleSeries`, `ksCycleBarColor` (α 0.40/0.68/0.95), `ksCycleAutoscale` (`[-40..+40]`), `toKsCycleHistData`, `updateKsCycleLastBar` |
| `src/app/components/useChartIndicators.ts` (изм.) | ≤ 282 (сейчас 268) | Поле `ksCycle: false` в `ChartIndicatorFlags` / `DEFAULT_FLAGS`, подключение `useChartKsCycle` |
| `src/app/components/ChartIndicatorsPopover.vue` (изм.) | ≤ 235 (сейчас 221) | Строка `ksCycle` в секции «Макро (ДКП)», `KS_CYCLE_INTERPRETATION` в `?`, учёт `flags.ksCycle` в `lowerPanes` |
| `src/app/components/ChartFloatingLegend.vue` (изм.) | ≤ 202 (сейчас 189) | Опциональный проп `ksCyclePoint?: KsCyclePoint \| null` и рендер `<ChartKsCycleBadge>` отдельной wrap-строкой легенды |
| `src/app/components/chart-theme.ts` (изм.) | ≤ 272 (сейчас 265) | `"ks-cycle"` в `LowerPaneKind` и `lowerColor` (`--color-primary`) |
| `src/app/components/chart-pane-labels.ts` (изм.) | ≤ 95 (сейчас 86) | Подпись панели `"ks-cycle"` из `KS_CYCLE_UI_TEXT.popoverLabel` |
| `src/app/components/chart-pane-styles.ts` (изм.) | ≤ 260 (сейчас 222) | `"ks-cycle"` в `LOWER_PANE_KINDS`, `isHistogramSlot`, `createLowerSeries`, `lowerPaneLevels` (`[0]`) + вынесенный из `useChartRender.ts` `syncSlotPriceLines` |
| `src/app/components/chart-render-panes.ts` (изм.) | ≤ 215 (сейчас 189) | Поле `ksCycle: Array<KsCyclePoint \| null> \| null` в `LowerDataInput`, `lastKsCycle` в `LowerPaneState`, ветка `kind === "ks-cycle"` |
| `src/app/components/useChartRender.ts` (изм.) | **294** (сейчас 294; принято владельцем) | Разгрузка `syncSlotPriceLines` в `chart-pane-styles.ts` + проброс `ksCycle` и `updateKsCycleLastBar` в `updateLastBar` |
| `src/app/components/chart-view-model.ts` (изм.) | ≤ 255 (сейчас 219) | Вынос `resolveMaStyles` / `buildActiveOverlays` из `ChartView.vue` + тост недоступности `ksCycleUnavailable` |
| `src/app/components/ChartView.vue` (изм.) | **294** (сейчас 294; принято владельцем) | Разгрузка MA-оверлеев в `chart-view-model.ts` + проброс `ksCycle` в `chartInput`, легенду, `onRefresh` и live-тик `RGBI` |
| `src/styles/chart-indicators.css` (изм.) | ≤ 195 (сейчас 133) | Классы `.tv-ksc-*` на CSS-токенах (dark + light + wrap на `390px` без горизонтального скролла) |
| `AGENTS.md`, `README.md`, `docs/project-state.md` (авто) | авто | `pnpm docs:sync` + `pnpm docs:check` |

### 1.3. Anti-Scope (СТРОГО НЕ ТРОГАТЬ, `+0` строк)

- `server/*`, схема SQLite (`0` таблиц / миграций / роутов).
- `src/shared/macro-hist-specs.ts` и `src/shared/ks-expect-indicator.ts` (существующие 3 макро-гистограммы не ломаются и не меняют поведение).
- `src/app/components/useChartDrawings.ts` (299/300), `src/styles/chart-workspace.css`, `src/ui/theme.ts`.
- 5-осевой движок (`chart-signal-guide.ts`, `chart-confluence.ts`, `chart-backtest*.ts`), `macro-regime-series.test.ts` (299/300) и портфельные гейты (`portfolio-gates*.ts`).

---

## 2. 📋 Детальное ТЗ

### 2.1. Контракты и типы (`src/shared/ks-cycle-types.ts`)

```ts
import { KS_EXPECT_TICKER } from "./ks-expect-indicator";

export type KsCycleStageKey = "zcyc" | "ksExpect" | "rgbi";
export type KsCycleDir = -1 | 0 | 1; // +1 = к смягчению (снижение КС), -1 = к ужесточению, 0 = флэт
export type KsCycleDirectionLabel = "easing" | "tightening" | "neutral";

export type KsCycleStagePhase =
  | "early_turn"       // подтверждённый перелом наклона, пока значение ещё по старую сторону MA200 (или в нейтральной полосе)
  | "confirmed_trend"  // подтверждённый наклон и выход на ту же сторону MA200
  | "holding"          // наклон ушёл во флэт, но уровень удерживает сторону последнего подтверждённого тренда за MA200
  | "neutral"          // флэт без удержания тренда
  | "stale"            // ряд устарел > maxAlignLagDays или отсутствует на дате
  | "warmup";          // < minBarsSlope баров

export type KsCyclePhase =
  | "easing_confirmed"      // 3/3 по порядку к снижению КС
  | "easing_working"        // 2/3 по порядку (ZCYC + KS_EXPECT_1Y, ждём RGBI; либо 2/2 при недоступной ZCYC)
  | "easing_early"          // 1/3 по порядку (активный ранний разворот ZCYC)
  | "tightening_confirmed"  // 3/3 по порядку к повышению КС
  | "tightening_working"    // 2/3 по порядку (ZCYC + KS_EXPECT_1Y, ждём RGBI; либо 2/2 при недоступной ZCYC)
  | "tightening_early"      // 1/3 по порядку (активный ранний разворот ZCYC)
  | "divergence"            // нарушение порядка 1→2→3 или активный конфликт стадий
  | "neutral"               // 0/3 флэт
  | "insufficient_data";    // < 2 доступных стадий

export type KsCycleDivergenceCode =
  | "ks_without_zcyc"   // Стадия 2 двигает сигнал без подтверждения доступной Стадии 1
  | "ks_without_rgbi"   // Стадия 2 двигает сигнал, но доступная Стадия 3 ещё не подтверждает
  | "rgbi_without_ks"   // Стадия 3 двигает сигнал без Стадии 2
  | "stage_conflict"    // Среди доступных стадий одновременно есть голоса +1 и -1
  | "impulse_fading";   // При confirmCount >= 2 ведущая стадия (1 или 2) замедляется (decelerating)

export interface KsCycleDailyBar { date: string; close: number; }

export interface KsCycleInputs {
  zcyc: readonly KsCycleDailyBar[];      // SYN:ZCYC_10Y2Y (не инвертированный!)
  ksExpect: readonly KsCycleDailyBar[];  // SYN:KS_EXPECT_1Y (RU01Y − KEYRATE)
  rgbi: readonly KsCycleDailyBar[];      // RGBI
}

export interface KsCycleConfig {
  maPeriod: number;            // 200
  slopeWindow: number;         // 20 торговых дней
  noiseWindow: number;         // 60 торговых дней
  accelLag: number;            // 10 торговых дней
  extremumWindow: number;      // 60 торговых дней
  confirmBars: number;         // 3 бара подряд
  turnFreshBars: number;       // 40 торговых дней
  maxAlignLagDays: number;     // 14 календарных дней (единый стандарт с KS_EXPECT_ASOF_MAX_DAYS)
  minBarsSlope: number;        // 25 баров
  noiseMult: number;           // 1.0
  hysteresisExitRatio: number; // 0.5
  outOfOrderPenalty: number;   // 0.55
  singleOutOfOrderCap: number; // 0.35
  oppositionDamping: number;   // 0.25
  causalOffsetDays: 0 | 1;     // 0 = График (EOD obsDate <= d), 1 = строго obsDate < d (бэктест)
}
```

**Параметры стадий (`KS_CYCLE_STAGE_SPECS`):**

| Стадия (`key`) | `ticker` | `order` | `easingSign` | Шкала `levelDev` / `slope20` | `weight` | `levelDeadband` | `slopeEnterFloor` |
|---|---|---|---|---|---|---|---|
| `zcyc` | `"SYN:ZCYC_10Y2Y"` | `1` | `+1` | `close − MA200` (п.п.) / OLS raw (п.п./20 дн.) | `0.30` | `0.15` п.п. | `0.20` п.п. |
| `ksExpect` | `KS_EXPECT_TICKER` (`"SYN:KS_EXPECT_1Y"`) | `2` | `-1` | `close − MA200` (п.п.) / OLS raw (п.п./20 дн.) | `0.40` | `0.15` п.п. | `0.25` п.п. |
| `rgbi` | `"RGBI"` | `3` | `+1` | `(close / MA200 − 1)·100` (%) / OLS `100·ln(close)` (%/20 дн.) | `0.30` | `0.50` % | `0.80` % |

- `KsCycleStageState`:
  `{ key, order, obsDate: string | null, lagDays: number | null, rawValue: number | null, ma200: number | null, levelDev: number | null, levelEasing: number | null, levelDir: KsCycleDir, slope20: number | null, thresholdEnter: number | null, confirmedDir: KsCycleDir, vote: KsCycleDir, stageScore: number, phase: KsCycleStagePhase, isTurn: boolean, isEarlyBeforeMa200: boolean, decelerating: boolean }`.
- `KsCyclePoint`:
  `{ date: string, phase: KsCyclePhase, direction: KsCycleDirectionLabel, score: number, strength: number, confirmCount: 0 | 1 | 2 | 3, availableStages: 0 | 1 | 2 | 3, inOrder: boolean, warmupMa200: boolean, isLiveBar: boolean, stages: Record<KsCycleStageKey, KsCycleStageState>, divergences: KsCycleDivergenceCode[] }`.
- `KsCycleSeriesResult`:
  `{ points: KsCyclePoint[], latest: KsCyclePoint | null, missingTickers: string[] }`.

### 2.2. Санитизация, выравнивание дат и короткая история (`src/shared/ks-cycle-math.ts`)

1. **Санитизация каждой серии:**
   - Оставить только бары с валидной ISO-датой `/^\d{4}-\d{2}-\d{2}$/` и `Number.isFinite(close)` (для `rgbi` дополнительно `close > 0`).
   - Отсортировать копию по `a.date.localeCompare(b.date)` и дедуплицировать одинаковые даты, оставляя **последнюю** запись.
   - Если санитизированный вход пуст — его `spec.ticker` попадает в `missingTickers`.
2. **Расчёт стадии на собственной сетке торговых дат:**
   - Чтобы 1–2-дневные расхождения календарей ЦБ/MOEX не вносили фиктивные нулевые приращения `Δu = 0` и не занижали `MAD`, вся математика стадии (§2.3) считается на её собственном санитизированном массиве баров.
3. **Проекция на мастер-ось дат:**
   - Мастер-ось дат = даты санитизированного `rgbi` (если пуст → `ksExpect`, иначе → `zcyc`).
   - Готовые `KsCycleStageState` проецируются на каждую дату `d` мастер-оси двухуказательным каузальным `as-of`: `obsDate <= d` при `causalOffsetDays === 0` и строго `obsDate < d` при `causalOffsetDays === 1`.
   - Календарный лаг `lagDays = (Date.parse(d + "T00:00:00Z") - Date.parse(obsDate + "T00:00:00Z")) / 86_400_000`.
   - Если для даты `d` наблюдения ещё нет или `lagDays > cfg.maxAlignLagDays` (`14` кал. дней) → стадия получает `phase: "stale"`, `vote: 0`, `stageScore: 0`, `confirmedDir: 0`, `isTurn: false`, `isEarlyBeforeMa200: false`, `decelerating: false`.
4. **Короткая история и доступность стадий:**
   - Индекс бара на собственной сетке `i < cfg.minBarsSlope - 1` (`< 24`, т.е. меньше 25 баров) → `phase: "warmup"`, `vote: 0`, `stageScore: 0`.
   - `25..199` баров (`i < cfg.maPeriod - 1`) → `ma200 = null`, `levelDev = null`, `levelEasing = null`, `levelDir = 0`, но `slope20`, `confirmedDir`, `isTurn`, `decelerating` работают полноценно; на точке каскада ставится `warmupMa200: true` (если хотя бы у одной доступной стадии `ma200 === null`).
   - Стадия считается **доступной** на дате `d`, если `stage.phase !== "stale" && stage.phase !== "warmup"`. Число таких стадий = `availableStages`.

### 2.3. Математика наклона, защиты от шума, перелома, затухания и удержания

Для стадии `k` на её собственном санитизированном ряде `bars[0..m-1]`:

```text
1. Рабочий ряд в оси смягчения:
   u[i] = key === "rgbi" ? easingSign * 100 * Math.log(close[i]) : easingSign * close[i]

2. Уровень к MA200 (O(n) скользящая сумма по сырому close):
   ma200[i]       = i >= maPeriod - 1 ? mean(close[i - maPeriod + 1 .. i]) : null
   levelDev[i]    = ma200 === null ? null : (key === "rgbi" ? (close[i] / ma200 - 1) * 100 : close[i] - ma200)
   levelEasing[i] = levelDev === null ? null : easingSign * levelDev
   levelDir[i]    = levelEasing === null ? 0
                  : levelEasing > +levelDeadband ? +1
                  : levelEasing < -levelDeadband ? -1 : 0

3. Каузальный OLS-наклон за N = 20 баров (при i >= slopeWindow - 1; для N=20: meanX = 9.5, S_xx = 665):
   dailySlope = sum_{j=0..N-1} ((j - meanX) * u[i - N + 1 + j]) / S_xx
   slope20[i] = dailySlope * (N - 1)   // изменение тренда за окно N баров; нормализовать |s| < 1e-12 -> 0

4. Адаптивный порог значимости (робастный MAD дневных приращений за W = 60 баров <= i):
   du[i] = u[i] - u[i - 1]   (для i >= 1)
   winDu = du[max(1, i - noiseWindow + 1) .. i]
   sigmaDay = winDu.length >= slopeWindow ? 1.4826 * median(|winDu - median(winDu)|) : 0
   thetaEnter[i] = Math.max(slopeEnterFloor, noiseMult * sigmaDay * Math.sqrt(slopeWindow))
   thetaExit[i]  = hysteresisExitRatio * thetaEnter[i]   // 0.5 * thetaEnter

5. Стейт-машина подтверждения наклона (гистерезис Шмитта + confirmBars = 3):
   На старте: confirmedDir = 0, lastNonZeroDir = 0, pendingCandidate = 0, pendingCount = 0,
              peakAbsSlopeSinceDir = 0, turnBarIdx = -1, turnDir = 0.
   При i < minBarsSlope - 1: стадия в "warmup", стейт не переключается.
   При i >= minBarsSlope - 1 (пусть s = slope20[i]!, thIn = thetaEnter[i]!, thOut = thetaExit[i]!):
     candidate(confirmedDir, s, thIn, thOut):
       confirmedDir === +1 -> s <= -thIn ? -1 : (s >= +thOut ? +1 : 0)
       confirmedDir === -1 -> s >= +thIn ? +1 : (s <= -thOut ? -1 : 0)
       confirmedDir ===  0 -> s >= +thIn ? +1 : (s <= -thIn  ? -1 : 0)

     Если cand === confirmedDir:
       pendingCandidate = cand; pendingCount = 0
     Иначе:
       pendingCount = (cand === pendingCandidate) ? pendingCount + 1 : 1
       pendingCandidate = cand
       Если pendingCount >= confirmBars:
         prevConfirmed = confirmedDir
         confirmedDir = cand
         pendingCount = 0
         Если confirmedDir !== 0:
           // Проверка ПЕРЕЛОМА в момент входа в новое ненулевое направление:
           minU60 = min(u[max(0, i - extremumWindow + 1) .. i])
           maxU60 = max(u[max(0, i - extremumWindow + 1) .. i])
           flippedSign = (lastNonZeroDir === -confirmedDir)
           reboundOk   = confirmedDir === +1 ? (u[i] - minU60 >= thIn) : (maxU60 - u[i] >= thIn)
           oppositeMa  = (ma200[i] !== null && levelDir[i] === -confirmedDir)
           Если flippedSign || (oppositeMa && reboundOk) || (lastNonZeroDir === 0 && reboundOk):
             turnBarIdx = i
             turnDir = confirmedDir
           lastNonZeroDir = confirmedDir      // НЕ сбрасывается при уходе в 0!
           peakAbsSlopeSinceDir = Math.abs(s) // сброс пика строго на старте нового импульса!
         Иначе (confirmedDir === 0):
           peakAbsSlopeSinceDir = 0

     Если confirmedDir !== 0:
       peakAbsSlopeSinceDir = Math.max(peakAbsSlopeSinceDir, Math.abs(s))

6. Активность ПЕРЕЛОМА (isTurn, isEarlyBeforeMa200) и ЗАТУХАНИЯ (decelerating):
   oppositeMaNow = (ma200[i] !== null && levelDir[i] === -confirmedDir)
   barsSinceTurn = turnBarIdx >= 0 ? (i - turnBarIdx) : Infinity
   isTurn = confirmedDir !== 0
            && turnDir === confirmedDir
            && (barsSinceTurn <= turnFreshBars || (oppositeMaNow && barsSinceTurn <= Math.floor(maPeriod / 2)))
   isEarlyBeforeMa200 = isTurn && oppositeMaNow

   accel = (i >= accelLag && slope20[i - accelLag] !== null) ? s - slope20[i - accelLag]! : null
   dirSlope = confirmedDir * s
   dirAccel = accel === null ? null : confirmedDir * accel
   decelerating = confirmedDir !== 0
                  && dirAccel !== null
                  && dirAccel < -0.35 * thIn
                  && dirSlope > 0
                  && dirSlope < 0.70 * peakAbsSlopeSinceDir

7. Голос стадии (vote) и stageScore ∈ [-1..+1]:
   - Если confirmedDir !== 0:
       vote = confirmedDir
       phase = (levelDir[i] === confirmedDir) ? "confirmed_trend" : "early_turn"
       rawMag = clamp(Math.abs(s) / (2 * thIn), 0.50, 1.00) + (levelDir[i] === confirmedDir ? 0.15 : 0)
       dampedMag = rawMag * (decelerating ? 0.80 : 1.00)
       stageScore = confirmedDir * clamp(dampedMag, 0, 1)
   - Иначе если levelDir[i] !== 0 && lastNonZeroDir === levelDir[i] && (s * levelDir[i] >= -thOut):
       // Удержание завоёванного тренда на плато за MA200 (без ложного отката после контртренда!)
       vote = levelDir[i]
       phase = "holding"
       stageScore = levelDir[i] * 0.35
   - Иначе:
       vote = 0
       phase = "neutral"
       stageScore = 0
```

### 2.4. Агрегация каскада `1 → 2 → 3`, коды расхождений и знакосогласованный скор (`src/shared/ks-cycle-indicator.ts`)

Пусть `s1 = stages.zcyc`, `s2 = stages.ksExpect`, `s3 = stages.rgbi`, их голоса `v1, v2, v3 ∈ {-1, 0, +1}`, а флаги доступности `a1, a2, a3` (`phase !== "stale" && phase !== "warmup"`).

1. **Гвард нехватки данных:**
   - Если `availableStages < 2` → `phase = "insufficient_data"`, `direction = "neutral"`, `score = 0`, `strength = 0`, `confirmCount = 0`, `inOrder = false`, `divergences = []`.
2. **Классификация фазы и рабочего направления `dirNum ∈ {-1, 0, +1}` (0 мёртвых зон):**
   - Если `a1 === false` (доступны только `s2` и `s3`, `availableStages === 2`):
     - `v2 === 0 && v3 === 0` → `phase = "neutral"`, `dirNum = 0`, `inOrder = true`
     - `v2 !== 0 && v2 === v3` → `phase = v2 === +1 ? "easing_working" : "tightening_working"`, `dirNum = v2`, `inOrder = true`
     - иначе → `phase = "divergence"`, `dirNum = v2 !== 0 ? v2 : v3`, `inOrder = false`.
   - Если `a1 === true`:
     - **`v1 === 0`:**
       - `v2 === 0 && v3 === 0` → `phase = "neutral"`, `dirNum = 0`, `inOrder = true`
       - иначе → `phase = "divergence"`, `dirNum = v2 !== 0 ? v2 : v3`, `inOrder = false`.
     - **`v1 === +1` (или симметрично `v1 === -1` с заменой знака и префикса `easing_*` ↔ `tightening_*`):**
       - `v2 === v1 && v3 === v1` → `*_confirmed` (`3/3`, `dirNum = v1`, `inOrder = true`)
       - `v2 === v1 && v3 !== v1` → `*_working` (`2/3`, `dirNum = v1`, `inOrder = true`)
       - `v2 !== v1 && v3 === v1` → если Стадия 2 доступна (`a2 === true`) → `"divergence"` (`2/3`, `dirNum = v1`, `inOrder = false` — пропуск Стадии 2); если Стадия 2 в `stale`/`warmup` (`a2 === false`, голос `0`) → `*_working` (`2/3`, `dirNum = v1`, `inOrder = true`) — решение P2-6 (как в коде `classify`); дисконт за 2 доступные стадии `× (availableStages / 3)` уже учтён в скоре (п.5)
       - `v2 !== v1 && v3 !== v1`:
         - если `s1.confirmedDir === v1` (активный наклон Стадии 1) **или** `(v2 === 0 && v3 === 0)` → `*_early` (`1/3`, `dirNum = v1`, `inOrder = true`)
         - иначе (`s1.phase === "holding"` пассивен, а `v2 === -v1` или `v3 === -v1` активно движется против) → `"divergence"`, `dirNum = -v1`, `inOrder = false`.
3. **Счётчик подтверждения и метка направления:**
   - `confirmCount = dirNum === 0 ? 0 : ([v1, v2, v3].filter((v) => v === dirNum).length as 0 | 1 | 2 | 3)`
   - `direction = dirNum === +1 ? "easing" : dirNum === -1 ? "tightening" : "neutral"`.
4. **Адресные коды расхождений `divergences` (только по доступным стадиям):**
   - Коды `ks_without_zcyc`, `ks_without_rgbi`, `rgbi_without_ks` **не эмитятся против `stale`/`warmup` стадии**: гвард каждого кода требует доступности обеих вовлечённых стадий (`a1 && a2`, `a2 && a3`), а недоступная стадия имеет `vote = 0` (как в коде `divergenceCodes`).
   - При `dirNum !== 0`:
     - `ks_without_zcyc`: `a1 && a2 && v2 === dirNum && v1 !== dirNum`
     - `ks_without_rgbi`: `a2 && a3 && v2 === dirNum && v3 !== dirNum`
     - `rgbi_without_ks`: `a2 && a3 && v3 === dirNum && v2 !== dirNum`
     - `stage_conflict`: среди доступных голосов одновременно присутствуют `+1` и `-1`
     - `impulse_fading`: `confirmCount >= 2 && ((v1 === dirNum && s1.decelerating) || (v2 === dirNum && s2.decelerating))`
5. **Знакосогласованный и монотонный скор `score ∈ [-1..+1]`:**
   - При `dirNum === 0` (`neutral` / `insufficient_data`): `score = 0`, `strength = 0`.
   - При `dirNum !== 0`:
     - `alignedSum = sum_{k: a_k && v_k === dirNum} w_k * Math.abs(s_k.stageScore)`
     - `oppWeight  = sum_{k: a_k && v_k === -dirNum} w_k`
     - Если `availableStages === 2`, нормировать `alignedSum = (alignedSum / activeWeightSum) * (2 / 3)` (честный потолок `67%` без 3-й стадии).
     - Демпфирование инерцией встречных стадий: `mag = alignedSum * (1 - cfg.oppositionDamping * oppWeight)` (`oppositionDamping = 0.25`).
     - Штраф за нарушение порядка `!inOrder`: `mag = mag * cfg.outOfOrderPenalty` (`0.55`); если `!inOrder && confirmCount === 1`, дополнительно `mag = Math.min(mag, cfg.singleOutOfOrderCap)` (`0.35`).
     - `score = dirNum * clamp(mag, 0, 1)` (нормализовать `-0 → 0`), `strength = Math.round(Math.abs(score) * 100)`.

### 2.5. Выравнивание на бары графика (`D/W/M/Y`), 0 look-ahead и живой бар (`TD-50`)

1. **`alignKsCycleToCandles(assetCandles, cyclePoints, tf, maxLagDays = 14)`:**
   - Возвращает массив `(KsCyclePoint | null)[]` длины `assetCandles.length` (1:1 по индексу `activeIndex` кроссхейра и барам графика любого инструмента).
   - На `tf === "D"`: двухуказательный каузальный `as-of` (`point.date <= candle.date`) с проверкой календарного лага `<= maxLagDays` (`14` дн.); при отсутствии/устаревании — `null`.
   - На `tf === "W" | "M" | "Y"`: группировка `cyclePoints` по `bucketKey(point.date, tf)` из `./candles-aggregate` (перезапись оставляет **последний реальный торговый день** внутри каждого бакета недели/месяца/года — 0 weekend-артефактов и 0 заглядывания в следующий бар `>= nextBarDate`); дата выровненного бара = дата свечи графика, а сами W/M/Y-свечи датируются по конвенции `candles-aggregate.ts`: **W — понедельник недели (первый торговый день недели), M — 1-е число месяца, Y — 1 января** (`mergeGroup`/`bucketKey`, `date: first.date`).
2. **`lookupKsCycleAtDate(points, barDate, tf)`:**
   - Точечный каузальный поиск: для `D` — последний `point.date <= barDate` (лаг `<= 14` дн.); для `W` — скан `[Monday+4 .. Monday-3]` без exact-шортката (стандарт `5aeb1cb`/`4f8b5e9`, отсекающий сб/вс); для `M`/`Y` — последний `point` с тем же `bucketKey(barDate, tf)`.
3. **Живой бар `RGBI` (`evaluateKsCycleLiveBar(baseInputs, baseResult, liveRgbiBar, cfg)`) и выравнивание живой точки (`ksCycleLivePointForBar`):**
   - **Не мутирует** `baseInputs` и `baseResult.points`.
   - При невалидном `liveRgbiBar.close <= 0` (не конечном) или `liveRgbiBar.date < obsDate` последнего бара `rgbi` возвращает `baseResult`.
   - Сливает `liveRgbiBar` в копию `rgbi` (замена последнего бара при совпадении `date` либо append при `date >`), пересчитывает стадию `rgbi`, но **замораживает весь структурный статус стадии `rgbi` на значениях `baseResult.latest.stages.rgbi`: `confirmedDir`, `vote`, `phase`, `isTurn`, `isEarlyBeforeMa200`, `decelerating`** (предотвращает интрадей-мигание фазы каскада до закрытия дня). Живыми остаются **только числовые поля** (`slope20`, `thresholdEnter`, `levelDev`, `levelEasing`, `lagDays` …) и **величина `stageScore`** при неизменном знаке — правила как в коде `evaluateKsCycleLiveBar` / `liveStageScore`:
     - при замороженном `confirmedDir === 0` → `stageScore` не меняется;
     - при замороженном `confirmedDir !== 0` → `stageScore = confirmedDir × clamp(ratio + levelBonus, 0..1)`, где `ratio = clamp(|slope20| / (2 × θEnter), 0.50, 1.00)`, `levelBonus = 0.15` только при замороженной фазе `confirmed_trend`, множитель `×0.80` при замороженном `decelerating` (затухающий импульс).
   - Агрегат последней точки (фаза каскада, `direction`, `confirmCount`, `inOrder`, `divergences`, `score`, `strength`) пересчитывается от **замороженных голосов** стадий; точка помечается `isLiveBar: true`.
   - **Выравнивание живой точки в панели (`ksCycleLivePointForBar`):** дата живого бара = **дата последней свечи активного ТФ** (`D` — реальный торговый день; `W` — понедельник недели, `M` — 1-е число месяца, `Y` — 1 января — конвенция `candles-aggregate.ts`); гард `live.date >= lastBarDate`, иначе точка отбрасывается; **бар заменяется, а не вставляется** (лишних баров после недельного нет, дублей нет).
   - В рендере нижней панели на живом тике вызывается **только** `updateKsCycleLastBar(series, alignedLastPoint)` (`series.update(...)`) — **0 вызовов `setData()`**, **0 сбросов зума**.

### 2.6. UI/UX на «Графике», токены, `KS_CYCLE_UI_TEXT` и `indicator-interpretation.ts`

1. **Поповер «Индикаторы» (`ChartIndicatorsPopover.vue`):**
   - В секции «Макро (ДКП)» добавляется строка `{ flag: "ksCycle", label: KS_CYCLE_UI_TEXT.popoverLabel, color: "--color-primary", axis: "macro", plain: true, guide: guideById.get("ksCycle") }` (`ksCycle: false` по умолчанию в `DEFAULT_FLAGS`, ключ `localStorage["invest.chart.indicators.v1"]`).
   - В `INTERPRETATION_BY_FLAG` регистрируется `ksCycle: KS_CYCLE_INTERPRETATION`, а в `lowerPanes` добавляется `+ (props.flags.ksCycle ? 1 : 0)`.
2. **Бейдж в легенде (`ChartKsCycleBadge.vue` внутри `ChartFloatingLegend.vue`):**
   - Рендерится отдельной компактной wrap-строкой легенды при `flags.ksCycle && ksCyclePoint !== null`, синхронизирован с `activeIndex` кроссхейра (`O(1)` доступ по массиву `alignedKsCycle[activeIndex]`, fallback — последняя непустая точка).
   - Состав:
     - главный чип: короткая метка фазы + `N/3` + `сила XX%` (+ маркеры `прогрев MA200` / `live` при `warmupMa200` / `isLiveBar`);
     - 3 мини-тега по порядку `1 КБД` · `2 Ожид. 1Y` · `3 RGBI` со стрелкой/знаком голоса (`↑`/`↓`/`·`), коротким маркером (`перелом до MA200` / `перелом` / `удерж.` / `затух.`) и `:title` с точными `slope20`, `levelDev` и датой наблюдения;
     - янтарный чип расхождения при `divergences.length > 0` с `:title`, содержащим расшифровки всех кодов + строку `watchNext` из `interpretKsCycle(point)`.
3. **Нижняя панель (`chart-ks-cycle-pane.ts` в конвейере `LowerPaneKind = "ks-cycle"`):**
   - `HistogramSeries` со значением `Math.round(point.score * 100)` (`−100..+100`, формат оси `"+45 %"` / `"−30 %"` или целые пункты `−100..+100`), нулевая линия через `lowerPaneLevels` (`[0]`), `autoscaleInfoProvider` удерживает минимум `[-40, +40]` (чтобы нейтральные значения `±5` не растягивались во всю панель).
   - Заголовок панели в левом верхнем углу рендерится штатным `syncPaneLabels` (`chart-pane-labels.ts`).
   - Скрытие — штатным `IPaneApi.setVisible(false)` + очистка `setData([])` при выключении/смене тикера.
4. **Цветовые токены (0 хардкода `#hex`, dark + light):**
   - смягчение (`direction === "easing"`, `inOrder === true`) → `--color-success` через `hexToRgba` с прозрачностью `0.40` (`1/3`), `0.68` (`2/3`), `0.95` (`3/3`);
   - ужесточение (`direction === "tightening"`, `inOrder === true`) → `--color-danger` (`0.40` / `0.68` / `0.95`);
   - расхождение (`phase === "divergence"`) → `--color-warning` (`0.75`);
   - нейтрально / недостаток данных → `--color-text-muted`.
5. **Тексты (`src/shared/ks-cycle-text.ts`) и интерпретация (`src/shared/indicator-interpretation.ts`):**
   - Все строки сосредоточены в `KS_CYCLE_UI_TEXT` (`as const`).
   - `KS_CYCLE_INTERPRETATION: ValueInterpretation[]` (5 диапазонов скора `−100..+100`: `60..101`, `20..60`, `-20..20`, `-60..-20`, `-101..-60`) и функция `interpretKsCycle(point: KsCyclePoint): { headline: string; stageSummary: string; divergenceNotes: string[]; watchNext: string }`.
   - Строго описательный тон без рекомендаций (проверяется regex-замком).

---

## 3. 🛡 Граничные случаи & Защита архитектуры

1. **Ступенька в день заседания ЦБ (`SYN:KS_EXPECT_1Y`):** `MAD60` игнорирует одиночный дневной скачок `KEYRATE`, а `confirmBars = 3` и проверка порядка со Стадиями 1 и 3 не позволяют перевернуть каскад при неизменных `ZCYC` и `RGBI`.
2. **Новогодние и майские праздники РФ:** `maxAlignLagDays = 14` исключает ложный `stale` на паузах 10–12 календарных дней.
3. **UI-инверсия `zcycSlopeInvert`:** `useChartKsCycle` читает сырой ряд `loadMacroDaily("SYN:ZCYC_10Y2Y", ...)` напрямую — инверсия соседней панели на него не влияет.
4. **Отказ сети / частичная доступность:** отказ 1 из 3 рядов → расчёт продолжается на 2 доступных стадиях (`availableStages = 2`, потолок силы `67%`) без падения панели; отказ ≥ 2 рядов (`insufficient_data`) → адресный неблокирующий тост через `buildToasts` (`ksCycleUnavailable`), 0 `alert()` и 0 тихих `.catch(() => {})`.
5. **Мобильная ширина `390px`:** `.tv-ksc-badge` использует `flex-wrap: wrap` и компактные отступы — `scrollWidth <= clientWidth` в обеих темах.

---

## 4. 🧪 Golden-кейсы

Файлы кейсов (фактические): `src/shared/__tests__/ks-cycle-indicator.test.ts` (KC1–KC7, KC9, KC10, KC11a), `src/shared/__tests__/ks-cycle-live-bar.test.ts` (KC8, KC8a, KC10b), `src/app/__tests__/chart-view-model.test.ts` (KC11b).

Все фикстуры строго детерминированы (без `Math.random()`):

- **KC1 (Классический разворот к снижению КС `1 → 2 → 3`):**
  260 баров синхронного ужесточения (`tightening_confirmed`, `3/3`, `score < -0.70`) → с шагом 30 баров поочерёдно разворачиваются `ZCYC` (`easing_early`, `1/3`, `score > 0`, `s1.isEarlyBeforeMa200 === true`) → `KS_EXPECT_1Y` (`easing_working`, `2/3`, `score` выше стадии `1/3`, `divergences` содержит `"ks_without_rgbi"`) → `RGBI` (`easing_confirmed`, `3/3`, `inOrder === true`, `score > 0.70`). Проверить строгую монотонность `0 < score(1/3) < score(2/3) < score(3/3)`.
- **KC2 (Ложный всплеск `SYN:KS_EXPECT_1Y` без `ZCYC` и `RGBI`):**
  - *2a:* резкий 2-барный всплеск → `s2.confirmedDir === 0`, `phase === "neutral"`, `0/3`, `score === 0`;
  - *2b:* устойчивый 25-барный сдвиг только `KS_EXPECT_1Y` при нейтральных `ZCYC` и `RGBI` → `phase === "divergence"`, `inOrder === false`, `confirmCount === 1`, `strength <= 35`, `divergences` содержит `"ks_without_zcyc"` и `"ks_without_rgbi"`.
- **KC3 (Флэт / шум вокруг нуля):**
  320 баров детерминированного синусоидального/знакопеременного шума (`ZCYC ±0.06`, `KS_EXPECT_1Y ±0.08`, `RGBI ±0.25%`) → `0` смен `confirmedDir`, на всём участке после прогрева `phase === "neutral"`, `score === 0`.
- **KC4 (Перелом при ещё противоположном знаке к `MA200` + переход через паузу `-1 → 0 → +1`):**
  - *4a:* `ZCYC` после длительного спада до `−2.0` стоит 3 бара и растёт 25 дн. до `−1.2` (`levelDev < -0.5`, `levelDir === -1`), но `confirmedDir === +1`, `isTurn === true`, `isEarlyBeforeMa200 === true`, `phase === "early_turn"`, `decelerating === false`;
  - *4b:* симметрично `RGBI` разворачивается вниз при `levelDev > +1.0%` (`levelDir === +1`, `confirmedDir === -1`, `isEarlyBeforeMa200 === true`).
- **KC5 (Защита от миража догоняющей `MA200` и ложного `holding`):**
  - *5a:* после падения до `−2.0` ряд 30 дней стоит ровно на `−2.00` → `slope20 === 0`, `confirmedDir === 0`, `isTurn === false` (нет ложного перелома к смягчению, хотя `close − MA200` сближается с нулём);
  - *5b:* после подтверждённого отскока `confirmedDir = +1` под `MA200` (`levelDir = -1`) ряд переходит в плоскую паузу (`confirmedDir = 0`, `levelDir = -1`, `lastNonZeroDir = +1`) → стадия уходит в `"neutral"` (`vote = 0`), а **не** откатывается ложно в `"holding"` старого тренда `-1`.
- **KC6 (Инвариант `0 look-ahead` — prefix test):**
  Для `k ∈ {45, 140, 235, 285, 315, 345}` результат `computeKsCycleSeries(sliceInputsUpToDate(inputs, date_k)).latest` глубоко равен `full.points[k]`; экстремальный шок на `T + 1` не меняет ни одного поля точки `T`.
- **KC7 (Короткая история, пропуски, `stale > 14` дн., несортированный вход):**
  - 15 баров → `phase === "insufficient_data"`;
  - 80 баров разворота → `warmupMa200 === true`, `ma200 === null`, `isEarlyBeforeMa200 === false`, но `slope20` и `confirmedDir` валидны и дают рабочую фазу;
  - `RGBI` отстаёт на 20 кал. дн. (> 14) → `stages.rgbi.phase === "stale"`, `availableStages === 2`, каскад продолжает работать на 2 стадиях с потолком `strength <= 67`;
  - `ZCYC` отстаёт на 20 кал. дн., а `KS_EXPECT_1Y` и `RGBI` оба `+1` → `easing_working` (`availableStages === 2`), без ложного `"ks_without_zcyc"`;
  - перемешанные и дублированные по датам входные бары дают идентичный результат.
- **KC8 (Живой бар `TD-50`, файл `ks-cycle-live-bar.test.ts`):**
  `evaluateKsCycleLiveBar` выставляет `isLiveBar: true`, не мутирует `baseResult.points` и замораживает весь структурный статус стадии `rgbi` (`confirmedDir`, `vote`, `phase`, `isTurn`, `isEarlyBeforeMa200`, `decelerating`) равным последнему закрытому бару даже при сильном интрадей-спайке.
- **KC8a (Живой бар при `confirmedDir === 0`, `holding`):**
  `score` и `stageScore` заморожены — без скачка `0 ↔ 0.35` на интрадей-тиках.
- **KC9 (Выравнивание `D/W/M/Y` и отсечение weekend-баров):**
  `alignKsCycleToCandles` возвращает массив 1:1 с `assetCandles`; даты точек = даты свечей (W-бар — понедельник недели по `candles-aggregate.ts`); `lookupKsCycleAtDate(..., "W")` сканирует окно `[Пн−3 .. Пн+4]` и при наличии субботнего/воскресного бара на другой оси не захватывает выходной (`Пн+5`/`Пн+6` отсечены).
- **KC10 (Regex-замок нейтрального тона):**
  Все строки `KS_CYCLE_UI_TEXT`, `KS_CYCLE_INTERPRETATION`, карточка `ksCycle` в `INDICATOR_GUIDE` и выходы `interpretKsCycle` по всем 9 фазам и 5 кодам расхождений → `0` совпадений с `/покупа|продава|фиксиру|сокраща|докуп|рекоменду|совету|держит|входи|выходи|шорти|лонгу/i`.
- **KC10b (Числовой golden `impulse_fading`, файл `ks-cycle-live-bar.test.ts`):**
  `decelerating` заморожен на живом тике, `stageScore` пересчитан с множителем затухания `0.80`, знак и фаза каскада неизменны.
- **KC11a (Недоступная Стадия 2, файл `ks-cycle-indicator.test.ts`):**
  Стадия 2 в `stale` при `v1 = v3 ≠ 0` → `*_working` (`2/3`, `confirmCount = 2`, `inOrder = true`), без ложных `ks_without_zcyc` / `rgbi_without_ks`.
- **KC11b (Живая точка панели, файл `chart-view-model.test.ts`):**
  `ksCycleLivePointForBar` выравнивает живую точку на дату последней свечи ТФ (`D/W/M/Y`, W = понедельник по `candles-aggregate.ts`), отбрасывает при `live.date < lastBarDate` и пустом `lastBarDate`; `ksCyclePointAt` — O(1) по индексу кроссхейра, fallback — последняя непустая точка.

---

## 5. ✅ Definition of Done (`AGENTS.md §9`, полный чек-лист)

- [ ] Сверен `git log -5`, `wc -l`, тикер `KS_EXPECT_TICKER === "SYN:KS_EXPECT_1Y"`, переиспользован `loadMacroDaily` из `chart-fetch.ts`
- [ ] `pnpm typecheck` **и** `pnpm typecheck:node` — exit 0 (на снимке Коммита A и после Коммита B)
- [ ] `pnpm test` — все тесты зелёные (включая `KC1–KC10`, `indicator-interpretation.test.ts`, `chart-series-hygiene.test.ts` и `docs-freshness.test.ts`) **и на Коммите A, и на Коммите B**
- [ ] `pnpm build` → `dist/` + `dist/server/server.js` успешно собираются; `pnpm docs:sync && pnpm docs:check` — exit 0 в обоих коммитах
- [ ] `wc -l` всех новых и изменённых файлов **< 300 строк**, все функции **< 80 строк** (`useChartRender.ts` = 294 и `ChartView.vue` = 294 — принято владельцем; `useChartDrawings.ts` +0)
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → 0; `v-html` / `innerHTML` / `alert()` / `onXxx`-пропов / позиционных кортежей в `.vue` / тихих `.catch(() => {})` / новых npm-зависимостей = 0
- [ ] Anti-scope чист: `server/*`, SQLite, `macro-hist-specs.ts`, `ks-expect-indicator.ts`, `useChartDrawings.ts`, `chart-workspace.css`, `theme.ts`, `macro-regime-series.test.ts`, 5-axis движок не затронуты (`TD-49`: 0 строк `SYN:%` в `chart_candles_daily`)
- [ ] Все UI-строки сосредоточены в `KS_CYCLE_UI_TEXT` (`AGENTS.md §6.6`), 0 хардкода `#hex` вне CSS-токенов
- [ ] Dev/браузерный смок в обеих темах (`dark`/`light` + `390px`, 0 ошибок консоли, `scrollWidth <= clientWidth`): при выключенном тумблере 0 лишних HTTP; включение «Цикл КС (1→2→3)» в поповере «Макро (ДКП)» рисует панель (с заголовком и нулевой линией) и бейдж легенды без сдвига видимого диапазона (`TD-56`); кроссхейр и переключение `D ↔ W ↔ M` синхронны; `F5` сохраняет состояние тумблера; живой тик не вызывает `setData()` и не сбрасывает масштаб (`TD-50`)
- [ ] Диф минимален (`§6.7`), при наличии `shortcut:` — запись в `docs/tech-debt.md` (`§6.8`); ровно **2 поимённых коммита** (A и B, без `git add -A`)
- [ ] Отчёт исполнителя завершается списком пропущенного и оставшихся рисков
