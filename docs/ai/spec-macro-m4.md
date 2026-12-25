# ТЗ: Этап M4 — Сквозная связка «Макро-режим → График и Тестер стратегий Pro 5-Axis»

- **Статус:** Готово к реализации (2 поимённых коммита: A + B)
- **Роль-автор:** Architect & TechLead
- **Базовый коммит (`origin/master`):** `00f1493` (2026-12-24, после закрытия Этапа M3 `9de49d3` + `64e1c8e`)
- **Связанные документы:** `AGENTS.md`, `docs/roadmap-macro-intermarket.md` (§3 Этап M4, §5), `docs/plan-chart-5axis-audit-remediation.md`
- **Инварианты:** `0` новых npm-зависимостей, `0` новых внешних API, `0` миграций SQLite, `TD-49` (`0` записей макро-режима в `chart_candles_daily` / `chart_feed_meta`), **строго `0` look-ahead bias**, все файлы `< 300` строк, все функции `< 80` строк, `0` `as any` / `@ts-ignore` / `v-html` / `alert()` / тихих `.catch(() => {})`, нейтральный тон (0 торговых глаголов — работает regex-замок), поимённый `git add`, **полный `pnpm test` и `docs:check` строго ДО Коммита A**.

---

## 0. Шаг 0 кодера (обязательно до старта)

1. Сверить `git log --oneline -5` (ожидается `00f1493`).
2. Проверить свободный ID в `docs/tech-debt.md`: `grep -o "TD-[0-9]\+" docs/tech-debt.md | sort -t- -k2 -n | tail -5`.
3. Сверить размеры (`wc -l`):
   - `src/shared/chart-backtest-types.ts` (`155`), `src/shared/chart-backtest.ts` (`266`), `src/shared/chart-backtest-metrics.ts`, `src/shared/chart-cross-section-universe.ts`, `src/shared/chart-cross-section.ts` (`239`);
   - `server/chart-synthetic.ts` (`160`), `server/server.ts` (`280` — НЕ ТРОГАТЬ!);
   - `src/app/components/ChartSignalPanel.vue` (`79`), `src/app/components/useChartBacktest.ts` (`207`), `src/app/components/ChartBacktestDrawer.vue` (`164`), `src/app/components/ChartView.vue` (`295` — НЕ ТРОГАТЬ!), `src/app/components/useChartRender.ts` (`296` — НЕ ТРОГАТЬ!).

---

## 1. Архитектурные решения и Blast Radius

1. **Исторический дневной ряд макро-режима (`src/shared/macro-regime-series.ts`) — 0 Look-Ahead Bias:**
   - Мастер-ось: торговые даты `IMOEX` (возрастание, без дублей).
   - **Жёсткое правило календаря публикации (канон `assembleHistoryMatrix`):**
     - Все ряды ЦБ РФ (`KEYRATE`, `RU02Y`, `RU10Y`, `USDRUB.CBR`) и внешняя нефть (`cb.f`, закрывается после основной сессии MOEX) подключаются функцией `strictlyPriorAsOf(series, date, MAX_LAG_DAYS = 14)` — строго последнее значение с **`obsDate < date`** (лаг `+1` рабочий день; значение самой даты `date` никогда не читается!).
     - Ряды закрытия MOEX (`RUSFAR` и `market-breadth` по 25 бумагам TQBR) закрываются вместе с `IMOEX` на `close[i]`, а исполнение ордеров в `runProBacktest` происходит строго на `open[i + 1]` → на закрытии `i` они полностью известны.
   - **4 прозрачных непереобученных флага стресса на дату `d`:**
     1. `zcycInverted`: `ru10y - ru02y < -0.5` п.п. (глубокая инверсия КБД ОФЗ);
     2. `liquidityStress`: 3-дневная медиана `RUSFAR - KEYRATE > 0.30` п.п. (острый дефицит ликвидности);
     3. `brentRubShock`: `BRENT_RUB(d) = cb.f(< d) * USDRUB.CBR(< d)` ниже 10-го перцентиля своего **rolling backward 252-дневного окна** (`window = prev 252 points`, строго без будущих точек!; при `< 60` точках в окне — `false`);
     4. `breadthCollapse`: `pctAboveSma50 < 25` (при `sma50Eligible >= 10` из `computeMarketBreadth`, иначе `false`).
   - **Классификация дня (`regime: "calm" | "elevated" | "acute_stress"`):**
     - `acute_stress`: `breadthCollapse === true || activeFlagsCount >= 2`;
     - `elevated`: `activeFlagsCount === 1` (и `!breadthCollapse`);
     - `calm`: `activeFlagsCount === 0`.
2. **Интеграция `Macro Regime Filter` в `runProBacktest` (`src/shared/chart-backtest.ts`):**
   - В `BacktestConfig` добавить `useMacroRegimeFilter: boolean` (дефолт **`false`** в `DEFAULT_BACKTEST_CONFIG` — 100% обратная совместимость).
   - В `runProBacktest(..., macroRegime?: readonly MacroRegimePoint[])`:
     - При `config.useMacroRegimeFilter && macroRegime?.length`:
       - По дате закрытия бара `candles[i].date` ищем режим (exact match на `D`, `as-of <= 7` кал. дней для `W` — функция `lookupMacroRegime(index, date)`).
       - Если `point?.regime === "acute_stress"` и `signal.entry === "long"` → **отменяем новый лонг-вход** (`skippedByMacroCount += 1`), но **НЕ закрываем принудительно уже открытую позицию** (выход остаётся на Supertrend/Donchian20) и **НЕ блокируем шорты**.
     - В `BacktestMetrics` добавить `skippedByMacroCount: number` и `macroCoveragePct: number | null` (доля активных баров окна с найденным макро-режимом).
3. **Серверный эндпоинт `GET /api/market/macro-regime-series` (`server/market-macro-regime.ts`):**
   - Читает `IMOEX`, `KEYRATE`, `RU02Y`, `RU10Y`, `RUSFAR`, `cb.f`, `USDRUB.CBR` и 25 бумаг `MOEX_CROSS_SECTION_UNIVERSE` **строго из локального SQLite** (`readDailyCandles` — `0` синхронных HTTP-вызовов, мгновенный ответ, `TD-49 = 0`, `Cache-Control: no-store`).
   - Возвращает `{ asOf, points: MacroRegimePoint[], breadthLoadedTickers, totalBreadthTickers: 25, survivorshipBiasNote }`.
   - Регистрация из `server/chart-synthetic.ts` (`registerMarketMacroRegimeRoute(app, db)` → **`server/server.ts` +0 строк!**).
4. **Контекстная плашка «Макро-фон» в `ChartSignalPanel.vue` (без касания `ChartView.vue` `295/300`!):**
   - Чистый агрегатор `src/shared/chart-macro-context.ts` объединяет `MarketStressSnapshot` + `MarketBreadthSnapshot` в компактный `ChartMacroContext` (`tone`, `headline`, `tags`, нейтральный `guideText` с regex-замком).
   - Самостоятельный композабл `src/app/components/useChartMacroContext.ts` (ленивый `Promise.allSettled` на `/api/market/stress` и `/api/market/breadth` при монтировании `ChartSignalPanel.vue`, 5-мин RAM-кэш + in-flight дедуп + `AbortController` + 10s timeout → `0` запросов, пока панель «Сигналы» закрыта, и **`+0` строк в `ChartView.vue`**!).
5. **Кросс-секционная A/B валидация (`runCrossSection` + `scripts/backtest-cross-section.ts`):**
   - Добавить опциональный `useMacroRegimeFilter?: boolean` в `CrossSectionOptions` и `macroRegime?: readonly MacroRegimePoint[]` в `runCrossSection`.
   - В `scripts/backtest-cross-section.ts` добавить режим `--macro-ab`: прогон Baseline vs Macro-Filter по 25 бумагам TQBR (70/30 OOS, `MaxDD`, `Calmar`, `Sortino`, `OOS Net`, `Blocked`) с **явной печатью пометки `survivorship bias`** фиксированной корзины `MOEX_CROSS_SECTION_UNIVERSE`.

---

## 2. Коммит A — Чистое ядро макро-режима, интеграция в Тестер/Кросс-секцию, API и тесты

**Сообщение коммита:** `feat(macro): M4 historical macro regime series, Pro 5-Axis A/B filter, API and cross-section hook`

### 2.1. Файлы и бюджеты строк

| Файл | Бюджет | Изменения |
|---|---|---|
| `src/shared/macro-regime-series.ts` (**новый**) | `≤ 220` | `MacroRegimeLevel`, `MacroRegimeFlags`, `MacroRegimePoint`, `MacroRegimeSeriesResponse`, `SURVIVORSHIP_BIAS_NOTE`, `strictlyPriorAsOf`, `computeMacroRegimeSeries(inputs)`, `buildMacroRegimeIndex`, `lookupMacroRegime` |
| `src/shared/chart-macro-context.ts` (**новый**) | `≤ 110` | `ChartMacroContext`, `CHART_MACRO_GUIDE_TEXT`, `buildChartMacroContext(stress, breadth)` — сборка 6-й справочной оси для `ChartSignalPanel` (нейтральный тон, 0 рекомендаций) |
| `src/shared/chart-backtest-types.ts` (`155`) | `≤ 172` | `useMacroRegimeFilter: boolean` в `BacktestConfig` (дефолт `false`), `skippedByMacroCount: number` и `macroCoveragePct: number \| null` в `BacktestMetrics` |
| `src/shared/chart-backtest-metrics.ts` | `+8` | Проброс `skippedByMacroCount` и `macroCoveragePct` в `computeBacktestMetrics` |
| `src/shared/chart-backtest.ts` (`266`) | **`≤ 288`** | Опциональный аргумент `macroRegime?: readonly MacroRegimePoint[]` в `runProBacktest`; при `config.useMacroRegimeFilter` блокировка только новых `signal.entry === "long"` в `acute_stress` + подсчёт `skippedByMacroCount` и `macroCoveragePct` |
| `src/shared/chart-cross-section-universe.ts` | `+4` | `useMacroRegimeFilter?: boolean` в `CrossSectionOptions` |
| `src/shared/chart-cross-section.ts` (`239`) | `≤ 255` | Проброс `macroRegime?: readonly MacroRegimePoint[]` и `useMacroRegimeFilter` в `runProBacktest`; поле `skippedByMacroCount` в `CrossSectionRow` |
| `server/market-macro-regime.ts` (**новый**) | `≤ 120` | `loadMacroRegimeSeries(db)` (только SQLite `readDailyCandles`, `0` HTTP, переиспользует `computeMarketBreadth` + `computeMacroRegimeSeries`), `registerMarketMacroRegimeRoute(app, db)` (`GET /api/market/macro-regime-series`, `Cache-Control: no-store`) |
| `server/chart-synthetic.ts` (`160`) | `≤ 166` | Импорт и вызов `registerMarketMacroRegimeRoute(app, db)` |
| `scripts/backtest-cross-section.ts` (`118`) | `≤ 175` | Флаг `--macro-ab`: сравнение A (`useMacroRegimeFilter: false`) vs B (`true`) по 25 бумагам TQBR с выводом `MaxDD / Calmar / Sortino / OOS Net / Blocked` и явной маркировкой `survivorship bias` |
| `src/shared/__tests__/macro-regime-series.test.ts` (**новый**) | `≤ 230` | Тесты `MR1–MR3`, `BT-M1..M2`, `MC1–MC2` (включая строгий тест 0 look-ahead и regex-замок тона) |
| `server/__tests__/market-macro-regime.test.ts` (**новый**) | `≤ 130` | Тест `API-M1` (`GET /api/market/macro-regime-series`, `200`, `no-store`, `0` HTTP, `TD-49 = 0`, `survivorshipBiasNote`) |
| `AGENTS.md`, `README.md`, `docs/project-state.md` | авто | `pnpm docs:sync` + `pnpm docs:check` по дереву Коммита A |

### 2.2. Проверочные golden-кейсы Коммита A

- **MR1 (0 look-ahead bias):** на `2026-03-10` `RU10Y/RU02Y` за `2026-03-09` дают инверсию `−1.0 п.п.`, а за `2026-03-10` уже `+2.0 п.п.` → на `2026-03-10` строго `zcycInverted === true`; аналогично обвал `cb.f` на `2026-03-10` не виден `2026-03-10` и срабатывает только `2026-03-11`.
- **MR2 (rolling 252d backward window):** 260 дней `BRENT_RUB = 6000`, затем падение до `4000` → на днях до падения `brentRubShock === false`, на дне после падения `brentRubShock === true`.
- **MR3 (классификация режимов):** `breadthCollapse=true` → `acute_stress`; `2` флага без breadth → `acute_stress`; `1` флаг → `elevated`; `0` флагов → `calm`.
- **BT-M1 (A/B в Тестере):** на одном ряду включение `useMacroRegimeFilter: true` при `acute_stress` в день сигнала `i` отменяет лонг-вход на `open[i + 1]` (`skippedByMacroCount >= 1`), но не закрывает уже открытую позицию.
- **BT-M2 (обратная совместимость):** дефолт `useMacroRegimeFilter === false`; без `macroRegime` `skippedByMacroCount === 0`, `macroCoveragePct === null`.
- **MC1–MC2 + regex-замок:** `buildChartMacroContext` собирает нейтральные заголовки/теги (вкл. graceful degradation, когда один из источников `null`), regex-замок без торговых глаголов зелёный.
- **API-M1:** `GET /api/market/macro-regime-series` на `:memory:` SQLite → `200`, `no-store`, `0` сетевых вызовов, `TD-49 = 0`.

**Гейт перед Коммитом A:** `pnpm run typecheck && pnpm run typecheck:node && pnpm test && pnpm docs:check` — 100% зелёные!

---

## 3. Коммит B — UI «Макро-фон» в `ChartSignalPanel.vue` + A/B тумблер в Тестере + docs

**Сообщение коммита:** `feat(chart): M4 macro context banner in ChartSignalPanel and Macro Regime Filter toggle in Backtest`

### 3.1. Файлы и бюджеты строк

| Файл | Бюджет | Изменения |
|---|---|---|
| `src/app/components/useChartMacroContext.ts` (**новый**) | `≤ 90` | Ленивая загрузка `/api/market/stress` + `/api/market/breadth` (`Promise.allSettled`, `AbortController`, `10_000` мс timeout, 5-мин RAM-кэш + in-flight дедуп, очистка в `onUnmounted`) → `Ref<ChartMacroContext>` + `loading` |
| `src/app/components/ChartSignalPanel.vue` (`79`) | `≤ 140` | Вызов `useChartMacroContext()`, компактная плашка «Макро-фон (6-я ось, справочно)» со статусной точкой, `headline`, тегами и раскрываемой кнопкой `?` (`guideText`), без влияния на 5-осный скор |
| `src/app/components/useChartBacktest.ts` (`207`) | `≤ 245` | Ленивый RAM-кэш `fetchMacroRegimeSeries()` (вызывается **только** при `active && config.value.useMacroRegimeFilter`), передача `macroRegime.value` в `runProBacktest`, проброс `macroSurvivorshipNote` |
| `src/app/components/ChartBacktestDrawer.vue` (`164`) | `≤ 200` | Тумблер `["useMacroRegimeFilter", "Макро-фильтр (острый стресс)"]` в `FILTERS`; при включённом фильтре — компактная строка «Отфильтровано макро-режимом: N входов · покрытие XX%» и пояснение про `survivorship bias` корзины ширины |
| `src/styles/chart-indicators.css` (`115`) | `≤ 155` | Компактные стили плашки «Макро-фон» в `.tv-sig` (обе темы через CSS-токены) |
| `src/styles/chart-backtest.css` (`51`) | `≤ 70` | Компактная строка статуса макро-фильтра в шторке Тестера |
| `AGENTS.md`, `README.md`, `docs/project-state.md` | авто | `pnpm docs:sync` + `pnpm docs:check` по дереву Коммита B |

### 3.2. Граничные случаи Коммита B

- Панель «Сигналы» закрыта и макро-фильтр в Тестере выключен → **`0` лишних HTTP-запросов** при открытии «Графика».
- Отказ одного из эндпоинтов (`/api/market/stress` или `/api/market/breadth`) → плашка «Макро-фон» показывает доступную часть без падения `ChartSignalPanel`; при отказе обоих — аккуратное «Макро-фон временно недоступен».
- Включение/выключение чекбокса «Макро-фильтр» в Тестере мгновенно пересчитывает A/B-метрики (при повторных переключениях — из RAM-кэша без сетевых запросов) и сохраняется в `localStorage` через `mergeBacktestConfig`.
- `390px` и обе темы (`dark`/`light`): плашка в `ChartSignalPanel` и строка в `ChartBacktestDrawer` читаемы, `0` overflow.

---

## 4. Anti-scope (НЕ ТРОГАТЬ, `+0` строк)

- `src/app/components/ChartView.vue` (`295/300`)
- `src/app/components/useChartRender.ts` (`296/300`)
- `src/app/components/useChartDrawings.ts` (`299/300`)
- `server/server.ts` (`280/300`), `server/chart-feed.ts` (`282/300`), `server/chartRoutes.ts` (`171/300`), `server/db.ts`
- `src/shared/chart-signal-guide.ts` и `src/shared/chart-signal-axes.ts` (5-осная формула вердикта «Сигналов» остаётся нетронутой — макро-фон строго 6-я справочная ось).
- Не добавлять авто-торговлю и не менять дефолтные параметры `DEFAULT_BACKTEST_CONFIG` (`useMacroRegimeFilter: false`).

---

## 5. Definition of Done (`AGENTS.md` §9)

- [ ] `pnpm run typecheck` и `pnpm run typecheck:node` — exit 0
- [ ] `pnpm test` — все тесты зелёные **до Коммита A** и **после Коммита B**
- [ ] `pnpm run build` — `dist/` + `dist/server/server.js` собраны
- [ ] `pnpm docs:sync` + `pnpm docs:check` — зелёные на снимке A и на снимке B
- [ ] `wc -l` всех новых/изменённых файлов `< 300`, все функции `< 80` строк
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → `0`
- [ ] Живой `curl`-смок + кросс-секция на живой БД:
  - `GET /api/market/macro-regime-series` → `200`, `Cache-Control: no-store`, валидный ряд `points` + `survivorshipBiasNote`;
  - запуск `npx tsx scripts/backtest-cross-section.ts --macro-ab` (только чтение БД!) — зафиксировать реальные A/B-цифры (`MaxDD`, `Calmar`, `Sortino`, `OOS Net`, `Blocked`) в отчёте кодера!
  - `SELECT COUNT(*) FROM chart_candles_daily WHERE ticker LIKE 'SYN:%'` === `0` (`TD-49`).
- [ ] Браузерный смок (обе темы `dark`/`light` + `390px`, `0` ошибок консоли):
  - «График» → открыть «Сигналы» → видна плашка «Макро-фон» и раскрывается `?`;
  - «График» → `SBER.TQBR` → открыть «Тестер» → переключить A/B тумблер «Макро-фильтр» → видны `Отфильтровано` и пересчёт метрик; `F5` сохраняет состояние тумблера.
- [ ] Ровно 2 поимённых коммита (A и B), без `git add -A` / `git add .`.
- [ ] В отчёте исполнителя — результаты прогона `--macro-ab` + список пропущенного и оставшихся рисков.
