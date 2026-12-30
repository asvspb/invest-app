# ТЗ: Система RMLI — Этап R2 (Core-10 Models, Split Conformal, «Не знаю», OOS-гейт)

- **Базовый коммит (`origin/master`):** `ddddb39` (193 тест-файла / 1880 тестов, `18` таблиц SQLite, `65` API-маршрутов)
- **Роадмап:** `docs/plan-rmli.md` (§М5, §М7, §5 Этап R2)
- **Предшествующий этап:** `docs/ai/spec-rmli-stage1.md` (`e0c3b3c` + `ddddb39`)
- **Новые npm-зависимости:** **0** (используются чистый TS и `choleskySolve` / `quantile` из `src/shared/portfolio-matrix.ts`)
- **Миграции SQLite:** **0** (только чтение существующих таблиц, `0` записей в `chart_candles_daily` — `TD-49`)
- **Anti-scope (`+0` строк):** `server/server.ts` (`280/300`), `src/shared/rmli-stats.ts` (`265/300`), `src/shared/rmli-targets.ts` (`210/300`), все `src/app/*.vue` и CSS (UI — Этап R3), `docs/plan-gli.md` / `docs/ai/spec-gli-stage1.md`
- **Дробление:** **2 атомарных коммита** — `R2A` (чистое ядро + тесты `RM-T11..RM-T16a`) и `R2B` (фикс P2-хвостов витрины + серверный расчёт/API + CLI `--models` + тесты `RM-T16b..RM-T18` + `docs:sync`)

---

## 0. Шаг 0 (обязательный предпроход кодера)

1. Сверить `git log -5 --oneline` и `wc -l` затрагиваемых файлов:
   - `src/shared/rmli-types.ts` (147), `src/shared/rmli-transforms.ts` (177), `server/rmli-dataset.ts` (229), `server/rmli-routes.ts` (107), `scripts/rmli-research-report.ts` (186).
2. Проверить точные экспорты `choleskySolve` и `quantile` в `src/shared/portfolio-matrix.ts` (переиспользовать, не дублировать — `AGENTS.md §6.7`).
3. Не использовать `git add -A` / `git add .` — в дереве лежат untracked файлы GLI; добавлять строго свои файлы поимённо.

---

## 1. 🏗 Архитектурный разбор & Blast Radius

### 1.1. Что закрывает R2
1. **Остаточные P2-хвосты ревью R1 (`e0c3b3c`):**
   - **P2-1 (лимит тела `POST /api/rmli/vintage`):** `app.use(express.json())` смонтирован глобально в `server/server.ts:52` с дефолтом `100 KB`; локальный `express.json({ limit })` на маршруте не сработает (глобальный парсер отбросит `413` раньше), а поднимать глобальный лимит на 65 маршрутов и трогать `server/server.ts` (`280/300`) нежелательно. **Решение:** снизить `MAX_VINTAGE_BATCH` в `server/rmli-routes.ts` с `2000` до честных **`400`** (~65–75 KB JSON, гарантированно `< 100 KB`; весь seed 4 месячных рядов за 2018–2026 помещается в 1–2 чанка).
   - **P2-3 (`urals_rub`):** дефолт **(б)** — рублёвая бочка `urals_usd × USDRUB.CBR` (`strictly_prior_day` на обоих рядах, fallback `readCbrFxMap(db, "USD")` при пропусках `USDRUB.CBR`), с 1-строчным переключением на `(а)` при соответствующем решении владельца.
   - **P2-4 (гигиена витрины и CLI):** (a) опциональный `maxValidAgeDays` в `projectDailyAsOf`; (b) календарный `strictly_prior_day` в `buildGoldRubShifted` (подхватывает выходной/праздничный фиксинг ЦБ); (c) приоритет `corp_gspread_pp` из `macro_vintage_obs` перед прокси `TD-73`; (d) кэширование сырых/трансформированных рядов в `scripts/rmli-research-report.ts`.
2. **Уровень 1 — Вектор макросостояния $\mathbf{F}_t$ и индекс $RMLI_t \in [-100, +100]$** (`src/shared/rmli-macro-state.ts`).
3. **Уровень 2 — Time-Decayed Ridge Regression ($H_{\text{half}} = 504$, цензура 2022, inner purged CV)** (`src/shared/rmli-ridge.ts`).
4. **Split Conformal `[P10..P90]`, байесовская $P(y > 0)$, гейт «Не знаю» и строгий OOS-гейт `post-2022`** (`src/shared/rmli-calibration.ts`).
5. **Read-only эндпоинт `GET /api/rmli/forecast`** (`server/rmli-forecast.ts`, `server/rmli-routes.ts`) с авто-инвалидацией кэша при `POST /api/rmli/vintage` и флаг `--models` в `scripts/rmli-research-report.ts`.

### 1.2. Карта файлов и бюджеты (`AGENTS.md §6.1`: строго `< 300` строк/файл, `< 80` строк/функция)

| Файл | Коммит | Статус | Бюджет строк |
|---|---|---|---|
| `src/shared/rmli-transforms.ts` | `R2A` | MODIFY | `≤ 195` (сейчас 177) |
| `src/shared/rmli-model-types.ts` | `R2A` | NEW | `≤ 155` |
| `src/shared/rmli-macro-state.ts` | `R2A` | NEW | `≤ 160` |
| `src/shared/rmli-ridge.ts` | `R2A` | NEW | `≤ 220` |
| `src/shared/rmli-calibration.ts` | `R2A` | NEW | `≤ 250` |
| `src/shared/__tests__/rmli-models.test.ts` | `R2A` | NEW | `≤ 280` |
| `src/shared/rmli-types.ts` | `R2B` | MODIFY (`+1/-1` labelRu при варианте б) | `147` |
| `server/rmli-dataset.ts` | `R2B` | MODIFY | `≤ 265` (сейчас 229) |
| `server/rmli-forecast.ts` | `R2B` | NEW | `≤ 200` |
| `server/rmli-routes.ts` | `R2B` | MODIFY | `≤ 140` (сейчас 107) |
| `scripts/rmli-research-report.ts` | `R2B` | MODIFY | `≤ 245` (сейчас 186) |
| `server/__tests__/rmli-forecast.test.ts` | `R2B` | NEW | `≤ 240` |
| `AGENTS.md`, `README.md`, `docs/project-state.md` | `R2B` | AUTO (`pnpm docs:sync`) | — |

---

## 2. 📋 Детальное ТЗ — Коммит R2A (чистое ядро моделей + golden-тесты)

**Сообщение коммита:** `feat(rmli): R2A macro state RMLI_t, time-decayed Ridge, Split Conformal, abstain gate and post-2022 OOS validation`

### 2.1. `src/shared/rmli-transforms.ts` (MODIFY, `≤ 195` строк)
1. В `projectDailyAsOf(obsByDate, axisDates, cutoffMode, maxValidAgeDays?: number)`:
   - Хранить не только `lastValue`, но и `lastObsDate: string | null`.
   - Если `maxValidAgeDays !== undefined && maxValidAgeDays > 0 && lastObsDate !== null`: при `diffCalendarDays(tradeDate, lastObsDate) > maxValidAgeDays` вернуть `null` (исключает бесконечный forward-fill остановившихся дневных рядов).
   - Без 4-го аргумента поведение на 100% обратно совместимо с R1.

### 2.2. `src/shared/rmli-model-types.ts` (NEW, `≤ 155` строк)
1. Именованные константы (без магических чисел):
   - `RMLI_HALF_LIFE_DAYS = 504` (2 торговых года, решение В5=5а);
   - `RMLI_RIDGE_ALPHA_GRID = [0.05, 0.25, 1.0, 4.0, 16.0] as const` (регуляризация на нормированной взвешенной ковариации);
   - `RMLI_FALLBACK_ALPHA = 4.0` (консервативная регуляризация, если на внутреннем CV не хватает строк);
   - `RMLI_MIN_TRAIN_ROWS = 180`;
   - `RMLI_MIN_FEATURE_COVERAGE = 0.60` (минимальная доля не-null значений фичи в train-окне для включения);
   - `RMLI_MIN_ACTIVE_FEATURES = 4` (минимум активных фич в точке прогноза);
   - `RMLI_MIN_OOS_POST2022 = 40` (минимум OOS-точек `>= 2023-01-01` для прод-допуска);
   - `RMLI_ABSTAIN_PROB_BAND = 0.08` (нейтральная зона `42%–58%`);
   - `RMLI_ABSTAIN_SE_MULT = 0.5` ($\kappa = 0.5$);
   - `RMLI_PROB_PRIOR_NEFF = 8` (байесовское сжатие вероятности к `0.5` при малом $N_{\text{eff}}$);
   - `RMLI_CONFORMAL_ALPHA = 0.20` (двусторонний 80%-й интервал `[P10..P90]`);
   - `RMLI_TX_COST_BY_MARKET: Readonly<Record<RmliMarketId | RmliDiagnosticTargetId, number>>`:
     `imoex_tr: 0.0020`, `ofz_tr: 0.0025`, `cny_rub: 0.0025`, `xau_rub: 0.0040`, `corp_credit: 0.0050`, `money_market: 0.0010`, `export_vs_domestic: 0.0040`.
2. Типы/интерфейсы:
   - `RmliBlockId = "A" | "B" | "C" | "D" | "E" | "F"`;
   - `RmliSignalStatus = "above_cash" | "below_cash" | "abstain"` (строго нейтрально — никаких `buy`/`sell`!);
   - `RmliAbstainReason = "insufficient_factors" | "insufficient_oos" | "oos_gate_failed" | "prob_band" | "below_cost_hurdle"`;
   - `RmliMacroState`: `{ asOf: string; rmliScore: number | null; regimeLabelRu: string; blocks: Record<RmliBlockId, number | null>; activeFactors: number; totalFactors: number; factorZScores: Record<string, number | null> }`;
   - `RmliFeatureColumn`: `{ id: string; factorId: RmliCoreFactorId | "ofz_inversion_hinge"; labelRu: string; values: Array<number | null> }`;
   - `RmliFactorContribution`: `{ factorId: string; labelRu: string; zValue: number; beta: number; contributionLog: number }`;
   - `RmliOosMetrics`: `{ oosCount: number; effectiveN: number; maeModel: number | null; maeZeroExcess: number | null; brierModel: number | null; brierClimatology: number | null; brierSkillScore: number | null; directionalHitRate: number | null; netExcessReturnAnn: number | null; conformalCoverage80: number | null; gatePassed: boolean; gateReason: string }`;
   - `RmliMarketForecast`: `{ market: RmliMarketId | RmliDiagnosticTargetId; horizonDays: RmliHorizonDays; status: RmliSignalStatus; abstainReasons: RmliAbstainReason[]; pointExcessLog: number | null; p10ExcessLog: number | null; p50ExcessLog: number | null; p90ExcessLog: number | null; probAboveCash: number | null; seOosLog: number | null; txCostLog: number; topDrivers: RmliFactorContribution[]; oosPost2022: RmliOosMetrics; oosFull: RmliOosMetrics; selectedAlpha: number | null; activeFeatureCount: number }`;
   - `RmliForecastPayload`: `{ asOf: string; generatedAt: string; macroState: RmliMacroState; horizons: Record<RmliHorizonDays, RmliMarketForecast[]>; datasetSummary: { availableFactors: number; totalFactors: number; vintageSeeded: boolean }; disclaimer: string }`.
3. Все русскоязычные константы `RMLI_REGIME_LABELS_RU` и `RMLI_GATE_REASONS_RU` экспортировать в массиве/объекте, чтобы regex-замок `RM-T7` проверял их автоматически.

### 2.3. `src/shared/rmli-macro-state.ts` (NEW, `≤ 160` строк)
1. `buildRmliFeatureColumns(rawFactors: Record<RmliCoreFactorId, ReadonlyArray<number | null>>, axisDates: readonly string[]): RmliFeatureColumn[]`:
   - Для каждого `spec` из `RMLI_CORE10_SPECS` и каждого `transform` из `spec.transforms`:
     - `stationary = applyStationaryTransform(rawFactors[spec.id], transform, axisDates, true)` (цензура `2022-02-21..2022-05-31` включена);
     - `z = computeCausalRobustZ(stationary)` (`window = 504`, `minObs = 126`, clip `±3.5`);
     - `id = `${spec.id}__${transform}``.
   - Добавить 1 явную экономическую нелинейность из `docs/plan-rmli.md §М7`:
     - `ofz_inversion_hinge`: для каждого `t`, если `ofz_slope_10y2y[t]` конечен → `Math.max(0, -ofz_slope_10y2y[t])`, иначе `null`; затем цензура 2022 (`applyStationaryTransform(..., "level", axisDates, true)`) и `computeCausalRobustZ(...)`.
2. `computeMacroState(rawFactors, axisDates, atIndex = axisDates.length - 1): RmliMacroState`:
   - Для каждого из 10 якорных факторов берётся его **первая** трансформация `spec.transforms[0]` → `applyStationaryTransform(..., true)` → `computeCausalRobustZ(...)`, умноженная на `spec.polarity` (`+1` = смягчение / профицит ликвидности / риск-он).
   - По каждому блоку `A..F`: среднее доступных (не-`null`) полярно-ориентированных Z-оценок в точке `atIndex` (`null`, если в блоке `0` доступных факторов).
   - `rmliScore`: если доступно `≥ 3` блоков → `Math.round(100 * Math.tanh(mean(availableBlocks) / 1.5) * 10) / 10` (клип `[-100, +100]`), иначе `null`.
   - `regimeLabelRu` (строго нейтрально, `0` торговых глаголов):
     - `>= 35`: `"Мягкий макрофон / приток ликвидности"`
     - `>= 10`: `"Умеренно благоприятный макрофон"`
     - `> -10`: `"Нейтральный / смешанный макрофон"`
     - `> -35`: `"Умеренно жёсткий макрофон"`
     - `<= -35`: `"Жёсткий макрофон / сжатие ликвидности"`
     - `null`: `"Недостаточно данных для оценки макрофона"`

### 2.4. `src/shared/rmli-ridge.ts` (NEW, `≤ 220` строк)
1. **Взвешенный Time-Decayed Ridge (`fitTimeDecayedRidge`):**
   - Вход: `featureCols: readonly RmliFeatureColumn[]`, `y: ReadonlyArray<number | null>`, `axisDates: readonly string[]`, `trainIndices: readonly number[]`, `horizonDays: number`, `anchorIndex: number` (`= testStart` или `axisDates.length` для живого прогноза), `alpha: number`, `halfLifeDays = RMLI_HALF_LIFE_DAYS`.
   - Псевдокод:
     1. Отфильтровать `trainIndices`: пропустить любой `s`, где `y[s]` не конечен, либо `axisDates[s]` или `axisDates[s + horizonDays]` попадает в `[2022-02-21, 2022-05-31]` (двойная защита от цензурируемого простоя биржи).
     2. Определить активные колонки: колонка `j` допускается, если её не-null покрытие на отфильтрованных `trainIndices` `>= RMLI_MIN_FEATURE_COVERAGE` (`0.60`); при передаче опционального `requiredFiniteAtIndex` (для живого прогноза на дате `t`) — дополнительно требовать конечность колонки в `requiredFiniteAtIndex`.
     3. Оставить совместные (complete-case по активным колонкам) строки `validRows`. Если `activeCols.length < RMLI_MIN_ACTIVE_FEATURES` или `validRows.length < RMLI_MIN_TRAIN_ROWS` → вернуть `null`.
     4. Веса экспоненциального затухания: `age = Math.max(0, (anchorIndex - horizonDays) - s)`, `w_raw = Math.pow(2, -age / halfLifeDays)`, нормировать `w_i = w_raw / sum(w_raw)`.
     5. Вычислить взвешенные средние `meanY = Σ w_i y_i`, `meanX[j] = Σ w_i x_{i,j}` (свободный член `intercept` **не штрафуется**!).
     6. Собрать симметричную матрицу `A[j][k] = Σ w_i (x_{i,j} - meanX[j]) (x_{i,k} - meanX[k]) + (j === k ? alpha : 0)` и правую часть `b[j] = Σ w_i (x_{i,j} - meanX[j]) (y_i - meanY)`.
     7. Решить `betas = choleskySolve(A, b)` из `src/shared/portfolio-matrix.ts` (при `alpha > 0` матрица `A` строго положительно определена).
     8. `intercept = meanY - Σ betas[j] * meanX[j]`.
     9. Вернуть `{ intercept, betas, meanX, featureIds, factorIds, labelRus, alpha, trainRows: validRows.length }`.
2. **Внутренний Purged CV подбор `alpha` (`selectRidgeAlphaPurged`):**
   - Внутри `trainIndices` выделить последние `25%` как `innerVal`, а `innerTrain = trainIndices` с индексом `s <= innerVal[0] - horizonDays` (строгий purge = `horizonDays` внутри CV!).
   - Если `innerTrain.length < RMLI_MIN_TRAIN_ROWS` или `innerVal.length < 20` → вернуть `RMLI_FALLBACK_ALPHA` (`4.0`).
   - Для каждого `alpha` из `RMLI_RIDGE_ALPHA_GRID` обучить модель на `innerTrain` (с `anchorIndex = innerVal[0]`), посчитать MSE на `innerVal`; выбрать `alpha` с минимальным MSE (при равенстве — больший `alpha`, более консервативная регуляризация).
3. **Прогноз и атрибуция (`predictRidgeWithDrivers`):**
   - `point = model.intercept + Σ model.betas[j] * x_j`.
   - Сгруппировать вклады `model.betas[j] * (x_j - model.meanX[j])` по `factorId`, отсортировать по `|contributionLog|` по убыванию, вернуть **топ-3** `RmliFactorContribution[]`.

### 2.5. `src/shared/rmli-calibration.ts` (NEW, `≤ 250` строк)
1. **Split Conformal (`computeConformalInterval`):**
   - Вход: `pointPred: number`, `residuals: readonly number[]` ($r_i = y_i - \hat{y}_i$), `effectiveN: number`.
   - Отсортировать `residuals` по возрастанию (`n = residuals.length`). При `n < 10` вернуть `null`.
   - Конечномерные асимметричные конформные ранги для 80%-го покрытия ($\alpha = 0.20$):
     - `loIdx = Math.max(0, Math.floor((n + 1) * (alpha / 2)) - 1)` → `rLo = sorted[loIdx]!`;
     - `hiIdx = Math.min(n - 1, Math.ceil((n + 1) * (1 - alpha / 2)) - 1)` → `rHi = sorted[hiIdx]!`;
     - `rMed = quantile(sorted, 0.5)` (из `portfolio-matrix.ts`).
   - Вернуть `{ p10: pointPred + rLo, p50: pointPred + rMed, p90: pointPred + rHi, rmse, seOos: rmse / Math.sqrt(Math.max(1, effectiveN)) }`.
2. **Калиброванная вероятность с байесовским сжатием (`computeCalibratedProbUp`):**
   - Вход: `pointPred: number`, `residuals: readonly number[]`, `effectiveN: number`.
   - Сглаженная эмпирическая CDF по OOS-остаткам: `scale = Math.max(1e-4, 0.25 * rmse)`, `pRaw = mean_i(1 / (1 + Math.exp(-(pointPred + r_i) / scale)))`.
   - Байесовское сжатие к `0.5`: `shrink = effectiveN / (effectiveN + RMLI_PROB_PRIOR_NEFF)`, `probUp = 0.5 + shrink * (pRaw - 0.5)`.
   - Результат строго в `(0, 1)`, монотонен по `pointPred`.
3. **Purged Walk-Forward оценка + OOS-гейт (`evaluateMarketHorizonModel`):**
   - Строит фолды `buildPurgedWalkForwardSplits({ totalObs: axisDates.length, horizonDays, minTrainObs: 252, stepObs: 63, mode: "expanding" })`.
   - На каждом фолде: `selectRidgeAlphaPurged` → `fitTimeDecayedRidge` → OOS-предсказания `ŷ_t` на `fold.testIndices` (только где активные колонки фолда конечны).
   - **Анти-утечка Brier Score:** для каждой OOS-точки `t` вероятность `pCal_t` считается **строго каузально** только по ранее завершённым OOS-остаткам (`s + horizonDays <= t`); если прошлых завершённых остатков `< 20`, используется `0.5` (климатология, без заглядывания в будущее!).
   - Расчёт `RmliOosMetrics` отдельно на срезах `oosFull` (все OOS-точки) и `oosPost2022` (`axisDates[t] >= RMLI_POST_2022_START`):
     - `effectiveN`: консервативное число независимых горизонтов `Math.max(1, oosCount / horizonDays)` (или Bretherton через `computeHacRegressionStat` если есть дисперсия — взять `Math.min(brethertonNeff, oosCount)` чтобы исключить завышение);
     - `maeModel`, `maeZeroExcess` (`mean(|y_t|)`), `brierModel = mean((pCal_t - I(y_t > 0))^2)`, `brierClimatology = pBar * (1 - pBar)` (по срезу; если `<= 1e-9` → `BSS = 0`), `brierSkillScore = 1 - brierModel / brierClimatology`;
     - **Чистая OOS-доходность после издержек `netExcessReturnAnn`** на неперекрывающейся ребалансировке с шагом `horizonDays`:
       - для 6 рынков (`imoex_tr..money_market`): long-only `pos = ŷ_t > txCost ? 1 : 0` (без шортов, реалистично для РФ-инвестора);
       - для диагностической пары `export_vs_domestic`: `pos = ŷ_t > txCost ? 1 : (ŷ_t < -txCost ? -1 : 0)`;
       - на каждом шаге: `stepNet = pos * y_t - Math.abs(pos - prevPos) * (txCost / 2)`;
       - `netExcessReturnAnn = (252 / horizonDays) * mean(stepNet)`.
     - **Покрытие конформного интервала `conformalCoverage80`:** доля каузальных OOS-точек (где прошлых остатков `>= 20`), попавших в `[p10_t, p90_t]`.
     - **Гейт прод-допуска (`gatePassed`, проверяется строго по `oosPost2022`):**
       `oosCount >= RMLI_MIN_OOS_POST2022 && brierSkillScore > 0 && netExcessReturnAnn > 0`.
4. **Живой прогноз на последней дате `t = axisDates.length - 1` и 5-триггерный гейт «Не знаю»:**
   - Обучить финальную модель на всех завершённых окнах `s <= (n - 1) - horizonDays` (с `requiredFiniteAtIndex = n - 1`).
   - Взять OOS-остатки среза `post_2022` (если `>= 40`), иначе `oosFull`; рассчитать `p10/p50/p90`, `seOosLog`, `probAboveCash`, `topDrivers`.
   - Собрать `abstainReasons`:
     1. `activeFeatureCount < RMLI_MIN_ACTIVE_FEATURES` → `"insufficient_factors"`
     2. `oosPost2022.oosCount < RMLI_MIN_OOS_POST2022` → `"insufficient_oos"`
     3. `!oosPost2022.gatePassed` → `"oos_gate_failed"`
     4. `Math.abs(probAboveCash - 0.5) < RMLI_ABSTAIN_PROB_BAND` → `"prob_band"`
     5. `Math.abs(pointExcessLog) <= txCostLog + RMLI_ABSTAIN_SE_MULT * seOosLog` → `"below_cost_hurdle"`
   - `status = abstainReasons.length > 0 ? "abstain" : (pointExcessLog > 0 ? "above_cash" : "below_cash")`.

---

## 3. 📋 Детальное ТЗ — Коммит R2B (фиксы P2-хвостов R1, `GET /api/rmli/forecast`, CLI `--models`)

**Сообщение коммита:** `feat(rmli): R2B dataset P2 fixes, /api/rmli/forecast endpoint with vintage-aware cache and CLI --models`

### 3.1. `server/rmli-dataset.ts` (MODIFY, `≤ 265` строк) + `src/shared/rmli-types.ts` (`+1/-1`)
1. **P2-4a (`maxValidAgeDays`):** в `factorRawSeries` передавать `spec.maxValidAgeDays` (`10`) четвёртым аргументом в `projectDailyAsOf` для всех ежедневных факторов (`ofz_10y`, `ofz_slope_10y2y`, `rate_expect_1y`, `ruonia_spread`, `cny_rub_mom`, `corp_gspread`).
2. **P2-4b (`buildGoldRubShifted`):** заменить `priorTradingValue` на `projectDailyAsOf(readMarketHistoryMap(db, GOLD_TICKER), axis, "strictly_prior_day", 15)` (удалить неиспользуемый `priorTradingValue`).
3. **P2-4c (`corp_gspread`):** проверять `const direct = readVintageSeries(db, "corp_gspread_pp")`; если `direct.length > 0` → `projectVintageAsOf(direct, axis, 15, "strictly_prior_day")`, иначе `buildCorpGspreadProxy(db, axis)` (`// shortcut: TD-73`).
4. **P2-3 (`urals_rub`):**
   - **По умолчанию — вариант `(б)` (рублёвая бочка):**
     - `uralsUsd = vintage("urals_usd", 45)` (`strictly_prior_day`);
     - `usdRub = projectDailyAsOf(mergeUsdRubMaps(readCandleMap(db, "USDRUB.CBR"), readCbrFxMap(db, "USD")), axis, "strictly_prior_day", 10)` (при совпадении даты приоритет `USDRUB.CBR`);
     - перемножить поэлементно (`null`, если любой множитель `null` или `<= 0`);
     - в `src/shared/rmli-types.ts:118` обновить `labelRu`: `"Цена Urals в рублях (винтаж × USD/RUB ЦБ)"`.
   - **Свитч на вариант `(а)` (если владелец выберет `а`):** оставить `case "urals_rub": return vintage("urals_usd", 45);`, удалить неиспользуемый импорт `readCbrFxMap` в `:20`, `rmli-types.ts` не трогать.
5. Экспортировать `buildRawFactorMap(db, axis): Record<RmliCoreFactorId, Array<number | null>>` (переиспользуется и в `rmli-forecast.ts`, и в `rmli-research-report.ts`).

### 3.2. `server/rmli-forecast.ts` (NEW, `≤ 200` строк)
1. Функция `buildRmliForecastPayload(db: Database.Database): RmliForecastPayload`:
   - Строго локальный SQLite (`0` HTTP, `0` записей — `TD-49`).
   - Проверить ключ кэша: `${lastAxisDate}:${axis.length}:${vintageCount}:${maxAvailableAt}` (отдельный `WeakMap<Database.Database, CachedForecast>` с TTL `5 * 60_000` мс — исключает протечку кэша между `:memory:` БД в тестах и автоматически инвалидируется при любой записи в `macro_vintage_obs`!).
   - Собрать `rawFactors = buildRawFactorMap(db, axis)`, `featureCols = buildRmliFeatureColumns(rawFactors, axis)`, `macroState = computeMacroState(rawFactors, axis)`.
   - Для каждого горизонта `h ∈ RMLI_HORIZONS`: построить таргеты `computeForwardExcessTargets(targetInput, h).targets` и для каждого рынка `[...RMLI_MARKETS, RMLI_DIAGNOSTIC_TARGET_ID]` вызвать `evaluateMarketHorizonModel(...)`.
   - `datasetSummary.vintageSeeded = vintageCount > 0`.
2. Экспортировать `clearRmliForecastCache(db)` (вызывать сразу после успешного `upsertVintageBatch` в `rmli-routes.ts`).

### 3.3. `server/rmli-routes.ts` (MODIFY, `≤ 140` строк)
1. **P2-1:** изменить `MAX_VINTAGE_BATCH = 400` (комментарий: согласовано с глобальным `express.json()` `100 KB` в `server/server.ts` без расширения лимита на все маршруты).
2. После `upsertVintageBatch` вызвать `clearRmliForecastCache(database)`.
3. Добавить `GET /api/rmli/forecast`:
   - `res.setHeader("Cache-Control", "no-store")`;
   - открытый read-only маршрут (как `/api/rmli/dataset-status`), возвращает `buildRmliForecastPayload(database)`;
   - при ошибке — `console.error("rmli forecast failed:", (err as Error).message)` и `500 { error: "rmli_forecast_error" }`.

### 3.4. `scripts/rmli-research-report.ts` (MODIFY, `≤ 245` строк)
1. **P2-4d:** кэшировать `rawFactors = buildRawFactorMap(db, axis)` и трансформированные ряды `Map<string, Array<number | null>>` один раз до цикла скрининга (0 повторных SQLite-запросов внутри вложенного цикла).
2. Поддержать CLI-флаг `--models`: вызывает `buildRmliForecastPayload(db)` и печатает компактную markdown-таблицу по 3 горизонтам × 7 рынкам: `RMLI_t`, `status`, `point%`, `[P10..P90]%`, `P(>cash)`, `post22 BSS`, `NetAnn%`, `gate`, `reasons`.

---

## 4. 🛡 Граничные случаи & Защита архитектуры

- **0 Look-Ahead Bias в R2:** (1) `selectRidgeAlphaPurged` режет `innerTrain <= innerVal[0] - h`; (2) `fitTimeDecayedRidge` использует строго `fold.trainIndices` (`max + h < testStart`) и цензурирует 2022 на обеих границах `[s, s+h]`; (3) `Brier Skill Score` и `conformalCoverage80` считают `pCal_t` и `[p10_t, p90_t]` строго по ранее завершённым OOS-остаткам (`s + h <= t`).
- **Устойчивость Cholesky и пустая БД:** при `alpha >= 0.05` матрица `X^T W X + alpha I` строго положительно определена; при пустой БД или пустой `macro_vintage_obs` `GET /api/rmli/forecast` не падает (`HTTP 200`), отдаёт `status: "abstain"` с честными `abstainReasons`, `0` `NaN`/`Infinity`.
- **Чистый regex-замок (`RM-T7`):** ни один новый текст (`regimeLabelRu`, `gateReason`, `disclaimer`) не содержит торговых глаголов.
- **Синхронизация авто-документации:** добавится 1 маршрут (`GET /api/rmli/forecast`, итого `66`), 4 модуля `src/shared`, 1 модуль `server`, 2 тест-файла (`195`) — перед коммитом `R2B` обязательно выполнить `pnpm docs:sync` и проверить `pnpm docs:check`.

---

## 5. 🧪 Проверочные golden-кейсы (обязательны в `vitest`)

| ID | Файл | Что проверяет | Ожидаемый результат |
|---|---|---|---|
| **RM-T11** | `rmli-models.test.ts` | Time-Decayed Ridge + цензура 2022 | На синтетике со сменой знака режима во 2-й половине `H_half=504` восстанавливает новый наклон (ошибка `< 0.01`), `intercept` не сжат к `0`; выброс `y = -10` внутри `2022-02-21..2022-05-31` не меняет веса (`Δ < 1e-12`) |
| **RM-T12** | `rmli-models.test.ts` | Split Conformal `[P10..P90]` и байесовская `P(>cash)` | На шуме `mulberry32(7)` эмпирическое покрытие `[p10, p90]` `≥ 0.78`, `p10 <= p50 <= p90`; `probAboveCash` строго монотонна по `ŷ` и при `N_eff=2` ближе к `0.5`, чем при `N_eff=40` |
| **RM-T13** | `rmli-models.test.ts` | Все 5 триггеров статуса «Не знаю» (`abstain`) | Каждый из 5 триггеров (`insufficient_factors`, `insufficient_oos`, `oos_gate_failed`, `prob_band`, `below_cost_hurdle`) по отдельности переводит статус в `"abstain"` с точным кодом причины |
| **RM-T14** | `rmli-models.test.ts` | Инвариант 0 утечек в R2 Walk-Forward | Искажение `X` и `y` на `+1000` в тестовом хвосте не меняет `betas`, `selectedAlpha` и каузальные OOS-прогнозы предшествующих фолдов (`Δ === 0`) |
| **RM-T15** | `rmli-models.test.ts` | Уровень 1 `RMLI_t` и regex-замок нейтрального тона | `rmliScore ∈ [-100, +100]`, при позитивных по полярности шоках `> 0`; все `RMLI_REGIME_LABELS_RU` и `RMLI_GATE_REASONS_RU` дают `0` совпадений с banned-regex |
| **RM-T16** | `rmli-models.test.ts` + `rmli-forecast.test.ts` | Регрессия всех фиксов P2-3 / P2-4 | (а) `projectDailyAsOf(..., 10)` на 11-й день → `null`; (б) `buildGoldRubShifted` подхватывает субботний фиксинг ЦБ в понедельник; (в) `corp_gspread_pp` в `macro_vintage_obs` перекрывает прокси `TD-73`; (г) `urals_rub` = `urals_usd × USDRUB` (либо сырой `urals_usd` при варианте `а`) |
| **RM-T17** | `rmli-forecast.test.ts` | `GET /api/rmli/forecast`, `MAX_VINTAGE_BATCH=400`, кэш и `TD-49` | `HTTP 200`, `Cache-Control: no-store`, 3 горизонта × 7 рынков, `0` записей `RMLI*`/`SYN:*` в `chart_candles_daily`; `POST /api/rmli/vintage` с `401` элементом → `400`; после валидного `POST` кэш прогноза обновляется (`vintageSeeded: false → true`) |
| **RM-T18** | `rmli-forecast.test.ts` | Деградация без seed винтажей | Пустая `macro_vintage_obs` → `GET /api/rmli/forecast` возвращает `200`, `vintageSeeded: false`, `0` `NaN`/`Infinity`, рынки без достаточного post-2022 OOS получают `status: "abstain"` |

---

## 6. ✅ Definition of Done (обязательно для кодера, `AGENTS.md §9`)

- [ ] `pnpm typecheck` **и** `pnpm typecheck:node` — exit 0
- [ ] `pnpm test` — все тесты зелёные; добавлены `rmli-models.test.ts` и `rmli-forecast.test.ts` (`RM-T11..RM-T18`)
- [ ] `pnpm build` succeeds → `dist/` + `dist/server/server.js`
- [ ] dev-smoke: `pnpm dev` поднимает `:5173` и `:7777`; `GET /` = 200, `GET /api/rmli/forecast` = 200 (`Cache-Control: no-store`), `npx tsx scripts/rmli-research-report.ts --models` отрабатывает без ошибок на живой БД
- [ ] `docker build .` — **не требуется** (dev-only)
- [ ] существующие экраны («Рынок», «График», «Книга прогнозов») открываются без ошибок консоли
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → 0
- [ ] секреты только из `.env`; `POST /api/rmli/vintage` закрыт `requireWriteAccess`
- [ ] расчётная логика проверена числовыми кейсами `RM-T11..RM-T16` (без подгонки тестов под код)
- [ ] диф минимален (`AGENTS.md §6.7`), переиспользованы `choleskySolve`/`quantile` из `portfolio-matrix.ts`, все файлы `< 300` строк, все функции `< 80` строк, `server/server.ts` и UI не тронуты
- [ ] `pnpm docs:sync` выполнен, `pnpm docs:check` зелёный
- [ ] в коммит включены строго файлы R2 поимённо (untracked GLI не затронут)
- [ ] отчёт исполнителя заканчивается списком пропущенного и оставшихся рисков
