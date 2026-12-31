# ТЗ: Этап G2 — Трёхконтурный ансамбль GLI (XAU/USD) по честному списку G1 (`ust_slope_10y2y`, окно `post-2022`), вклады Шепли, волатильность HAR-RV-X, кэшированный `GET /api/gli/forecast` и закрытие P2-хвостов G1

- **Статус:** Готово к реализации
- **Роль-автор:** Principal Architect & TechLead *(локальный прогон, не удалённый архлидер — `AGENTS.md §10`)*
- **Дата:** 2026-12-31
- **Базовый коммит (`origin/master`):** **`683b139`** (`204` тест-файла / `1985` тестов, `19` таблиц SQLite, `70` API-маршрутов)
- **Предшествующий этап:** `docs/ai/spec-gli-stage1.md` (`804de01..683b139` — принят, `14/14` винтажей FRED/CFTC синхронизированы, `20/20` кандидатов `missingPctPost2022 = 0%`)
- **Связанные документы:** `AGENTS.md`, `docs/plan-gli.md` (§2 Г5–Г7, §5 Этап G2), `docs/plan-global-russia-transmission.md`, `docs/tech-debt.md`
- **Декомпозиция:** **2 атомарных self-green коммита** (каждый проходит `typecheck`, `typecheck:node`, `test`, `build`, `docs:check`):
  - **`G2A`** — ускорение `projectVintageAsOf` до $\mathcal{O}(N + M)$ (`P2-G1-1`), чистое ядро ансамбля GLI по честному списку G1 (`gli-model-types.ts`, `gli-ridge.ts`, `gli-ensemble.ts`), аналитические вклады Шепли, ковариационный `GLI_t ∈ [-100, +100]`, `HAR-RV-X`, `Split Conformal [P10..P90]`, гейт «Не знаю» на срезе `post_2022`, условия отмены `invalidationRu` + тесты `GL-T12..GL-T17` и `pnpm docs:sync`;
  - **`G2B`** — серверная витрина `server/gli-forecast.ts` с vintage-aware `WeakMap`-кэшем, `GET /api/gli/forecast` (`?refresh=1`), закрытие `P2-G1-2` и `P2-G1-3` (раздельный `post_2022` `IC/HAC` и `--models` в `scripts/gli-research-report.ts`, дедупликация COT-шарниров в `server/gli-dataset.ts`) + тесты `GL-T18..GL-T20` и `pnpm docs:sync`.
- **Жёсткие инварианты:**
  - `0` новых npm-зависимостей, `0` миграций/таблиц SQLite, `0` новых секретов в `.env`, `TD-49 = 0` (`0` записей в `chart_candles_daily` / `chart_feed_meta`);
  - **честная научная дисциплина отбора G1 (`0` post-hoc подгонки):** в прогнозные уравнения ансамбля допускаются **только** факторы, прошедшие строгий гейт G1 (`beatsGoldAr === true`: `BY q ≤ 0.10 && oosRmseRatio < 0.995 && DM t < 0`), т.е. фактически **один внешний фактор `ust_slope_10y2y`** (в паре с базовыми авторегрессионными лагами `Gold-AR(1, 5, 20, 63)`). Остальные 19 кандидатов остаются в **описательном слое 6 субиндексов** и не засоряют регрессию шумом;
  - **основное окно валидации и допуска сигнала — строго `post_2022` (`>= 2022-03-01`)** без российской цензуры простоя МосБиржи весны 2022 г.;
  - **строгий каузальный буфер исполнения `labelSpan = h + 1`** на всех шагах (`Purged Walk-Forward`, inner CV, `annotateCausal`, `dieboldMarianoT`, неперекрывающийся `netReturnAnn`);
  - **контракт рестарта EWMA суверенной премии:** после любого `null`-разрыва счётчик прогрева `ewmaStreakBars` сбрасывается в `0`; флаг `warmupComplete = ewmaStreakBars >= 63`;
  - каждый файл **`< 300` строк**, каждая функция **`< 80` строк**, `0` `as any` / `@ts-ignore` / `@ts-expect-error` / `alert()` / `v-html` / тихих `.catch(() => {})`;
  - **строгий EN+RU regex-замок нейтрального тона (`GLI_TONE_BANNED_RE`)** на всех новых строках, статусах, причинах гейта и шаблонах `invalidationRu`;
  - **anti-scope (`+0` строк):** `server/server.ts` (`280/300`), **`src/shared/__tests__/gli-core.test.ts` (`299/300` — watch-list!)**, `src/shared/rmli-ridge.ts`, `src/shared/rmli-calibration.ts`, `src/shared/rmli-stats.ts`, все `.vue` и `.css` (UI — Этап G3).

---

## 0. Шаг 0 кодера (обязательно ДО первой правки)

1. Сверить `git log -5 --oneline` (ожидается `683b139` или коммит этого ТЗ поверх него) и `git status --short`. Никакого `git add -A` / `git add .` — индексировать строго свои файлы поимённо.
2. Сверить размеры затрагиваемых существующих файлов (`wc -l`):
   - `src/shared/rmli-transforms.ts` (`187`), `src/shared/gli-types.ts` (`181`), `src/shared/gli-factors.ts` (`263`);
   - `server/gli-dataset.ts` (`248`), `server/gli-routes.ts` (`57`), `server/rmli-routes.ts` (`211`), `scripts/gli-research-report.ts` (`208`);
   - убедиться, что `src/shared/__tests__/gli-core.test.ts` (`299/300`) **не затрагивается** (новые тесты класть в `src/shared/__tests__/gli-models.test.ts`).
3. **Правило переиспользования (`AGENTS.md §6.7`):** переиспользовать `choleskySolve` и `quantile` из `./portfolio-matrix`, `computeConformalInterval`, `computeCalibratedProbUp` и `annotateCausal` из `./rmli-calibration`, `dieboldMarianoT` из `./rmli-incremental`, `buildPurgedWalkForwardSplits` и `computeHacRegressionStat` из `./rmli-stats`, `evaluateGoldChannelHurdles` и `computeGoldExecutionTargets` из `./gli-bench` — без копипасты.

---

## 1. 🏗 Архитектурный разбор, находки аудита G1 & Blast Radius

### 1.1. Эмпирический итог G1 на живой `data/invest.db` и архитектура G2

1. **Факт G1 (160 пар `20 кандидатов × 4 горизонта × 2 режима`):**
   - Строгий гейт превосходства над `Gold-AR(1,5,20,63)` (`BY q ≤ 0.10 && oosRmseRatio < 0.995 && DM t < 0`) прошёл ровно **1 внешний фактор — `ust_slope_10y2y`** (`fred_dgs10 − fred_dgs2`, контур `macro_long`) в режиме **`post_2022`**:
     - `h = 5`: `RMSE ratio = 0.990`, `DM t = −3.66`, `BY q = 0.009`;
     - `h = 20`: `RMSE ratio = 0.972`, `DM t = −3.58`, `BY q = 0.012`;
     - *(на `h = 63` `post_2022`: `RMSE ratio = 0.951`, `DM t = −2.57`; на `h = 1` `post_2022`: `DM t = −3.65, BY q = 0.010`, но `RMSE ratio = 0.996 > 0.995`).*
   - При подаче всех 20 неотфильтрованных кандидатов в контуры `market_short` и `intermarket_mid` шум размывает Ridge (`BSS < 0`, `DM vs Gold-AR > 0`). При подаче строго допущенного списка (`Gold-AR(4) + ust_slope_10y2y`) с полупериодом затухания 5-летнего цикла ФРС (`GLI_HALF_LIFE_DAYS = 1260`) на живой БД достигаются:
     - `h = 5`: `DM t = −3.42`, каузальный **`BSS = +1.88% > 0`**, `NetAnn = +10.6%/год`, `cov80 = 77.3%`;
     - `h = 20`: `DM t = −3.21`, каузальный **`BSS = +2.43% > 0`**, `NetAnn = +6.5%/год`, `cov80 = 77.0%`;
     - `h = 63`: `DM t = −2.47`, каузальный **`BSS = +1.19% > 0`**, `NetAnn = +11.3%/год`, `cov80 = 71.8%`.
2. **Честная 3-контурная декомпозиция G2:**
   - Декларативный реестр допуска `GLI_ADMITTED_EXOGENOUS_BY_CONTOUR`:
     - `market_short` (основной горизонт `5` дн.): `[]` → направленный статус честно возвращает `neutral_abstain` с причиной `"no_admitted_exogenous"`, а **волатильностный контур `HAR-RV-X`** (`r = 0.698` на `5д`, `0.676` на `20д`) работает в боевом режиме;
     - `intermarket_mid` (основной горизонт `20` дн.): `[]` → направленный статус честно возвращает `neutral_abstain` (`"no_admitted_exogenous"`), при этом описательные субиндексы (`dollar_pressure`, `positioning_cot`, `risk_vol_regime`, `physical_sovereign`) рассчитываются и отдаются для мониторинга;
     - `macro_long` (основной горизонт `20` дн., макро-якорь `63` дн.): `["ust_slope_10y2y"]` → обучает `Gold-AR(4) + ust_slope_10y2y` и проходит полный 4-условный OOS-гейт `post_2022`.
   - Горизонтная витрина `horizons: Record<GliHorizonDays, GliHorizonForecast>` (`1, 5, 20, 63` дн.) использует единый допущенный пул `GLI_ADMITTED_CANDIDATES = ["ust_slope_10y2y"]` поверх `Gold-AR(4)` (чтобы не потерять подтверждённый в G1 сигнал `ust_slope_10y2y` на `h = 5` и `h = 20`) + блок волатильности `HAR-RV-X` + пороги окупаемости 4 каналов (`Биржа / БПИФ / ОМС / Слитки`).

### 1.2. Три P2-хвоста аудита G1, закрываемые в G2

1. **`P2-G1-1` (причина 6-минутного CLI и ~10-секундной синхронной блокировки `GET /api/gli/dataset-status`):**
   - `projectVintageAsOf` в `src/shared/rmli-transforms.ts` на каждой из `5274` дат оси золота линейно сканировал все `5005` дневных строк FRED ($\mathcal{O}(|axis|\cdot|obs|) \approx 317$ млн строковых операций = `9.8 с` в event-loop), а `gli-research-report.ts` пересчитывал `computeCausalRobustZ` внутри цикла `20 × 4` (`400` вызовов вместо `24`).
   - **Исправление:** монотонный двухкурсорный проход в `projectVintageAsOf` при неубывающей оси `axisDates` ($\mathcal{O}(N + M)$, `< 20 мс` вместо `9.8 с`, побитово идентичный результат) + однократный предрасчёт стандартизованных колонок + `WeakMap`-кэш в `server/gli-forecast.ts`.
2. **`P2-G1-2` (`IC / HAC t` в `scripts/gli-research-report.ts:62–68` и `db.close()` при `--sync`):**
   - Однофакторный `computeHacRegressionStat` считался один раз по полной истории `2007–2026` и записывался также в строки `post_2022` (маскируя `post_2022` `IC = −0.197` у `dxy_mom_20d` и `+0.207` у `cot_mm_index`); в ветке `--sync` не закрывался `db`.
3. **`P2-G1-3` (дублирование `cotStochasticIndex` и `hinge` в `server/gli-dataset.ts:96–119`):**
   - Выделить чистый хелпер `computeCotCrowdingFromNetPctOi(netPctOi)` в `src/shared/gli-factors.ts` и переиспользовать его в `computeCotCrowding` и `server/gli-dataset.ts` (разгрузка `gli-dataset.ts` `248 → ~225` строк).

### 1.3. Карта файлов и бюджеты строк (`AGENTS.md §6.1`: строго `< 300` строк/файл, `< 80` строк/функция)

| Коммит | Путь файла | Было (`683b139`) | Бюджет (макс.) | Назначение |
|---|---|---:|---:|---|
| **G2A** | `src/shared/rmli-transforms.ts` | `187` | `≤ 220` | `P2-G1-1`: $\mathcal{O}(N + M)$ двухкурсорный проход в `projectVintageAsOf` для монотонной оси `axisDates` (фолбэк на старый скан при несортированной оси) |
| **G2A** | `src/shared/gli-types.ts` | `181` | `≤ 196` | Непрерывный резолвер зоны `resolveGliZone(score, abstained)` без дробных щелей `(20, 21)` / `(59, 60)` |
| **G2A** | `src/shared/gli-factors.ts` | `263` | `≤ 278` | Экспорт `computeCotCrowdingFromNetPctOi` (`P2-G1-3`) + счётчик непрерывного прогрева `computeNonNullStreak` для контракта рестарта EWMA |
| **G2A** | `src/shared/gli-model-types.ts` (**NEW**) | — | `≤ 195` | Константы и контракты G2: `GLI_ADMITTED_CANDIDATES`, `GLI_ADMITTED_EXOGENOUS_BY_CONTOUR`, `GliOosMetrics`, `GliShapleyDriver`, `GliVolatilityForecast`, `GliContourSummary`, `GliHorizonForecast`, `GliForecastPayload`, нейтральные словари для `GLI_TONE_BANNED_RE` |
| **G2A** | `src/shared/gli-ridge.ts` (**NEW**) | — | `≤ 215` | `Time-Decayed Ridge` для золота (`GLI_HALF_LIFE_DAYS = 1260`, **без** цензуры MOEX 2022, `labelSpan = h + 1`), inner Purged CV выбор `alpha`, аналитические вклады Шепли $\phi_{j,t}$ |
| **G2A** | `src/shared/gli-ensemble.ts` (**NEW**) | — | `≤ 275` | Описательные 6 субиндексов + прогрев EWMA суверенной премии, Purged WF против `Gold-AR(4)` на `post_2022`, 3 контура + ковариационный `GLI_t ∈ [-100,+100]`, `HAR-RV-X`, `Split Conformal`, гейт «Не знаю» и `invalidationRu` |
| **G2A** | `src/shared/__tests__/gli-models.test.ts` (**NEW**) | — | `≤ 285` | Golden-кейсы `GL-T12..GL-T17` (`0` сети, детерминированный `mulberry32`) |
| **G2A** | `AGENTS.md`, `README.md`, `docs/project-state.md` | авто | авто | `pnpm docs:sync` (снимок `G2A` обязан проходить `pnpm docs:check`) |
| **G2B** | `server/gli-dataset.ts` | `248` | `≤ 238` | `P2-G1-3`: замена локальных `cotStochasticIndex`/`hinge` на `computeCotCrowdingFromNetPctOi` |
| **G2B** | `server/gli-forecast.ts` (**NEW**) | — | `≤ 190` | `buildGliForecastPayload(db)` (`0` HTTP, `TD-49 = 0`) + `WeakMap`-кэш (`TTL = 5 мин`, ключ по оси `xauusd` и винтажам) + `clearGliForecastCache(db)` |
| **G2B** | `server/gli-routes.ts` | `57` | `≤ 95` | `GET /api/gli/forecast` (`no-store`, `?refresh=1\|true`) + сброс кэша после `refreshGliVintages` |
| **G2B** | `server/rmli-routes.ts` | `211` | `≤ 216` | Вызов `clearGliForecastCache(database)` после `POST /api/rmli/vintage` (ручной импорт винтажей золота мгновенно инвалидирует кэш GLI) |
| **G2B** | `scripts/gli-research-report.ts` | `208` | `≤ 265` | `P2-G1-2` (раздельный `post_2022` `IC/HAC`, предрасчёт Z-колонок, `db.close()` в `--sync`) + режим `--models` |
| **G2B** | `server/__tests__/gli-forecast.test.ts` (**NEW**) | — | `≤ 235` | Golden-кейсы `GL-T18..GL-T20` на `:memory:` SQLite |
| **G2B** | `AGENTS.md`, `README.md`, `docs/project-state.md` | авто | авто | `pnpm docs:sync` (маршруты `70 → 71`, тест-файлы `204 → 206`) |

---

## 2. 📋 Детальное ТЗ — Коммит G2A (Ускорение винтажей + чистое ядро ансамбля GLI)

**Сообщение коммита:** `feat(gli): G2A O(N+M) vintage projection, post-2022 3-contour ensemble, Shapley attributions, HAR-RV-X and abstain gate`

### 2.1. Ускорение `projectVintageAsOf` без изменения семантики (`src/shared/rmli-transforms.ts`, `≤ 220` строк)

1. Проверить монотонность `axisDates`: `isNonDecreasingDates(axisDates)` (линейная проверка `axisDates[i - 1] <= axisDates[i]`). Если `false` — выполнить существующий вложенный цикл (100% обратная совместимость на любых нестандартных входах).
2. Для монотонной `axisDates` (основной путь RMLI и GLI):
   - Отфильтровать наблюдения с конечным `value !== null && Number.isFinite(value)` и вычислить для каждого ключ момента видимости:
     - в режиме `"strictly_prior_day"`: минимальная дата `tradeDate`, на которой запись видна, — это день строго после `availDay = obs.availableAt.slice(0, 10)`, т.е. условие `availDay < tradeDate`;
     - в режиме `"close_same_day"`: условие `hasTime ? obs.availableAt <= tradeDate + CLOSE_CUTOFF_TIME : availDay <= tradeDate`.
   - Поскольку оба предиката `isVisibleAt(obs, cutoffIso, cutoffMode)` **монотонно переходят из `false` в `true`** при росте `tradeDate`, отсортировать валидные наблюдения по ключу момента видимости по возрастанию (для `"strictly_prior_day"` — по `availDay ASC`; для `"close_same_day"` — по нормализованному ключу видимости `(hasTime ? obs.availableAt : availDay + "T00:00:00") ASC`).
   - Двигая один указатель `cursor` вперёд пока `isVisibleAt(sortedByVis[cursor], cutoffIso, cutoffMode) === true`, поддерживать лучший видимый факт `bestObs` по прежнему правилу приоритета: `obs.obsDate > bestObs.obsDate || (obs.obsDate === bestObs.obsDate && obs.revisionSeq >= bestObs.revisionSeq)`.
   - Проверить `diffCalendarDays(tradeDate, basisDate) > maxValidAgeDays → null`, иначе `bestObs.value`.
   - **Инвариант `GL-T12`:** на случайной сетке винтажей с ревизиями, внутридневными `T18:50`/`T21:00` метками и пропусками выход быстрого пути обязан **поэлементно совпадать** с эталонным полным сканом!

### 2.2. Непрерывный резолвер зоны и контракт прогрева EWMA (`src/shared/gli-types.ts`, `src/shared/gli-factors.ts`)

1. В `src/shared/gli-types.ts`:
   - Синхронизировать границы `GLI_ZONES` с непрерывной шкалой `[-100, +100]` (`60..100`, `20..60`, `-20..20`, `-60..-20`, `-100..-60`) и экспортировать чистую функцию `resolveGliZone(gliScore: number | null, abstained = false): GliZone`:
     - если `abstained || gliScore === null || !Number.isFinite(gliScore)` → зона `neutral_abstain`;
     - `gliScore >= 60` → `strong_support`;
     - `gliScore > 20` → `moderate_support`;
     - `gliScore <= -60` → `strong_pressure`;
     - `gliScore < -20` → `moderate_pressure`;
     - иначе (`[-20, +20]`) → `neutral_abstain`. *(Ни одно дробное значение типа `20.4` или `−59.6` не проваливается мимо зон!)*
2. В `src/shared/gli-factors.ts`:
   - Экспортировать `computeCotCrowdingFromNetPctOi(netPctOi: ReadonlyArray<number | null>)` и вызывать его внутри `computeCotCrowding` (`P2-G1-3`).
   - Экспортировать `computeNonNullStreak(values: ReadonlyArray<number | null>): number[]` — для каждого индекса `t` возвращает число подряд идущих конечных значений, заканчивающихся в `t` (`0`, если `values[t]` равен `null`). Используется для отслеживания прогрева EWMA суверенной премии после `null`-разрывов.

### 2.3. Контракты Этапа G2 (`src/shared/gli-model-types.ts`, NEW, `≤ 195` строк)

1. Именованные константы (без магических чисел):
   - **`GLI_ADMITTED_CANDIDATES: readonly GliCandidateId[] = ["ust_slope_10y2y"]`** — честный результат G1 (`beatsGoldAr === true`);
   - **`GLI_ADMITTED_EXOGENOUS_BY_CONTOUR: Readonly<Record<GliContourId, readonly GliCandidateId[]>>`**:
     `{ market_short: [], intermarket_mid: [], macro_long: ["ust_slope_10y2y"] }`;
   - **`GLI_CONTOUR_PRIMARY_HORIZON: Readonly<Record<GliContourId, GliHorizonDays>>`**:
     `{ market_short: 5, intermarket_mid: 20, macro_long: 20 }`;
   - `GLI_HALF_LIFE_DAYS = 1260` (5 торговых лет — полный цикл ставки ФРС и кривой UST, согласовано с 5Y-окном макро-рацио);
   - `GLI_RIDGE_ALPHA_GRID = [0.02, 0.10, 0.50, 2.0] as const`, `GLI_FALLBACK_ALPHA = 0.25`;
   - `GLI_MIN_TRAIN_ROWS = 180`, `GLI_MIN_OOS_POST2022 = 120`;
   - `GLI_DM_GATE_MAX_T = -1.645` (односторонний $p < 0.05$ победы над `Gold-AR(4)` на срезе `post_2022`);
   - `GLI_EXCHANGE_HURDLE_LOG = 0.001` (`0.10%` биржевой round-trip `GLDRUB_TOM` / спот для базового гейта издержек);
   - `GLI_ABSTAIN_PROB_BAND = 0.04` (нейтральная полоса вероятности `46%..54%`), `GLI_ABSTAIN_SE_MULT = 0.5`;
   - `GLI_TANH_DIVISOR = 1.6` ($\operatorname{GLI}_t = 100 \cdot \tanh(z_{\text{ens},t} / 1.6)$);
   - `GLI_SOVEREIGN_WARMUP_BARS = 63` (1 полупериод EWMA суверенной премии после `null`-разрыва);
   - `GLI_VOL_COMPRESSION_RATIO = 0.80`, `GLI_VOL_EXPANSION_RATIO = 1.25`.
2. Строго нейтральные статусы и причины отказа (все русские подписи экспортировать в `GLI_G2_UI_STRINGS_FOR_AUDIT` под замок `GLI_TONE_BANNED_RE`):
   - `GliDirectionalStatus = "above_baseline" | "below_baseline" | "neutral_abstain"`;
   - `GliAbstainReason = "no_admitted_exogenous" | "insufficient_features" | "insufficient_oos" | "oos_gate_failed" | "prob_band" | "below_cost_hurdle"`;
   - `GliVolRegimeId = "compression" | "normal" | "expansion"`.
3. Ключевые интерфейсы ответа `GET /api/gli/forecast` (`GliForecastPayload`):
   - `asOf: string` (последняя дата бара `xauusd`), `lastCloseUsd: number | null`, `generatedAt: string`;
   - `ensemble: { gliScore: number | null; zoneId: GliZoneId; zoneLabelRu: string; activeContourCount: number; totalContourCount: 3; covarianceNormFactor: number | null }`;
   - `descriptiveState: { subindices: Record<GliSubindexId, number | null>; sovereignPremium: { zScore: number | null; ewmaStreakBars: number; warmupComplete: boolean } }`;
   - `contours: Record<GliContourId, GliContourSummary>` (`contour`, `labelRu`, `primaryHorizonDays`, `admittedExogenousIds`, `status`, `abstainReasons`, `pointLog`, `probUp`, `standardizedSignal`, `oosPost2022: GliOosMetrics`, `topDrivers: GliShapleyDriver[]`);
   - `horizons: Record<GliHorizonDays, GliHorizonForecast>` (`horizonDays`, `status`, `abstainReasons`, `pointLog`, `p10Log`, `p50Log`, `p90Log`, `probUp`, `seOosLog`, `expectedMovePct`, `channelCovers: Record<MetalsChannelId, boolean>`, `volatility: GliVolatilityForecast`, `topDrivers: GliShapleyDriver[]`, `invalidationRu: string`, `oosPost2022: GliOosMetrics`, `oosFull: GliOosMetrics`, `selectedAlpha: number | null`);
   - `datasetSummary: { goldBarsCount: number; availableCandidates: number; totalCandidates: 20; vintagesSynced: boolean; admittedCandidates: readonly GliCandidateId[] }`;
   - `disclaimer: string`.

### 2.4. Взвешенная Ridge-регрессия золота и точные вклады Шепли (`src/shared/gli-ridge.ts`, NEW, `≤ 215` строк)

1. **`fitGliTimeDecayedRidge`:**
   - В отличие от `rmli-ridge.ts`, **НЕ цензурирует весну 2022 г.** (мировой рынок золота не закрывался) и использует **`labelSpan = horizonDays + 1`** (буфер исполнения `open[t+1] → close[t+1+h]`).
   - Вход: `arCols` (4 стандартизованных лага `Gold-AR`: `1, 5, 20, 63`), `exogenousCols` (допущенные внешние стандартизованные признаки, например `["ust_slope_10y2y"]`), `y`, `trainIndices`, `horizonDays`, `anchorIndex`, `alpha`, `halfLifeDays = GLI_HALF_LIFE_DAYS`.
   - Полные наблюдения (`complete-case`) на пересечении конечных `y[s]` и всех переданных колонок (`validRows.length >= GLI_MIN_TRAIN_ROWS`).
   - Веса экспоненциального затухания: `age = Math.max(0, anchorIndex - (horizonDays + 1) - s)`, `w_i = 2^(-age / halfLifeDays) / sumW`.
   - Центрирование `meanY`, `meanX[j]` (свободный член `intercept` **не штрафуется**), решение `(X_c^T W X_c + alpha I) beta = X_c^T W y_c` через `choleskySolve` из `./portfolio-matrix`.
2. **`selectGliAlphaPurged`:**
   - Внутренний сплит `trainIndices`: последние `25%` → `innerVal`, `innerTrain = trainIndices.filter(s => s <= innerVal[0] - (horizonDays + 1))` (**строгий `purge = h + 1`**!).
   - Перебор `GLI_RIDGE_ALPHA_GRID = [0.02, 0.10, 0.50, 2.0]` (при равенстве MSE — больший `alpha`; при нехватке строк — `GLI_FALLBACK_ALPHA`).
3. **Аналитические вклады Шепли (`predictGliRidgeWithShapley`):**
   - Для каждой колонки $j$: точный линейный вклад Шепли относительно взвешенного обучающего среднего:
     $$\phi_{j,t} = \hat{\beta}_j \cdot \left(z_{j,t} - \bar{z}_{j,w}\right)$$
   - Проверить тождество аддитивности: $\hat{y}_t \equiv \bar{y}_w + \sum_j \phi_{j,t}$.
   - Сгруппировать 4 собственных лага золота в сводный драйвер `factorId = "gold_ar_momentum"` (`labelRu = "Собственный импульс золота AR(1/5/20/63)"`, сумма $\phi_{\text{AR}}$), а внешние факторы — по их `candidateId` (`"ust_slope_10y2y"` и др.); отсортировать по `|shapleyLog| DESC`.

### 2.5. Сборка ансамбля, `HAR-RV-X`, `post_2022` OOS-гейт и `invalidationRu` (`src/shared/gli-ensemble.ts`, NEW, `≤ 275` строк)

1. **Описательное состояние (`computeGliDescriptiveState`):**
   - По 20 стандартизованным кандидатам с учётом `spec.polarity` вычислить средние значения 6 субиндексов в `liveIndex`.
   - По сырому остатку суверенной премии (до Z-нормировки или по `sovereign_prem_z`) вычислить `ewmaStreakBars = computeNonNullStreak(sovereignPremZ)[liveIndex] ?? 0` и `warmupComplete = ewmaStreakBars >= GLI_SOVEREIGN_WARMUP_BARS` (`63`). Если `!warmupComplete`, `sovereign_prem_z` исключается из среднего субиндекса `physical_sovereign` (защита от всплеска неразогретой EWMA после `null`-разрыва).
2. **Парный Purged Walk-Forward против `Gold-AR(4)` (`evaluateGliModelVsGoldAr`):**
   - Фолды: `buildPurgedWalkForwardSplits({ totalObs, horizonDays: h + 1, minTrainObs: 252, stepObs: 63 })`.
   - На каждом фолде на одних и тех же `trainIndices` обучаются:
     - `Model 0`: `Gold-AR(4)` (с тем же `halfLifeDays` и подобранным/фиксированным `alpha0`);
     - `Model 1`: `Gold-AR(4) + exogenousCols` (`alpha1 = selectGliAlphaPurged(...)`).
   - Собрать парные OOS-предсказания `(pred0_t, pred1_t, y_t)` и прогнать `annotateCausal(points1, h + 1)` из `./rmli-calibration` (**строго каузальные `pCal`, `pClimatology` и `covered` только по завершённым точкам `s + h + 1 <= t`!**).
   - На срезах `oosFull` и **`oosPost2022` (`axisDates[t] >= GLI_POST_2022_START`)** вычислить `GliOosMetrics`:
     - `oosCount`, `effectiveN`, `oosRmseAr`, `oosRmseModel`, `oosRmseRatio`, `dmTStatVsAr`, `dmPValueOneSided` (`dieboldMarianoT(d, h + 1)` по $d_t = e_{1,t}^2 - e_{0,t}^2$);
     - `brierModel`, `brierClimatology`, `brierSkillScore`, `directionalHitRate`, `conformalCoverage80`;
     - `netReturnAnn`: неперекрывающийся шаг `h + 1`, long-only (`pos = yhat > GLI_EXCHANGE_HURDLE_LOG ? 1 : 0`), комиссия круга `GLI_EXCHANGE_HURDLE_LOG` (`0.001`), аннуализация `(252 / h) * mean(stepNet)`.
   - **Четырёхусловный гейт допуска `gatePassed` (строго по `oosPost2022`!):**
     `exogenousCols.length > 0 && oosCount >= GLI_MIN_OOS_POST2022 && oosRmseRatio < 1 && dmTStatVsAr <= GLI_DM_GATE_MAX_T && brierSkillScore > 0 && netReturnAnn > 0`.
3. **Волатильность `HAR-RV-X` (`buildGliVolatilityForecast`):**
   - Базовый прогноз из `computeGoldHarVolatility`: `annualVolHar = computeHarAnnualForecast(v1, v5, v20)`.
   - При наличии конечных `vix_level` / `ust10_vol20_move_proxy` оценить каузальную неотрицательную поправку `HAR-RV-X` на тренировочном окне; если её OOS MAE на `post_2022` строго меньше MAE чистой `HAR-RV`, использовать `HAR-RV-X`, иначе — чистую `HAR-RV` (`modelUsed: "har_rv" | "har_rv_x"` — гарантия неотрицательного прироста!).
   - Вернуть `{ modelUsed, annualVolForecast, horizonVolLog, atr15LogThreshold: 1.5 * v20 * Math.sqrt(h / 252), bigMoveProb, ratio5to20: v5 / v20, regime: volRegime, regimeLabelRu }`.
4. **3 контура и ковариационно-нормированный `GLI_t ∈ [-100, +100]`:**
   - Если у контура `admittedExogenousIds.length === 0` (`market_short`, `intermarket_mid`), он мгновенно (без лишнего WF-прогона) получает `status: "neutral_abstain"`, `abstainReasons: ["no_admitted_exogenous"]`, `gatePassed: false`.
   - Для контуров с `admittedExogenousIds.length > 0` и `oosPost2022.gatePassed === true` (`macro_long`): нормировать живой прогноз $\hat{y}_{c,\text{live}}$ на OOS-масштаб предсказаний `post_2022` ($u_c = \hat{y}_{c,\text{live}} / \max(\operatorname{sd}(\hat{y}_{c,\text{post22}}), 10^{-6})$); при $M \ge 1$ активных контурах учесть эмпирическую корреляционную матрицу $\hat{R}$ завершённых `post_2022` предсказаний:
     $$z_{\text{ens}} = \frac{\frac{1}{M}\sum_{c=1}^{M} u_c}{\sqrt{\max\!\left(\frac{1}{M^2}\sum_{c,c'} \hat{R}_{c,c'},\, 10^{-6}\right)}}, \qquad \operatorname{GLI}_t = \operatorname{round}_{0.1}\!\left(100 \cdot \tanh\!\left(\frac{z_{\text{ens}}}{1.6}\right)\right)$$
   - При $M = 0$ → `gliScore = null`, `zoneId = "neutral_abstain"`.
5. **Гейт «Не знаю» на горизонте и условие отмены `invalidationRu`:**
   - Собрать `abstainReasons`:
     - `admittedCols.length === 0` → `"no_admitted_exogenous"`;
     - нехватка конечных признаков в `liveIndex` (после отката якоря `≤ 5` торг. дней) → `"insufficient_features"`;
     - `oosPost2022.oosCount < GLI_MIN_OOS_POST2022` → `"insufficient_oos"`;
     - `!oosPost2022.gatePassed` → `"oos_gate_failed"`;
     - `Math.abs(probUp - 0.5) < GLI_ABSTAIN_PROB_BAND` → `"prob_band"`;
     - `interval === null || Math.abs(pointLog) <= GLI_EXCHANGE_HURDLE_LOG + GLI_ABSTAIN_SE_MULT * interval.seOos` → `"below_cost_hurdle"`.
   - `status = abstainReasons.length > 0 ? "neutral_abstain" : (pointLog > 0 ? "above_baseline" : "below_baseline")`.
   - `expectedMovePct = Math.abs(Math.exp(pointLog) - 1) * 100`, `channelCovers = evaluateGoldChannelHurdles(expectedMovePct)`.
   - `invalidationRu`: детерминированный нейтральный текст с ценовым уровнем `lastCloseUsd * Math.exp(∓atr15LogThreshold)` (округление до `1 $`) и названием ведущего внешнего драйвера (проверить `GLI_TONE_BANNED_RE.test(invalidationRu) === false`!).

---

## 3. 📋 Детальное ТЗ — Коммит G2B (Кэшированный `/api/gli/forecast`, фикс P2 G1 и CLI `--models`)

**Сообщение коммита:** `feat(gli): G2B vintage-cached /api/gli/forecast endpoint, post-2022 CLI IC slice and --models report`

### 3.1. Серверная сборка и `WeakMap`-кэш (`server/gli-forecast.ts`, NEW, `≤ 190` строк)

1. `buildGliForecastPayload(db: Database.Database): GliForecastPayload`:
   - Строго локальное чтение SQLite (`0` HTTP, `TD-49 = 0`).
   - Ключ кэша (`WeakMap<Database.Database, CachedGliForecast>`, `TTL = 5 * 60_000` мс):
     `${lastGoldDate}:${axis.length}:${gliVintageCount}:${maxGliAvailableAt}` (где `gliVintageCount` и `maxGliAvailableAt` читаются одним быстрым `SELECT COUNT(*), MAX(available_at) FROM macro_vintage_obs`).
   - При промахе кэша:
     - прочитать `axis = readGoldAxis(db)` и `rawFeatures = buildGliCandidateFeatures(db, axis)`;
     - **вычислить `computeCausalRobustZ` ровно 1 раз** для 4 лагов `Gold-AR` и допущенных признаков (а для остальных 19 описательных кандидатов — либо 1 раз на промах кэша, либо локальное окно `504` точек вокруг `liveIndex` для `descriptiveState`, что сокращает холодный расчёт с ~25 с до **`< 1.5 с`**!);
     - собрать `GliForecastPayload`, сохранить в `WeakMap` и вернуть.
   - На пустой БД (`axis.length === 0`) или пустой `macro_vintage_obs` не бросать исключение: вернуть `HTTP 200` с `gliScore: null`, `zoneId: "neutral_abstain"`, всеми контурами и горизонтами в `"neutral_abstain"` и `0` `NaN`/`Infinity`.
2. Экспортировать `clearGliForecastCache(db: Database.Database): void`.

### 3.2. Маршруты и инвалидация кэша (`server/gli-routes.ts`, `server/rmli-routes.ts`, `server/gli-dataset.ts`)

1. В `server/gli-dataset.ts`: заменить локальные `cotStochasticIndex` и `hinge` на `computeCotCrowdingFromNetPctOi` из `../src/shared/gli-factors` (`P2-G1-3`, размер файла `≤ 238` строк).
2. В `server/gli-routes.ts` (`≤ 95` строк):
   - Добавить публичный read-only маршрут `GET /api/gli/forecast`:
     - `res.setHeader("Cache-Control", "no-store")`;
     - при `req.query.refresh === "1" || req.query.refresh === "true"` вызывать `clearGliForecastCache(database)`;
     - возвращать `200` с `buildGliForecastPayload(database)`; при ошибке — `console.error` + `500 { error: "gli_forecast_error" }`.
   - В `POST /api/gli/sync-vintages` сразу после `refreshGliVintages` вызывать `clearGliForecastCache(database)`.
3. В `server/rmli-routes.ts` (`+2` строки, `≤ 216` строк):
   - После `upsertVintageBatch` в `POST /api/rmli/vintage` дополнительно вызывать `clearGliForecastCache(database)` (ручной seed `wgc_cb_tonnes` / `gld_holdings_tonnes` / `sge_premium_usd` сразу сбрасывает кэш GLI).

### 3.3. Доработка `scripts/gli-research-report.ts` (`≤ 265` строк)

1. **`P2-G1-2`:**
   - В `buildRankingRows`: считать `computeHacRegressionStat` раздельно для `regime === "full"` (вся ось) и `regime === "post_2022"` (срез `axisDates[t] >= GLI_POST_2022_START`), чтобы `IC` и `HAC t` в Таблице 1 отражали фактический срез строки.
   - В `main()`: гарантировать `db.close()` также в ветке `--sync` (через `.finally(() => db.close())`).
2. **Флаг `--models` (`npx tsx scripts/gli-research-report.ts --models`):**
   - Вызывает `buildGliForecastPayload(db)` и печатает 3 компактные markdown-таблицы:
     - Сводка ансамбля (`asOf`, `XAU/USD`, `GLI_t`, зона, суверенная премия `z / streak / warmup`, 6 субиндексов);
     - 3 контура (`market_short`, `intermarket_mid`, `macro_long`: допущенные факторы, статус, `post_2022` `DM t`, `RMSE ratio`, `BSS`, `NetAnn%`, `gate`);
     - 4 горизонта (`1, 5, 20, 63` дн.: `status`, `point%`, `[P10..P90]%`, `P(>0)`, `HAR vol%`, `P(|Δ|>1.5·ATR)`, окупаемость `Биржа/БПИФ/ОМС/Слитки`, топ-драйверы Шепли, `invalidationRu`).

---

## 4. 🛡 Граничные случаи & Защита архитектуры

- **Единый буфер исполнения `labelSpan = h + 1`:** таргет золота в индексе `s` использует `close[s + 1 + h]`. Если в `annotateCausal`, `selectGliAlphaPurged` или `liveTrain` передать `h` вместо `h + 1`, возникнет 1-дневная утечка закрытия `close[t]`. Везде передавать строго `h + 1` (проверяется `GL-T15`).
- **Защита от шума недопущенных кандидатов:** `market_short` и `intermarket_mid` имеют `admittedExogenous = []` по факту G1 и обязаны возвращать `"no_admitted_exogenous"` без подмешивания непрошедших кандидатов; при этом архитектура параметризована списком `admittedExogenous`, что позволяет тестировать многоконтурную ковариационную агрегацию в `GL-T14` без хардкода под один контур.
- **Рестарт EWMA суверенной премии на `null`-разрыве:** первые `62` бара после пропуска `TIPS` или `DXY` имеют `warmupComplete === false` и не входят в среднее субиндекса `physical_sovereign` (`GL-T16`).
- **Производительность холодного старта:** для 19 кандидатов, которые нужны только в `descriptiveState` в точке `liveIndex`, достаточно вычислить `computeCausalRobustZ` на хвосте `slice(Math.max(0, liveIndex - 504), liveIndex + 1)` (`505` точек вместо `5274` — ускорение ещё в `10×` без малейшего отличия значения в `liveIndex`!).

---

## 5. 🧪 Проверочные golden-кейсы (обязательны в `vitest`, `0` живой сети)

| ID | Файл теста | Что проверяет | Входные данные → Ожидаемый результат |
|---|---|---|---|
| **GL-T12** | `gli-models.test.ts` | Побитовая эквивалентность $\mathcal{O}(N+M)$ `projectVintageAsOf` (`P2-G1-1`) | 400 дат оси + 150 винтажей с ревизиями `revisionSeq 0..2`, дневными и timestamp `T18:50/T21:00` метками и окнами протухания → выход совпадает с эталонным полным сканом в обеих модах (`strictly_prior_day`, `close_same_day`) на 100% точек |
| **GL-T13** | `gli-models.test.ts` | Тождество аддитивности Шепли и `Time-Decayed Ridge` без цензуры 2022 | На синтетике с датами `2022-03-01..2022-05-31` точки весны 2022 **не** отбрасываются; сумма вкладов Шепли удовлетворяет $\left|\bar{y}_w + \sum \phi_{j,t} - \hat{y}_t\right| < 10^{-11}$ |
| **GL-T14** | `gli-models.test.ts` | Ковариационная нормировка `GLI_t ∈ [-100,+100]`, `resolveGliZone` и честный отказ пустых контуров | (а) Контуры с `admittedExogenous = []` возвращают `neutral_abstain` + `"no_admitted_exogenous"`; (б) при двух коррелированных активных контурах ($\rho = 0.8$) $|z_{\text{ens}}|$ строго меньше наивной суммы без ковариации; (в) дробные оценки `20.4`, `59.7`, `-20.3`, `-59.8` мапятся в корректные зоны без щелей |
| **GL-T15** | `gli-models.test.ts` | Инвариант `0` look-ahead при `labelSpan = h + 1` | Искажение `candles` и `ust_slope_10y2y` на `+1000` в хвосте тестового фолда не меняет `betas`, `selectedAlpha`, каузальные `pCal` и `[p10, p90]` предшествующих точек (`Δ === 0`) |
| **GL-T16** | `gli-models.test.ts` | Контракт рестарта EWMA суверенной премии + `HAR-RV-X` non-degradation | После `null`-разрыва в `TIPS` `ewmaStreakBars` сбрасывается и `warmupComplete === false` ровно `62` бара, на `63`-м → `true`; при шумовом `VIX` `buildGliVolatilityForecast` выбирает чистую `"har_rv"` без ухудшения OOS MAE |
| **GL-T17** | `gli-models.test.ts` | Все 6 триггеров «Не знаю» + EN/RU regex-замок `invalidationRu` | Каждый из 6 кодов `GliAbstainReason` переводит статус в `"neutral_abstain"`; все строки `GLI_G2_UI_STRINGS_FOR_AUDIT` и сгенерированные `invalidationRu` для всех 3 статусов дают `0` совпадений с `GLI_TONE_BANNED_RE` |
| **GL-T18** | `gli-forecast.test.ts` | `GET /api/gli/forecast` (`200`, `no-store`), структура 3 контуров и 4 горизонтов, `TD-49 = 0` | На `:memory:` БД с синтетическими `xauusd` + `fred_dgs10/dgs2` возвращает `200`, `Cache-Control: no-store`, 3 контура, 4 горизонта (`1,5,20,63`), `0` `NaN`/`Infinity`, `SELECT COUNT(*) FROM chart_candles_daily` неизменен |
| **GL-T19** | `gli-forecast.test.ts` | Инвалидация `WeakMap`-кэша при `POST /api/rmli/vintage`, `POST /api/gli/sync-vintages` и `?refresh=1` | Повторный `GET /api/gli/forecast` отдаёт кэшированный `generatedAt`; после `POST /api/rmli/vintage` (или `?refresh=1`) `vintagesSynced` и `generatedAt` обновляются мгновенно |
| **GL-T20** | `gli-forecast.test.ts` | Graceful деградация на пустой БД и без винтажей FRED/CFTC | Пустая `macro_vintage_obs` (и пустая `xauusd`) → `GET /api/gli/forecast` возвращает `200`, `vintagesSynced: false`, `gliScore: null`, `zoneId: "neutral_abstain"`, `0` исключений |

---

## 6. ✅ Definition of Done (обязательно для кодера, `AGENTS.md §9`)

- [ ] `pnpm typecheck` **и** `pnpm typecheck:node` — exit 0 (на снимке `G2A` и на `G2B`)
- [ ] `pnpm test` — все зелёные (`206` тест-файлов, включая `gli-models.test.ts` и `gli-forecast.test.ts`, кейсы `GL-T12..GL-T20`; `gli-core.test.ts` не тронут)
- [ ] `pnpm build` succeeds → `dist/` + `dist/server/server.js`
- [ ] dev-smoke: `pnpm dev` поднимает `:5173` и `:7777`; `GET /` = 200, `GET /api/gli/dataset-status` отвечает `< 200 мс`, `GET /api/gli/forecast` = 200 (`Cache-Control: no-store`, холодный старт `< 2 с`, тёплый кэш `< 5 мс`), `npx tsx scripts/gli-research-report.ts --models` отрабатывает без ошибок на живой `data/invest.db`
- [ ] `docker build .` — **не требуется** (dev-only); только по явной задаче о деплое
- [ ] вкладки «График» (`xauusd`), «Рынок» и «Драгметаллы» открываются без ошибок консоли
- [ ] `grep -rn "as any\|@ts-ignore\|@ts-expect-error" src/ server/` → 0
- [ ] секреты только из серверного `.env` (`0` новых секретов); write-маршруты защищены `requireWriteAccess`
- [ ] расчётная логика проверена ручными числовыми кейсами (`GL-T12..GL-T17`: эквивалентность проекции винтажей, аддитивность Шепли, ковариация контуров, 0 утечек `h + 1`, прогрев EWMA)
- [ ] диф минимален (`AGENTS.md §6.7`): переиспользованы `choleskySolve`/`quantile`, `annotateCausal`/`computeConformalInterval`/`computeCalibratedProbUp`, `dieboldMarianoT`; все файлы `< 300` строк, все функции `< 80` строк; anti-scope (`server/server.ts`, `gli-core.test.ts`, `.vue`/`.css`) `+0` строк
- [ ] документация синхронна: `pnpm docs:sync` выполнен в обоих коммитах, `pnpm docs:check` зелёный
- [ ] отчёт исполнителя заканчивается списком пропущенного и оставшихся рисков
