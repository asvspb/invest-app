# ТЗ: Аудит портфельного ядра — Батч 2 (Σ без дубля вкладов, LP Min-CVaR, профильный порог, разделение окон, единый стресс)

> **База:** `HEAD 6fa0382` (после закрытия Батча 1).
> **Зависимости:** **0 новых npm-пакетов** (LP реализуется в чистом TypeScript без WASM/native deps, работает и в Node, и в браузерном Web Worker).
> **Разбиение:** **2 последовательных коммита — Этап 2A (математика Σ + LP Min-CVaR + профильный порог) и Этап 2B (сплит окон + единый стресс TD-42 + 3-осевой статус + стат. гигиена).** Каждый коммит самодостаточен и проходит полный DoD.

---

## 0. Шаг 0 кодера (обязательно до правок)

1. `git status`, `git log -10 --oneline`, `wc -l` по затрагиваемым файлам.
2. Учесть текущий запас до лимита `< 300` строк на `6fa0382`:
   - `src/shared/advisor-portfolio.ts` (**298 стр.**) — не добавлять код, выносить в `src/shared/advisor-optimize.ts`.
   - `src/shared/portfolio-gates-run.ts` (**294 стр.**) — не добавлять код, выносить в `src/shared/portfolio-gates-context.ts`.
   - `src/app/components/useAdvisorGates.ts` (**292 стр.**) — хелперы держать в `src/app/components/advisor-gate-profile.ts` (88 стр.).
3. WIP владельца (`server/tv-candles.ts`, `src/app/components/chart-tickers.ts`) не трогать; коммитить строго поимённым `git add`.

---

## Этап 2A (Коммит 1): Исключение дубля `bank_deposits` из Σ + Точный LP Min-CVaR + Связывающий профильный порог

### 2A.1. Исключение `bank_deposits = copy(MM)` из ковариации Σ и рыночной дюрации

**Файлы:** `src/shared/portfolio-presets.ts`, `src/shared/portfolio-shrinkage.ts`, `src/shared/portfolio-erc.ts`, `src/shared/portfolio-optimizer.ts`, `src/shared/portfolio-stats.ts`, `src/shared/portfolio-gates-context.ts` (новый, ≤ 150 стр.).

1. Ввести константу `MARKET_ASSET_ORDER = ASSET_ORDER.filter((id) => id !== "bank_deposits")` (6 рыночных классов) и индексы `MARKET_INDICES`.
2. **Рыночная дюрация (`portfolio-presets.ts`):**
   - В `AssetClassParams` добавить `marketDurationYears: number` (для `bank_deposits`: `0`, для остальных — равен `durationYears`).
   - В `D_cap`, G1 (`computeEulerRiskBudget` / `portfolioDuration`) и ограничении `Min-CVaR` использовать `marketDurationYears` — вклады не переоцениваются по рынку и не должны съедать бюджет дюрации.
3. **Ковариация строго на 6 рыночных классах:**
   - В `computeCovarianceSet` / `ledoitWolfShrinkage` / `buildStressCovariance` (или в сборке контекста `portfolio-gates-context.ts`): оценивать sample/Ledoit–Wolf/stress матрицу на **6×6 рыночном подпространстве** (`MARKET_ASSET_ORDER`), без вырожденного дубля `bank_deposits = copy(money_market)`.
   - Для сохранения совместимости 7×7 интерфейса (`Matrix` в `ASSET_ORDER`) возвращать 7×7 матрицу с `0` в строке/столбце `bank_deposits` (`embedMarketSigma(sigma6)`).
   - **Критично для G6 (`computeReverseStress` в `portfolio-stats.ts`):** инверсию `Σ⁻¹` выполнять строго на **6×6 рыночном блоке** `MARKET_INDICES` (с вектором весов `w_market` и `mu_market`), иначе нулевая строка/столбец `bank_deposits` сделает матрицу вырожденной! Если `Σ w_market === 0`, вернуть `mahalanobisDistance = Infinity` (безрисковый депозитный портфель не пробивается рыночным шоком).
4. **ERC и HRP без вырожденного дубля (`portfolio-erc.ts`, `portfolio-optimizer.ts`):**
   - `solveErc` и `solveHrp` оптимизируют строго 6 рыночных классов `MARKET_ASSET_ORDER` (на 6×6 матрице с их 6 границами), выставляя `bank_deposits = 0` (опционально параметр `fixedDepositsWeight = 0` — тогда рыночные веса суммируются к `1 - fixedDepositsWeight`).
   - Проверить: `solveErc` и `solveHrp` больше не отдают `15%` вырожденному дублю.

### 2A.2. Точный LP Рокафеллара–Урясева для `solveMinCvarVector`

**Новые/изменяемые файлы:** `src/shared/portfolio-lp.ts` (новый, ≤ 220 стр.), `src/shared/portfolio-cvar.ts` (переписан, ≤ 220 стр.), `src/shared/portfolio-optimizer.ts`, `src/shared/portfolio-stats.ts`.

1. **Точный дробный Rockafellar–Uryasev CVaR (`exactCvarAndSubgradient(w, scenarios, alpha = 0.95)`):**
   - Отсортировать убытки `L_s = −r_sᵀ w` по убыванию (при равенстве — детерминированный tie-break по индексу сценария `s`).
   - `m = (1 − alpha) * S`, `k = Math.floor(m)`, `frac = m − k`.
   - Если `m ≤ 0`: `cvar = 0`, `grad = 0`.
   - Иначе:
     - `cvar = (Σ_{j=0}^{k-1} L_(j) + frac * L_(k)) / m`
     - `grad[i] = −(Σ_{j=0}^{k-1} r_(j)[i] + frac * r_(k)[i]) / m` (точный субградиент; тождество `gradᵀ w === cvar`).
   - Использовать **ту же** дробную формулу `exactCvar` и в `computeEulerRiskBudget` (`portfolio-stats.ts`), чтобы CVaR в оптимизаторе и CVaR-вклады Эйлера в G1 совпадали без расхождения граничного наблюдения!
2. **Чистый LP-решатель (`src/shared/portfolio-lp.ts`, ≤ 220 стр.):**
   - Решает `min cᵀx` при `A_ub x ≤ b_ub`, `A_eq x = b_eq`, `l ≤ x ≤ u` (малая размерность: `n = 8`, до `~100` ограничений).
   - Двухфазный симплекс (Phase I для поиска допустимого базиса + Phase II для оптимума) с правилом Бланда против зацикливания, допуском `LP_TOL = 1e-10`, лимитом итераций `MAX_PIVOTS = 2000`.
   - Возвращает `{ status: "optimal" | "infeasible" | "unbounded" | "limit", x: number[], objective: number }`.
3. **Cutting-Plane (Kelley + trust-region fallback) поверх LP (`src/shared/portfolio-cvar.ts`):**
   - Переменные `x = [w_0, …, w_6, t]` (`n = 8`), цель `min t`, где `t` — нижняя оценка `CVaR_α(w)`.
   - **Базовые линейные ограничения политопа `P`** (передаются в `CvarProblemOptions`):
     1. `Σ w_i = 1`, `l_i ≤ w_i ≤ u_i` (бокс-ограничения);
     2. `wᵀ D_market ≤ dMax`;
     3. `wᵀ μ_eff ≥ rTarget` (где `μ_eff = μ_net − feeDrag`);
     4. `w_replacement_bonds ≤ maxFxShare` (если передан);
     5. `w_money_market + w_bank_deposits ≥ almFloor` (если передан, из `splitAlmContours`);
     6. Синтетические стрессы G5 (опциональный массив линейных векторов потерь `stressLossRows`: `wᵀ lossRow ≤ dTest`, строится из `SHOCK_SCENARIOS` с наихудшим `PROXY_DISCOUNTS`).
   - **Фаза проверки совместности:** Phase I на `P` с `t = 0`. Если `infeasible` — поочерёдно диагностировать, какое ограничение (бокс/доходность/дюрация/FX/ALM/стресс) нарушено, вернуть `{ feasible: false, solverFeasible: false, violations, lpGap: NaN }`.
   - **Цикл срезов (до `MAX_CUTS = 80`):**
     - В допустимой точке `w_k` считаем `(cvar_k, grad_k) = exactCvarAndSubgradient(w_k, scenarios, alpha)`.
     - Обновляем `bestW, UB = min(UB, cvar_k)`.
     - Добавляем линейный срез `grad_kᵀ w − t ≤ grad_kᵀ w_k − cvar_k` (эквивалентно `t ≥ cvar_k + grad_kᵀ (w − w_k)`).
     - Решаем master-LP → получаем `(w_next, LB = t_next)`.
     - Критерий остановки (глобальный сертификат): `(UB − LB) / max(1e-9, Math.abs(UB)) ≤ 1e-4` (0.01% — в 100× точнее приёмочного порога `1.01`).
     - Если 8 итераций подряд `UB` не улучшается, но `gap > 1e-4`, выполнить 1 стабилизированный шаг к средней точке `0.5 * (bestW + w_next)` и добавить срез там (убирает осцилляцию Kelley на плоских гранях, не портя глобальную `LB`).
   - Возвращает `{ vector: bestW, feasible: true, solverFeasible: true, violations: [], cvar95: UB, lpGap: (UB - LB) / max(1e-9, UB) }`.

### 2A.3. `feeDrag` + Связывающий профильный порог доходности + ALM-пол

**Файлы:** `src/shared/portfolio-profile.ts`, `src/shared/portfolio-gate-inputs.ts`, `src/shared/portfolio-gates.ts`, `src/shared/portfolio-gates-context.ts`, `src/app/components/advisor-gate-profile.ts`.

1. **`feeDrag` в расчёте чистой доходности:**
   - В `buildGateInputs` (`G2`) и в `Min-CVaR` использовать `muEff = muNet.map((m) => m - profile.feeDrag)` (устраняет мёртвое поле `feeDrag = 0.003`).
   - `maxFeasibleNet` в `deriveRiskProfile` и `portfolio-policy-guard.ts` считать по тому же `muEff` (чтобы `INFEASIBLE`, `G2` и `Min-CVaR` жили на одной шкале!).
2. **Связывающий профильный порог доходности для `Min-CVaR` (`computeOptimizerReturnTarget`):**
   - Чтобы `Min-CVaR` реагировал на профиль даже при высокой КС (`μ_MM ≈ 9.5% > π`), определить для оптимизатора:
     - `realFloor = (1 + profile.expectedInflation) * (1 + MIN_REAL_SPREAD) - 1` (`MIN_REAL_SPREAD = 0.02`, т.е. минимум `+2 п.п.` сверх инфляции);
     - `profileFloor = riskFreeEff + PROFILE_RISK_SLOPE * derivedRisk.dTest` (`PROFILE_RISK_SLOPE = 0.20`, где `riskFreeEff = riskFreeNet - profile.feeDrag`);
     - `rOptTarget = Math.min(maxFeasibleEff - 1e-4, Math.max(derivedRisk.rReqNetNom, realFloor, profileFloor))` (но если `derivedRisk.rReqNetNom > maxFeasibleEff`, оставлять `derivedRisk.rReqNetNom`, чтобы решатель честно вернул `infeasible`).
   - **Разделение:** `G2` по-прежнему проверяет обязательную планку `derivedRisk.rReqNetNom` (сохранение цели/капитала); `Min-CVaR` оптимизирует под `rOptTarget` и возвращает `targetReturnUsed: rOptTarget` для отображения в UI и передачи в `buildCvarConstraints` (`advisor-gate-profile.ts`)!
3. **ALM-пол ликвидности:**
   - В `deriveRiskProfile` уже вычисляется `alm` (`splitAlmContours`). Рассчитать `almLiquidityFloor = Math.min(0.65, alm.horizon12mRub / Math.max(1, profile.capitalRub))` (если `capitalRub > 0` и `alm.horizon12mRub > 0`, с учётом внешней подушки уже вычтенной в `splitAlmContours`).
   - Передавать `almFloor: almLiquidityFloor` в `solveMinCvar` (`w_money_market + w_bank_deposits ≥ almFloor`).

---

## Этап 2B (Коммит 2): Разделение окон, единый стресс (`TD-42`), 3-осевой статус и стат. гигиена

### 2B.1. Разделение окон оптимизации и валидации (`portfolio-gates-context.ts`, `portfolio-gates-run.ts`, `portfolio-gates.ts`)

1. В `GatesRunRequest` добавить опциональный флаг `splitValidationWindow?: boolean` (дефолт `true` при живой истории `≥ 500` торговых дней; `false` при явном отключении или на коротком/2022 пресете).
2. При `splitValidationWindow && observations >= 500`:
   - `splitIdx = Math.min(Math.floor(observations * 0.6), observations - 252)`;
   - `optScenarios = scenarios.slice(0, splitIdx)` → используется для `computeCovarianceSet` (оптимизаторы ERC/HRP), `solveMinCvar`, `computeBootstrapWeightBands`;
   - `valScenarios = scenarios.slice(splitIdx)` (минимум 252 торговых дня!) → используется для `G1 (Euler CVaR)`, `G4 (block bootstrap)`, `G6 (reverse stress)`, `G7 (calmSigma / perturbedSigma)`.
3. В `CanonicalStressReport` добавить поле `validationWindowMode: "split_holdout" | "in_sample"` и подпись в UI (`AdvisorGatesPanel.vue`): «Оптимизация [dates] / Валидация [dates] (OOS-срез)» либо «In-sample (1 окно, данных < 500 дн.)».
4. **Порог достаточности истории (`MIN_LIVE_DAYS = 250`):**
   - Поднять `MIN_LIVE_DAYS` до `250` (вместо 60). Если история `< 250` дней или используется fallback-эпизод 2022 → ось `data` получает статус `UNVERIFIED` с явным пояснением.

### 2B.2. Единый стресс-реестр (`TD-42`: `src/shared/advisor-optimize.ts`, `advisor-portfolio.ts`, `advisor-stress.ts`)

1. Вынести `optimizeMaxYield` и `calcYieldCeiling` из `advisor-portfolio.ts` (298 стр.) в новый модуль `src/shared/advisor-optimize.ts` (≤ 120 стр.) с реэкспортом из `advisor-portfolio.ts` для обратной совместимости импортов.
2. Перевести `optimizeMaxYield` и `calcYieldCeiling` на **канонические сценарии `SHOCK_SCENARIOS` (`runCalibratedStress`)** и порог `dTest` (из `deriveRiskProfile`, с учётом `dBuffer`), отказавшись от мягких дублирующих шоков `+200 б.п. / −40%` при подборе весов.
3. Поведенческие сценарии `advisor-stress.ts` оставить только как дополнительную витрину на вкладке «Стресс и потолок» с явной пометкой «дополнительные сценарии Советника (гейт G5 проверяется по 7 каноническим сценариям)». Закрыть запись `TD-42` в `docs/tech-debt.md`.

### 2B.3. `solverFeasible` vs `allGatesPassed` + 3-осевой статус (`Model / Data / Execution`)

1. В `OptimizerResult` (`portfolio-types.ts`):
   - Добавить `solverFeasible: boolean`, `allGatesPassed: boolean`, `lpGap?: number`, `targetReturnUsed?: number`, `roleNoteRu: string`.
   - `feasible` оставить алиасом `solverFeasible` (обратная совместимость), а для `ERC`/`HRP` выставлять `roleNoteRu = "риск-паритет (без цели доходности)"`, для `CVAR` — `"цель μ_net ≥ X%"`.
   - `allGatesPassed` вычислять через проверку G1–G7 (`evaluateGates` без G8) на кандидате.
2. В `CanonicalStressReport`:
   - Добавить `statusAxes: { model: GateStatus; data: GateStatus; execution: GateStatus }`:
     - `model`: агрегат G1–G7 (`FAIL` → `UNVERIFIED` → `PASS`);
     - `data`: `PASS`, если живая история `≥ 250` дней **и** `!isMuSnapshotStale(...)`, иначе `UNVERIFIED`;
     - `execution`: статус `G8` (`UNVERIFIED` в Советнике, `PASS`/`FAIL` в Портфеле).
   - `overallStatus` сохранить без слома контракта `portfolio-policy-guard.ts`.
   - Показать 3 бейджа (`Модель / Данные / Исполнение`) в шапке `AdvisorGatesPanel.vue`.

### 2B.4. Статистическая гигиена (`portfolio-optimizer.ts`, `portfolio-gate-inputs.ts`, `portfolio-mu.ts`)

1. **Block bootstrap в `computeBootstrapWeightBands` (`portfolio-optimizer.ts`):**
   - Заменить i.i.d. выборку строк на многомерный **stationary block bootstrap** (средняя длина блока `BLOCK_MEAN_DAYS = 21`, геометрическая вероятность сброса `1 / 21`, синхронно по всем классам) — переиспользовать константу/генератор `mulberry32`.
   - В `AdvisorGatesPanel.vue` при `express` (24 ресэмпла) пометить полосы как предварительные.
2. **Гарантия PSD в `perturbedSigmaFrom` (`portfolio-gate-inputs.ts`):**
   - Применять возмущение `ρ + 0.20` строго к **6×6 рыночному блоку**, затем пропускать через PSD-проекцию/регуляризацию (проверка положительности собственных значений через итеративную усадку к диагонали `(1 − λ) Σ_pert + λ diag(Σ_pert)` до `λ_min > 1e-10` — без внешних библиотек, проверка Холецким за O(n³) при `n = 6`!), и возвращать `embedMarketSigma(...)`.
3. **Свежесть `DEFAULT_MU_INPUTS` (`portfolio-mu.ts`):**
   - Экспортировать `MU_SNAPSHOT_AS_OF = "2026-12-03"`, `MU_SNAPSHOT_MAX_AGE_DAYS = 30`, `isMuSnapshotStale(asOfDate, today = mskToday()): boolean` и `muSnapshotAgeDays(asOfDate, today): number`.
   - Связать с `statusAxes.data` и короткой строкой в `AdvisorGatesPanel.vue` («Ручные YTM/APR от 2026-12-03 — устарели (> 30 дн.)», когда `stale`).

---

## 3. Обязательные приёмочные тесты (Vitest)

1. **Паритет с LP (`src/shared/__tests__/portfolio-cvar.test.ts`):**
   - Снапшот 2022 (`PRESET_EPISODE`, 211 дн.): `solveMinCvar` даёт `lpGap ≤ 1e-3`, `cvar95 ≤ 0.002845 * 1.01` (≤ `0.002874`, против старых `0.00349`!) и строго лучше прежнего субградиентного значения.
   - Синтетический тест с активным `r_req` и активными `dMax` / `maxFxShare` / `almFloor`: проверка точного оптимума против аналитического/эталонного LP-значения (`≤ OPT · 1.01`) и строгого выполнения всех линейных ограничений.
2. **Чувствительность к профилю (`src/shared/__tests__/portfolio-gates-run.test.ts`):**
   - Два профиля с разными `r_req` (например, `real W=0` vs `target` с высокой целью) и два профиля с разным `dCapacity` (разный `horizonYears` / `stopPercent` / `withdrawal`) выдают **различные** векторы весов `CVAR` (`‖w_A − w_B‖_1 > 0.03`).
3. **Исключение дубля `bank_deposits` из Σ (`src/shared/__tests__/portfolio-shrinkage.test.ts`, `portfolio-erc.test.ts`):**
   - Матрица 6×6 рыночных классов невырожденна (`det > 0`, `λ_min > 0`), `solveErc` и `solveHrp` выдают `bank_deposits === 0` и `Σ w_market = 1`; `computeReverseStress` (G6) не даёт `NaN`/`Infinity` на рыночном портфеле.
4. **Разделение окон (`src/shared/__tests__/portfolio-gates-run.test.ts`):**
   - На синтетической истории `600` дней с флагом `splitValidationWindow: true` отчёт имеет `validationWindowMode === "split_holdout"`, а изменение доходностей **только в последнем 40% хвосте** меняет `G1/G4`, но **не меняет** веса оптимизаторов `ERC`/`HRP`/`CVAR` (доказательство zero-leakage!).
5. **Единый стресс `TD-42` (`src/shared/__tests__/advisor-optimize.test.ts`):**
   - Результат `optimizeMaxYield` на дефолтном профиле (`5 млн, H=4, stop=10%`) проходит канонический гейт `G5` (`worstLoss ≤ dTest`, без прежнего `10.80% > 6.91%`).
6. **PSD в `perturbedSigmaFrom` + Block bootstrap + `feeDrag` + `as_of`:**
   - На искусственной матрице, где наивный сдвиг `ρ + 0.20` даёт отрицательное собственное значение, `perturbedSigmaFrom` возвращает строго PSD-матрицу (успешное разложение Холецкого на 6×6 блоке).
   - `G2` падает на портфеле с `μ_net = r_req + 0.001` при `feeDrag = 0.003` (`μ_net − feeDrag < r_req`).
   - `isMuSnapshotStale("2026-12-03", "2027-01-15") === true` → `statusAxes.data === "UNVERIFIED"`.

---

## 4. Definition of Done (`AGENTS.md` §9)

- [ ] `npm run typecheck` и `npm run typecheck:node` — exit 0
- [ ] `npm test` — все тесты зелёные (кроме предсуществующего `chart-feed.test.ts:172`, если его не чинят отдельно)
- [ ] `npm run build` и `npm run docs:check` — exit 0
- [ ] Все новые и изменённые файлы **< 300 строк**, все функции **< 80 строк**
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → 0
- [ ] Новых npm-зависимостей: **0**
- [ ] Ручной смок Советника: 3-осевой статус (`Модель / Данные / Исполнение`), `CVaR` реагирует на смену `stopPercent`/`targetCapital`, «Макс. доходность» проходит `G5`, «Подставить веса» работает с новыми ограничениями
- [ ] Поимённый `git add` (WIP владельца не тронут) + список пропущенного и рисков в сдаче
