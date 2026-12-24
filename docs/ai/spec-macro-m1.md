# ТЗ: Этап M1 — Глобальные сырьевые рацио (`CU/XAU`, `XAU/XAG`), `Акции/ОФЗ TR` и уровни режима на «Графике»

- **Статус:** Готово к реализации (2 поимённых коммита: A + B)
- **Роль-автор:** Architect & TechLead
- **Базовый коммит (`origin/master`):** `5ccf5c1` (2026-12-24, после `docs/roadmap-macro-intermarket.md`)
- **Связанные документы:** `AGENTS.md`, `docs/roadmap-macro-intermarket.md` (§3 Этап M1, §5), `docs/plan-synthetic-ratios.md`
- **Инварианты:** `0` новых npm-зависимостей, `0` миграций SQLite, `TD-49` (0 записей `SYN:*` в `chart_candles_daily` / `chart_feed_meta`), `seriesKind: "line"`, все файлы `< 300` строк, все функции `< 80` строк, `0` `as any` / `@ts-ignore` / `v-html` / `alert()` / тихих `.catch(() => {})`, нейтральный тон (0 торговых глаголов — работает regex-замок), поимённый `git add`.

---

## 0. Шаг 0 кодера (обязательно до старта)

1. Сверить `git log --oneline -5` (ожидается `5ccf5c1`).
2. Проверить свободный ID в `docs/tech-debt.md`: `grep -o "TD-[0-9]\+" docs/tech-debt.md | sort -t- -k2 -n | tail -5`.
3. Сверить размеры затрагиваемых и watch-list файлов (`wc -l`):
   - `server/external-candles-parse.ts` (`107`), `server/external-candles.ts` (`142`), `server/chart-moex.ts` (`175`), `server/chart-series-meta.ts` (`23`);
   - `src/shared/synthetic-specs.ts` (`171`), `src/shared/synthetic-series.ts` (`284` — watch-list!), `src/shared/synthetic-guide.ts` (`173`);
   - `src/app/components/ChartView.vue` (`293` — watch-list!), `src/app/components/useChartRender.ts` (`296` — НЕ ТРОГАТЬ!), `src/app/components/chart-instrument-info.ts` (`200`).

---

## 1. Архитектурные решения и Blast Radius

1. **Единая шкала меди `hg.f` (`$/lb`):** в живой БД уже 5000 чистых баров `tradingview` (`1.274..6.8885 $/lb`) + 1 бар `yahoo` (`5.389 $/lb`), `stooq = 0`. Защита ставится на входе всех внешних провайдеров (`fetchExternalDaily` и `fetchExternalByProvider`):
   - Медиана `close` в пакете `hg.f`:
     - `< 50` → уже `$/lb`, не трогать;
     - `[50, 2000)` → `¢/lb` (Stooq и аналоги) → делить `open/high/low/close` на `100` (`volume` не трогать!) + `console.warn`;
     - `>= 2000` → несовместимая шкала (например `$/tonne` ~9500) → бросать `Error`, чтобы не испортить ряд.
   - Детект по медиане (а не хардкод `if (source === "stooq")`) безопасен, даже если Stooq изменит единицы или другой провайдер отдаст центы.
2. **Шкала `SYN:CU_XAU` (`× 1000`):** прямое отношение `5.389 $/lb / 2650 $/oz = 0.00203` нечитаемо с `precision: 2` (`0.00`). Вводим опциональное поле `scale?: number` (по умолчанию `1`) в `SyntheticSpec` и для `SYN:CU_XAU` задаём `scale: 1000` (стандарт `Cu/Au × 1000`, диапазон `~1.0–4.0`, `precision: 2`). Лог-`zScore` и перцентили инвариантны к масштабу.
3. **Нога `RUGBITR3Y` для `SYN:EQ_BOND_TR`:** добавить `"RUGBITR3Y"` в `MOEX_INDEX_TICKERS` (`server/chart-moex.ts`) и в `"line"`-ветку `server/chart-series-meta.ts` (как `MCFTR`/`MREFTR`). В выпадающий список тикеров «Графика» добавлять не обязательно (минимальный диф §6.7), описание для прямого открытия добавить в `chart-instrument-info.ts`.
4. **5-летние квантили `p10 / p50 / p90`:** вычисляются по тому же 5-летнему окну (`win`), что и `percentile` / `zScore` (при `sampleCount < 60` все три `null`), линейная интерполяция Type-7 (`idx = q * (n - 1)`). Вся математика квантилей и сборка дескрипторов линий выносится в новый `src/shared/synthetic-quantiles.ts`, чтобы `src/shared/synthetic-series.ts` (`284`) остался строго `< 295`.
5. **Отрисовка `0` и `P10 / P50 / P90` без касания `useChartRender.ts` (`296/300`):** выносится в отдельный композабл `src/app/components/useChartSyntheticLevels.ts`, который подписывается на `(api, synthetic, themeTick)` в `ChartView.vue` (`+2` строки → `295/300`) и вешает `IPriceLine` прямо на `api.value.series`.
   - Снятие линий — строго при `ownerSeries === currentSeries` (при переключении `ohlc ↔ line` `ensureMainSeries` уже уничтожил старую серию вместе с линиями; никаких вызовов на мёртвой серии и никаких пустых `catch`).
   - Оформление: `0` (только при `allowsNegative: true`) — `LineStyle.Dashed`, `axisLabelVisible: true`, `title: "0"`, цвет `--color-text-muted`; `P10` / `P90` — `LineStyle.Dotted`, `axisLabelVisible: false`, `title: "P10"` / `"P90"`, цвет `--color-warning`; `P50` — `LineStyle.LargeDashed`, `axisLabelVisible: false`, `title: "P50"`, цвет `--color-text-muted`.
6. **Автоматическое покрытие UI:** `MarketRatiosCard.vue`, группа «Синтетика / Рацио» в `chart-tickers.ts` и `instrumentInfo()` читают `SYNTHETIC_SPECS` динамически — отдельные правки в них не нужны.

---

## 2. Коммит A — Ядро, шкала меди, `RUGBITR3Y`, 3 новых рацио и 5Y-квантили

**Сообщение коммита:** `feat(macro): M1 copper scale guard, RUGBITR3Y leg, CU_XAU/XAU_XAG/EQ_BOND_TR and 5Y quantiles`

### 2.1. Файлы и бюджеты строк

| Файл | Бюджет | Изменения |
|---|---|---|
| `server/external-candles-parse.ts` (`107`) | `≤ 150` | Константы `COPPER_TICKER = "hg.f"`, `COPPER_CENTS_MIN = 50`, `COPPER_TONNE_MIN = 2000`, `CENTS_PER_DOLLAR = 100`; чистая `normalizeExternalCandleScale(ticker, source, candles): DailyCandle[]` (медиана `close`, `/ 100` для `[50, 2000)` + `console.warn`, `throw Error` для `>= 2000`; `volume` не менять) |
| `server/external-candles.ts` (`142`) | `≤ 155` | Прогонять результат через `normalizeExternalCandleScale(ticker, source, candles)` в `accept()` (`fetchExternalDaily`) и в `fetchExternalByProvider` до `hasUsableVolume`; реэкспортировать `normalizeExternalCandleScale` |
| `server/chart-moex.ts` (`175`) | `≤ 177` | Добавить `"RUGBITR3Y"` в `MOEX_INDEX_TICKERS` (рядом с `"MCFTR"`) |
| `server/chart-series-meta.ts` (`23`) | `≤ 25` | Добавить `ticker === "RUGBITR3Y"` в ветку `{ seriesKind: "line", unit: "" }` |
| `src/shared/synthetic-quantiles.ts` (**новый**) | `≤ 85` | `SyntheticQuantiles = { p10: number \| null; p50: number \| null; p90: number \| null }`, `SyntheticRefLine = { id: "zero" \| "p10" \| "p50" \| "p90"; price: number; title: string; role: "zero" \| "median" \| "band"; axisLabel: boolean }`, `quantileLinear(sorted, q)`, `computeSyntheticQuantiles(values, minPoints)`, `buildSyntheticRefLines(stats, allowsNegative)` |
| `src/shared/synthetic-specs.ts` (`171`) | `≤ 240` | Опциональное поле `scale?: number` в `SyntheticSpec`; 3 новые записи в `SYNTHETIC_SPECS` (см. таблицу ниже) |
| `src/shared/synthetic-series.ts` (`284`, watch-list!) | **`≤ 295`** | Поля `p10: number \| null; p50: number \| null; p90: number \| null` в `SyntheticStatsPayload`; поддержка `scale` в `evalSyntheticOp` для `"ratio"` (`(a / b) * (scale ?? 1)`); заполнение `p10/p50/p90` через `computeSyntheticQuantiles` (в `insufficientStats` — `null`) |
| `src/shared/synthetic-guide-m1.ts` (**новый**) | `≤ 120` | `SYNTHETIC_M1_GUIDES` — 3 полные памятки (`summary > 30`, `up/down/flat >= 2` сценария, `caveat`), строго нейтральный тон |
| `src/shared/synthetic-guide.ts` (`173`) | `≤ 177` | Импорт `SYNTHETIC_M1_GUIDES` и спред `...SYNTHETIC_M1_GUIDES` в `SYNTHETIC_GUIDES` |
| `src/shared/__tests__/synthetic-m1.test.ts` (**новый**) | `≤ 170` | Юнит-тесты квантилей, `buildSyntheticRefLines`, формул 3 новых тикеров и golden-кейсы |
| `src/shared/__tests__/synthetic-guide.test.ts` (`60`) | `≤ 68` | Обновить проверку длины `SYNTHETIC_SPECS`: `6 → 9` и ассерты на 3 новых тикера |
| `server/__tests__/external-candles-scale.test.ts` (**новый**) | `≤ 110` | Тесты `S1–S4` на `normalizeExternalCandleScale` и проброс через `fetchExternalByProvider` |
| `server/__tests__/chart-synthetic.test.ts` (`171`) | `≤ 210` | Тест `TD-49` + `/api/chart` для `SYN:CU_XAU` и `SYN:EQ_BOND_TR` (с возвратом `p10/p50/p90`) |

### 2.2. Спецификация 3 новых синтетических тикеров

| Тикер | `shortLabel` | `legs` (exact join) | `op` / `scale` | `unit` / `unitHint` | `precision` | `allowsNegative` |
|---|---|---|---|---|---:|---|
| `SYN:CU_XAU` | `Медь / Золото (×1000)` | `["hg.f", "xauusd"]` | `"ratio"`, `scale: 1000` | `""` / `"×1000 ($/lb / $/oz)"` | `2` | `false` |
| `SYN:XAU_XAG` | `Золото / Серебро` | `["xauusd", "xagusd"]` | `"ratio"` | `""` / `"унц. Ag / унц. Au"` | `2` | `false` |
| `SYN:EQ_BOND_TR` | `Акции TR / ОФЗ TR` | `["MCFTR", "RUGBITR3Y"]` | `"ratio"` | `""` / `"MCFTR / RUGBITR3Y"` | `2` | `false` |

### 2.3. Граничные случаи Коммита A

- `hg.f` с пустым массивом свечей → вернуть `[]` без деления на 0 / `NaN`.
- `hg.f` при сбое масштаба (`medianClose >= 2000`) в `fetchExternalDaily` → ошибка провайдера должна перехватываться в `try/catch` конкретной ветки провайдера и давать шанс следующему провайдеру в каскаде (не валить весь каскад раньше времени).
- `computeSyntheticQuantiles`: входной массив не мутировать (сортировать копию), нечисловые значения отфильтровать, при `filtered.length < 60` вернуть `{ p10: null, p50: null, p90: null }`.
- `buildSyntheticRefLines`: вернуть `[]`, если нет ни `allowsNegative`, ни валидных квантилей; порядок детерминированный (`zero`, `p10`, `p50`, `p90`).
- Regex-замок тона в `synthetic-guide.test.ts` должен оставаться зелёным (0 слов `покупай/продавай/фиксируй/входить/рекомендуем/...`).

### 2.4. Проверочные golden-кейсы Коммита A

- **Q1 (квантили Type-7):** `[1..100]` (`n = 100`) → `p10 = 10.9`, `p50 = 50.5`, `p90 = 90.1`.
- **Q2 (мало точек):** `[1..59]` (`n = 59`) → `{ p10: null, p50: null, p90: null }`.
- **M1.1 (`SYN:CU_XAU`):** `hg.f = 5.389`, `xauusd = 2650` → `2.03358...` (`formatChartUnitValue(..., "", 2) === "2.03"`).
- **M1.2 (`SYN:XAU_XAG`):** `xauusd = 2650`, `xagusd = 31.0` → `85.48387...` (`"85.48"`).
- **M1.3 (`SYN:EQ_BOND_TR`):** `MCFTR = 7150`, `RUGBITR3Y = 625` → `11.44` (`"11.44"`).
- **S1 (`hg.f` Stooq `¢/lb`):** `[450, 480, 520]` + `volume: 1200` → `[4.5, 4.8, 5.2]`, `volume === 1200`.
- **S2 (`hg.f` Yahoo `$/lb`):** `[4.5, 5.389]` → без изменений `[4.5, 5.389]`.
- **S3 (`hg.f` `$/tonne`):** `[9400, 9600]` → `throws /unexpected scale/i`.
- **S4 (`xauusd`):** `[2600, 2650]` → без изменений.

---

## 3. Коммит B — Референсные уровни `0` и `P10 / P50 / P90` на «Графике» + docs

**Сообщение коммита:** `feat(chart): M1 synthetic zero and P10/P50/P90 reference lines`

### 3.1. Файлы и бюджеты строк

| Файл | Бюджет | Изменения |
|---|---|---|
| `src/app/components/useChartSyntheticLevels.ts` (**новый**) | `≤ 90` | `useChartSyntheticLevels(api: Ref<ChartRenderApi \| null>, synthetic: Ref<SyntheticStatsPayload \| null>, themeTick: Ref<number>)`: строит линии через `buildSyntheticRefLines(syn, isSyntheticNegativeAllowed(syn.ticker))`, ставит `series.createPriceLine(...)`, снимает строго через `ownerSeries.removePriceLine(line)` только если `ownerSeries === currentSeries`, чистит в `onUnmounted` |
| `src/app/components/ChartView.vue` (`293`, watch-list!) | **`≤ 296`** | `+2` строки: импорт `useChartSyntheticLevels` и вызов `useChartSyntheticLevels(api, synthetic, themeTick);` |
| `src/app/components/chart-instrument-info.ts` (`200`) | `≤ 208` | Запись `RUGBITR3Y` в `INSTRUMENT_INFO` («Индекс ОФЗ полной доходности 1–3 г., MOEX ISS») |
| `AGENTS.md`, `README.md`, `docs/project-state.md` | авто | `pnpm docs:sync` + `pnpm docs:check` |

### 3.2. Граничные случаи Коммита B

- Переключение `SYN:ZCYC_10Y2Y` (`0` + `P10/P50/P90`, 4 линии) → `SYN:CU_XAU` (`P10/P50/P90`, 3 линии) → `IMOEX` (свечи, 0 линий) → `KEYRATE` (линия, не синтетика, 0 линий) → `SYN:ZCYC_10Y2Y` (снова ровно 4 линии, без дублей).
- Переключение темы `dark ↔ light` (инкремент `themeTick`) перекрашивает линии из актуальных CSS-токенов без накопления дублей `IPriceLine`.
- Синтетика с `sampleCount < 60` (`p10/p50/p90 === null`): при `allowsNegative: true` рисуется только `0`, при `allowsNegative: false` — 0 линий.
- Смена ТФ `D → W → M → Y` на `SYN:*`: 5-летние квантили инвариантны (приходят в `synthetic` с сервера), линии остаются на тех же уровнях.

---

## 4. Anti-scope (НЕ ТРОГАТЬ, `+0` строк)

- `src/app/components/useChartRender.ts` (`296/300`)
- `src/app/components/useChartDrawings.ts` (`299/300`)
- `server/chart-feed.ts` (`282/300`)
- `server/chartRoutes.ts` (`171/300`)
- `server/chart-synthetic.ts` (`153/300`)
- `src/app/components/MarketRatiosCard.vue`
- `src/styles/chart-workspace.css`
- Не переделывать `chart-store.ts`, `chart-schema.ts`, `quote-scheduler.ts`.

---

## 5. Definition of Done (`AGENTS.md` §9)

- [ ] `pnpm run typecheck` и `pnpm run typecheck:node` — exit 0
- [ ] `pnpm test` — все тесты зелёные (включая `synthetic-m1.test.ts`, `external-candles-scale.test.ts`, `synthetic-guide.test.ts`, `chart-synthetic.test.ts`)
- [ ] `pnpm run build` — `dist/` + `dist/server/server.js` собраны
- [ ] `pnpm docs:sync` + `pnpm docs:check` — зелёные
- [ ] `wc -l` всех изменённых и новых файлов `< 300`, все функции `< 80` строк
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → `0`
- [ ] Живой `curl`-смок:
  - `GET /api/market/ratios` возвращает 9 тикеров (вкл. `SYN:CU_XAU`, `SYN:XAU_XAG`, `SYN:EQ_BOND_TR`) с полями `p10/p50/p90`;
  - `GET /api/chart?ticker=SYN:CU_XAU&tf=D` и `SYN:EQ_BOND_TR` возвращают валидные ряды;
  - `SELECT COUNT(*) FROM chart_candles_daily WHERE ticker LIKE 'SYN:%'` === `0` (`TD-49`).
- [ ] Браузерный смок (обе темы `dark`/`light` + `390px`, `0` ошибок консоли):
  - «Рынок» → `MarketRatiosCard`: 9 строк, памятка `?` для 3 новых тикеров, клик переходит на «График»;
  - «График» → `SYN:ZCYC_10Y2Y` (видны `0`, `P10`, `P50`, `P90`), `SYN:CU_XAU` (`P10/P50/P90`, без `0`), переходы `SYN → IMOEX → KEYRATE → SYN` + `dark ↔ light` без дублей линий.
- [ ] Ровно 2 поимённых коммита (A и B), без `git add -A` / `git add .`.
- [ ] В отчёте исполнителя — список пропущенного и оставшихся рисков.
