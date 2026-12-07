# ТЗ — Итерация 1: расчётное ядро канонической методики и гейты G1–G8

> **Роль документа:** детальное ТЗ архитектора для исполнителя (`docs/ai/coder.md`),
> оформленное по стандарту `AGENTS.md` и `docs/ai/example-spec.md`.
> **Основание:** `docs/portfolio-construction-methodology.md` (коммит `e29120b`),
> `docs/portfolio-lifecycle-architecture.md` (§2.1, §5),
> `docs/investment-plan-v2.md` (предупреждение в шапке о мягкой синтетике в табе «Советник»).
> **Границы Итерации 1:** только чистое расчётное ядро в `src/shared/portfolio-*.ts`,
> тесты в `src/shared/__tests__/portfolio-*.test.ts` и отображение честных гейтов G1–G8
> в существующей вкладке «Советник». SQLite-таблицы портфеля, лоты и серверные маршруты
> `/api/portfolio/*` — вне скоупа (это Итерация 2).

### Резолюции владельца (03.12.2026, обязательны к исполнению)

1. **Фикстуры `portfolio-presets.ts` — только реальные данные.** Никаких искусственно
   «открученных под PASS/FAIL» рядов. Кладётся статический срез реальных исторических
   данных из `scripts/stress_history_fetch.sh` / `backtest_fetch.sh` по окнам 2008, 2014,
   2022 с атрибуцией источника и даты. Тест G3 проверяет воспроизведение реальных
   эталонов (`backtest-2006-reference.md`, `investment-plan-v2.md` §3.2), а не ручной
   фикстуры.
2. **`runBlockBootstrap` — скалярный 1D-ряд.** Сначала дневная матрица сворачивается в
   `r_p[t] = w^T r[t]` (`Float64Array`), блок-бутстрэп крутится по скалярному ряду
   (математически эквивалентно при фиксированных весах, ускорение ~7–10×). В UI — дебаунс
   250 мс, экспресс-режим 1 000 траекторий с явной пометкой и кнопка «Полный прогон
   (10 000)». В тестах — бенчмарк времени.
3. **G8 в Итерации 1 — всегда `UNVERIFIED`, никогда `PASS`.** Агрегация: любой `FAIL` →
   `overallStatus = "FAIL"`; иначе если есть `UNVERIFIED` → `overallStatus = "UNVERIFIED"`
   («не опровергнуто по G1–G7; G8 требует живых лотов и MOEX-скрининга из Итерации 2»).
4. **`buildStressCovariance` — без магических чисел.** Основной режим `"empirical"`:
   оценка `Σ_stress` на подвыборке кризисных дней (`L_mkt ≥ VaR_90%`) и 95-м перцентиле
   63-дневной волатильности по методике §6.2. Параметрический сдвиг
   (`"parametric_fallback"`) — только при < 30 кризисных днях, с явной передачей конфига
   и пометкой режима в результате.
5. **`solveMinCvar` — жёсткие ограничения.** Проекция Дикстры (alternating projections)
   на пересечение симплекса с боксами `[l_i, u_i]` и линейными полупространствами
   `Duration(w) ≤ D_max`, `μ_net^T w ≥ r_req`. Обязательная пост-проверка ограничений с
   возвратом `feasible: boolean` и `violations: string[]` в `OptimizerResult`; при
   неразрешимости G1/G2 честно получают `FAIL`.
6. **`calcRiskCapacity` — каноническая база восстановления.** `r_recovery_net =
   r_f_net(H − 1)` (текущая чистая доходность безрисковой кривой ОФЗ на оставшемся
   горизонте), без надежды на отскок акций. В `D_stop = min(D_cap, D_tol)` идёт строго
   консервативный `D_cap(r_f_net)`.

---

## 🏗 Архитектурный разбор & Blast Radius

**Проблема.**

Вкладке «Советник» (`AdvisorCalculator.vue` + `src/shared/advisor-stress.ts`) не хватает
ядра канонической методики v1.0: для пресета «План v2» она показывает
«Стресс-связка ВЫПОЛНЯЕТСЯ (−8,89 % ≤ −10,5 %)», хотя реальный исторический замер 2022
(12,5–15,0 %) и дневной 2008 (17,85 %) пробивают и `D_test = 10,5 %`, и `D_stop = 12,5 %`
(`docs/investment-plan-v2.md` §3.2).

Нет чистых математических функций для: расчёта реальной/номинальной `r_req` и ALM-контуров
(§4), оценки `Σ_LW`/`Σ_stress` и Euler-вкладов `RC_i` (§6), 4-контурной проверки просадки
и Reverse Stress (§5), робастных оптимизаторов ERC/HRP/CVaR (§7) и формальной таблицы
гейтов G1–G8 (§9).

**Blast radius (проверено по файлам).**

- `src/shared/advisor-types.ts`, `src/shared/advisor-portfolio.ts`,
  `src/shared/advisor-stress.ts`, `src/shared/advisor-tax.ts` — не ломаем существующие
  экспорты и сигнатуры (все 157 существующих тестов должны оставаться зелёными без
  переписывания). Переиспользуем `AssetClassId`, `Allocation`, `ASSET_CLASSES`,
  `ASSET_ORDER`, `applyProgressiveTax` из `src/shared/tax.ts` и налоговые константы из
  `src/shared/advisor-tax.ts`.
- Новые чистые модули (каждый < 300 строк, каждая функция < 80 строк):
  - `src/shared/portfolio-types.ts` — контракты данных и единая неотрицательная конвенция
    риска.
  - `src/shared/portfolio-profile.ts` — `r_req` (Фишер + налог/трение), `D_cap`/`D_stop`/
    `D_test`, Feasibility Gate, ALM Контур А / Контур Б.
  - `src/shared/portfolio-matrix.ts` — плотная линейная алгебра (N ≤ 7): выборочная
    ковариация, корреляции, PSD-проверка, квантили.
  - `src/shared/portfolio-shrinkage.ts` — `Σ_LW` (Ledoit–Wolf) и `Σ_stress`
    (эмпирический режим / явный параметрический fallback).
  - `src/shared/portfolio-stats.ts` — фасад: выборочная коваривация, сборка
    `CovarianceResult`, Euler `RC_i` (волатильность и CVaR), факторные потолки и дюрация.
    Разбиение на `portfolio-matrix.ts` / `portfolio-shrinkage.ts` сделано для правила
    «файл < 300 строк»; публичные имена `computeSampleCovariance`,
    `ledoitWolfShrinkage`, `buildStressCovariance`, `computeEulerRiskBudget`
    реэкспортируются из фасада.
  - `src/shared/portfolio-stress.ts` — 4-контурный стресс-движок (исторические кризисные
    эпизоды с прокси-интервалом, детерминированный стационарный блок-бутстрэп
    Politis–Romano, аналитические шоки по дюрации/выпуклости, замкнутый Reverse Stress
    `r*` и `d_M(r*)`) + сборщик гейтов G1–G8.
  - `src/shared/portfolio-optimizer.ts` — ERC (выпуклая итерация Spinu), HRP
    (корреляционная кластеризация + рекурсивная бисекция), проекционный CVaR-минимизатор
    с ограничениями + бутстрэп-диапазоны весов `[w25, w75]`.
  - `src/shared/portfolio-presets.ts` — калиброванные эталонные параметры классов
    (`μ`, дюрация, выпуклость, исторические кризисные траектории-фикстуры 2008/2014/2022
    на основе `docs/consensus/backtest-2006-reference.md` и
    `docs/investment-plan-v2.md` §3.2).
- UI интеграция (минимальный диф в существующем Vue-табе «Советник»):
  - `src/app/components/AdvisorGatesPanel.vue` — новый компактный SFC (< 180 строк):
    таблица G1–G8 (`PASS`/`FAIL`/`UNVERIFIED`), сравнение весов
    (Текущие vs ERC vs HRP vs CVaR) с кнопками «Применить веса ERC/HRP/CVaR» и
    обязательным дисклеймером фальсификации (§9 методики).
  - `src/app/components/useAdvisor.ts` и `src/app/components/AdvisorCalculator.vue` —
    подключить расчёт `gatesReport` и `optimizerSuggestions` и вывести `AdvisorGatesPanel`.
- Новых npm-зависимостей — **НЕТ**. Все матричные операции (Cholesky, обращение малой
  матрицы 7×7, Ledoit–Wolf, кластеризация, блок-бутстрэп, Spinu ERC) пишутся чистым TS
  без внешних библиотек.
- Серверные файлы (`server/*`) и `index.html` — **НЕ затрагиваются**.

---

## 📋 Детальное ТЗ

### 1. `src/shared/portfolio-types.ts` (целевой объём ~140 строк)

Зафиксировать единую неотрицательную конвенцию потерь (`AGENTS.md` §6.5):

- `LossMagnitude = number` (строго ≥ 0, доля 0..1, например `0.125` = 12.5 %).
- `PreserveMode = "real" | "nominal" | "target"`.
- `GateStatus = "PASS" | "FAIL" | "UNVERIFIED"`.
- `RiskProfileInput`: `capitalRub`, `externalCushionRub`, `horizonYears`,
  `annualNetWithdrawalRub`, `preserveMode`, `expectedInflation` (доля, напр. `0.06`),
  `effectiveTaxRate` (0..0.22), `feeDrag` (≥ 0), `dTolerance` (> 0), `dBuffer`
  (> 0, по умолч. `0.02`), `targetTerminalCapitalRub?`, `asOfDate` (`YYYY-MM-DD`),
  `maxDurationYears`, `maxFxShare`, `maxSingleFactorCvarShare` (по умолч. `0.45`),
  `maxEquityCvarShare` (по умолч. `0.35`).
- `RiskProfileDerived`: `withdrawalRate`, `rReqNetNom`, `rReqGross`, `dCapacity`, `dStop`,
  `dTest`, `feasibility: "ACHIEVABLE_RISK_FREE" | "REQUIRES_RISK_BUDGET" | "INFEASIBLE"`,
  `alm: { contourARub, contourBRub, contourAShare, monthsCovered }`.
- `CovarianceResult`: `{ sample, ledoitWolf, stress, shrinkageDelta, stressMode,
  crisisDays }` (`stressMode` — `"empirical" | "parametric_fallback"`).
- `RiskContributionReport`: `{ volAnnual, cvar95, rcVol: Record<AssetClassId, number>,
  rcCvar: Record<AssetClassId, number>, portfolioDuration, maxFactorCvarShare,
  equityCvarShare }`.
- `ReverseStressResult`: `{ shockVector: Record<AssetClassId, number>,
  mahalanobisDistance: number, passesDistanceGate: boolean }`.
- `GateEvaluation`: `{ id: "G1" | ... | "G8", titleRu: string, status: GateStatus,
  actualRu: string, thresholdRu: string, detailRu: string }`.
- `CanonicalStressReport`: `{ gates: GateEvaluation[], overallStatus: GateStatus,
  disclaimerRu: string, historicalWorstMdd: number, bootstrapProbExceedStop: number,
  bootstrapCvar95Mdd: number, syntheticWorstLoss: number,
  reverseStress: ReverseStressResult, riskBudget: RiskContributionReport }`.
- `OptimizerResult`: `{ method: "ERC" | "HRP" | "CVAR", weights: Weights,
  bandLow: Weights, bandHigh: Weights, expectedNetReturn: number,
  worstStressLoss: number, feasible: boolean, violations: string[] }`.
  `Weights = Record<AssetClassId, number>` — доли 0..1 (не проценты); конвертация в
  `Allocation` (Σ=100) выполняется на границе UI.

### 2. `src/shared/portfolio-profile.ts` (целевой объём ~160 строк)

Реализовать чистые функции:

**`calcRequiredReturn(profile)`:**

- `wRate = profile.annualNetWithdrawalRub / profile.capitalRub` (при `capitalRub <= 0` —
  вернуть нули / ошибку валидации).
- `preserveMode === "real"`: `rReqNetNom = (1 + wRate) * (1 + profile.expectedInflation) - 1`.
- `preserveMode === "nominal"`: `rReqNetNom = wRate`.
- `preserveMode === "target"`: бинарный поиск IRR `r ∈ [-0.5, 2.0]` (60 итераций,
  точность `1e-9`) для
  `Σ_{t=1..H} C_net/(1+r)^t + W_T/(1+r)^H = W_0`.
- `rReqGross = rReqNetNom / (1 - profile.effectiveTaxRate) + profile.feeDrag`.

**`calcRiskCapacity(profile, riskFreeNetReturn)`:**

- `r_recovery_net = riskFreeNetReturn` — каноническая база восстановления
  (`r_f_net(H − 1)`), без надежды на отскок акций.
- Бинарный поиск максимального `D ∈ [0, 0.95]`, при котором остаток после шока в год 1
  `W_1 = W_0 * (1 - D)` с доходностью `r_recovery_net` за `H - 1` лет покрывает
  изъятия `C_net` и целевой остаток (`W_0` в реальном или номинальном выражении, либо
  `targetTerminalCapitalRub`).
- `dStop = Math.min(dCapacity, profile.dTolerance)`.
- `dTest = Math.max(0, dStop - profile.dBuffer)`.

**`evaluateFeasibility(rReqNetNom, riskFreeNetReturn, maxFeasibleNetReturn)`:**

- `rReqNetNom <= riskFreeNetReturn` → `"ACHIEVABLE_RISK_FREE"`.
- `rReqNetNom <= maxFeasibleNetReturn` → `"REQUIRES_RISK_BUDGET"`.
- иначе → `"INFEASIBLE"`.

**`splitAlmContours(profile, contourAYears = 2)`:**

- `contourARub = Math.min(profile.capitalRub, Math.max(0,
  profile.annualNetWithdrawalRub * contourAYears))`.
- `contourBRub = profile.capitalRub - contourARub`.

### 3. `src/shared/portfolio-stats.ts` (целевой объём ~240 строк)

Реализовать чистую линейную алгебру (для `N = 7` классов) и риск-бюджет:

- **`computeSampleCovariance(returnsMatrix)`** — выборочная годовая ковариация
  (252 торговых дня) и средние.
- **`ledoitWolfShrinkage(returnsMatrix)`** — линейный shrinkage к матрице постоянной
  корреляции `F` с аналитической формулой оптимального `δ* ∈ [0, 1]`
  (Ledoit & Wolf, 2004, *Honey, I Shrunk the Sample Covariance Matrix*).
- **`buildStressCovariance(sigmaLw, returnsMatrix, config?)`**:
  - Режим по умолчанию `"empirical"`: кризисные дни — `L_mkt ≥ VaR_90%` (прокси рынка —
    `index_equities`), ковариация оценивается прямо на этих днях, волатильности
    масштабируются 95-м перцентилем скользящей 63-дневной волатильности (методика §6.2).
  - `"parametric_fallback"` — только если кризисных дней < 30; параметры `lift` и
    `volMultiplier` передаются явным конфигом, режим и число кризисных дней возвращаются
    в результате. Скрытых магических чисел нет.
- **`computeEulerRiskBudget(weights, sigma, scenarioReturns, durations, alpha = 0.95)`**:
  - `σ_p = √(w^T Σ w)`, `RC_i^{vol} = w_i * (Σ w)_i / (w^T Σ w)` (гарантировать
    `Σ RC_i = 1` при `σ_p > 0`);
  - по матрице сценариев `scenarioReturns`: найти порог `VaR_α(w)`, выбрать хвост
    `{s : L_s(w) ≥ VaR_α(w)}`, вычислить `CVaR_α(w)` и
    `RC_i^{CVaR} = w_i * mean(-r_{s,i} | s ∈ tail) / CVaR_α(w)`;
  - `portfolioDuration = Σ w_i * durations[i]`.

### 4. `src/shared/portfolio-stress.ts` (целевой объём ~260 строк)

**Детерминированный PRNG (`mulberry32(seed)`):** обязателен, чтобы блок-бутстрэп давал
100 % воспроизводимые результаты в тестах и UI (никакого `Math.random()`!).

**Контур 1 — исторический дневной стресс (`evalHistoricalDrawdown`):**

- Принимает дневные TR-траектории кризисных эпизодов + прокси-дисконты замещающих
  `{0, 0.20, 0.35}` (калиброванные эталонные эпизоды в `portfolio-presets.ts`).
- Считает `MDD = max_t ((peak_t - V_t) / peak_t)` (≥ 0) и возвращает худшее значение по
  всем прогонам (`worstMdd`).

**Контур 2 — стационарный блок-бутстрэп Politis–Romano (`runBlockBootstrap`):**

- Сначала дневная матрица сворачивается в скалярный ряд `r_p[t] = w^T r[t]`
  (`Float64Array`); бутстрэп крутится по 1D-ряду (эквивалентно при фиксированных весах,
  ускорение ~7–10×).
- `paths = 1_000` в экспресс-режиме UI (с явной пометкой), 2 000 — по умолчанию,
  конфигурируемо до `10_000` (полный прогон/тесты), `avgBlockLen = 21`,
  горизонт `H * 252` дней, детерминированный `seed = 20261202`.
- Геометрическая длина блока: на каждом шаге с вероятностью `1 / avgBlockLen` выбираем
  новый случайный старт, иначе продолжаем следующий день (с циклическим переносом).
- Возвращает `probExceedStop = P(MDD > dStop)` и `cvar95Mdd = mean(top 5 % MDD)`.
- В UI — дебаунс 250 мс; в тестах — бенчмарк времени, чтобы 1 000 путей укладывались в
  бюджет отклика.

**Контур 3 — калиброванная аналитическая матрица шоков (`runCalibratedStress`):**

- 7 сценариев из §5.3 методики: процентный шок +300 б.п. по фактической дюрации и
  выпуклости `ΔP/P = -D_mod * Δy + 0.5 * Conv * Δy²`, акции −50 %, кредитный спред
  +400 б.п., инфраструктурный (замещающие −30 %, акции −25 %), корреляционный кризис
  (калиброванный по хвосту 2008/2022), инфляционно-девальвационный (реальная потеря),
  риск реинвестирования −400 б.п.
- Все потери возвращаются в неотрицательной конвенции `loss ≥ 0`.

**Контур 4 — замкнутый Reverse Stress (`computeReverseStress`):**

- Решает `Σ_stress · z = w` (через разложение Холецкого `L L^T = Σ_stress`, без
  нестабильного прямого обращения), получает `varW = w^T Σ_stress w`.
- `r* = μ − ((dStop + w^T μ) / varW) · (Σ_stress w)`.
- Расстояние Махаланобиса:
  `d_M(r*) = |dStop + w^T μ| / √(varW)` (точная алгебраическая форма для линейной
  границы — проверить эквивалентность с `√((r* - μ)^T Σ_stress^{-1} (r* - μ))` в тесте!).
- `passesDistanceGate = d_M(r*) >= 2.5`.

**Сборщик гейтов `evaluateGates(inputs)` (G1–G8):**

| Гейт | Критерий |
|---|---|
| G1 | `\|Σ w - 1\| < 1e-4`, `0 <= w_i <= u_i`, `Duration <= D_max`, `FX <= FX_max`, `maxFactorCvar <= 0.45`, `equityCvar <= 0.35` |
| G2 | `expectedNetReturn >= rReqNetNom` |
| G3 | `historicalWorstMdd <= dTest` |
| G4 | `probExceedStop <= 0.05 && cvar95Mdd <= dTest` |
| G5 | `syntheticWorstLoss <= dTest` |
| G6 | `reverseStress.mahalanobisDistance >= 2.5` |
| G7 | пертурбация (`μ - 1 SE`, `ρ + 0.20`) даёт `perturbedWorstLoss <= dStop` |
| G8 | в Итерации 1 всегда `UNVERIFIED` (никогда `PASS`): живых лотов и MOEX-скрининга ещё нет; причина — `shortcut: TD-22` |

**Агрегация `overallStatus`:** любой `FAIL` → `"FAIL"`; иначе если есть `UNVERIFIED` →
`"UNVERIFIED"` («не опровергнуто по G1–G7; G8 требует живых лотов и MOEX-скрининга из
Итерации 2»); иначе `"PASS"`.

**Обязательный `disclaimerRu`:**
«Статус PASS по гейтам G1–G8 означает отсутствие опровержения в рамках заданной модели и
допущений, но не является доказательством будущей доходности или устойчивости».

### 5. `src/shared/portfolio-optimizer.ts` (целевой объём ~240 строк)

Реализовать 3 робастных оптимизатора + бутстрэп-диапазоны:

- **`solveErc(sigma, riskBudgets, bounds)`** — выпуклая задача Spinu (2013):
  покоординатный спуск / Ньютон по `y_i > 0` (сходимость за < 100 итераций до `1e-8`),
  нормализация `w = y / Σ y`, проекция на `[l_i, u_i]`.
- **`solveHrp(sigma, assetOrder)`** — Hierarchical Risk Parity (López de Prado 2016):
  матрица расстояний `d_{ij} = √(0.5 * (1 - ρ_{ij}))`, агломеративная кластеризация
  (single-linkage для 7×7), квази-диагонализация, рекурсивная бисекция по обратной
  дисперсии кластеров.
- **`solveMinCvar(scenarioReturns, muNet, rReqNetNom, durations, dMax, bounds)`** —
  проекция Дикстры (alternating projections) на пересечение симплекса, боксов
  `[l_i, u_i]` и полупространств `Duration(w) ≤ D_max`, `μ_net^T w ≥ r_req`; внутри —
  субградиентный спуск по `CVaR_{95 %}(w)`. После оптимизации обязательна пост-проверка:
  `feasible: boolean`, `violations: string[]`; при неразрешимости G1/G2 получают `FAIL`.
- **`computeBootstrapWeightBands(method, returnsMatrix, seed, samples = 40)`** —
  ресэмплинг интерквартильных диапазонов `[w_25, w_75]` (детерминированный seed).

### 6. `src/shared/portfolio-presets.ts` (целевой объём ~160 строк)

Калиброванная таблица параметров 7 классов (`AssetClassId`) на основе
`docs/investment-plan-v2.md` (срез 27.11.2026) и
`docs/consensus/backtest-2006-reference.md`: ожидаемые `μ_gross`/`μ_net`, дюрация,
выпуклость, годовые волатильности и корреляционная матрица, а также **статический срез
реальных исторических дневных рядов** по окнам 2008, 2014, 2022 из
`scripts/stress_history_fetch.sh` / `backtest_fetch.sh` с атрибуцией источника и даты.
Никаких искусственно «открученных под PASS/FAIL» рядов: тест G3 воспроизводит реальные
эталоны `backtest-2006-reference.md` и `investment-plan-v2.md` §3.2, а не подгонку.

Оставить маркер
`// shortcut: TD-22 — калиброванные эталонные ряды вместо живого /api/portfolio/history-matrix
(подключается в Итерации 2) → docs/tech-debt.md`
и занести запись TD-22 в `docs/tech-debt.md`.

### 7. UI в «Советнике»: `AdvisorGatesPanel.vue`, `useAdvisor.ts`, `AdvisorCalculator.vue`

- **`useAdvisor.ts`:** вычислять `canonicalReport` (`evaluateGates`) и `optimizerOptions`
  (ERC, HRP, CVAR) реактивно от `allocation` и `inputs` (дебаунс не нужен при
  `paths = 2000`, расчёт < 30 мс; если заметна задержка — мемоизировать по ключу весов).
- **`AdvisorGatesPanel.vue`:**
  - плашка общего статуса (`PASS` / `FAIL` / `UNVERIFIED`) + явный дисклеймер фальсификации;
  - компактная таблица 8 строк (G1–G8: статус, факт, порог);
  - блок «Кандидаты оптимизатора» (ERC, HRP, CVaR) с диапазонами долей и кнопкой
    «Подставить веса» (меняет `allocation` в «Советнике», не трогая сохранённый план).
- **`AdvisorCalculator.vue`:** разместить `<AdvisorGatesPanel>` сразу после
  `AdvisorStopBinding`, чтобы пользователь видел честный `FAIL` по G3/G5 для пресета
  «План v2» рядом со старым блоком v4.

---

## 🛡 Граничные случаи & Защита архитектуры

- **Нулевой или отрицательный капитал / `horizonYears < 1`:** не возвращать `NaN`/`Infinity`;
  явный guard и статус `"INFEASIBLE"` / `FAIL`.
- **Вырожденная ковариация** (`σ_p = 0`, например 100 % в кэш/вклады): `RC_i` возвращает 0
  по всем классам (не `NaN`), `d_M(r*)` возвращает `Infinity` (`passesDistanceGate = true`).
- **Неразрешимая цель** (`r_req_net_nom > max(μ_net)`): `evaluateFeasibility` возвращает
  `"INFEASIBLE"`, `solveMinCvar` не падает, а возвращает портфель с минимальным CVaR и
  `G2 = FAIL`.
- **Невалидная дата `asOfDate`** или дата в будущем: `G8 = UNVERIFIED` / `FAIL`, без
  бросания исключений.
- **Проверка равенства весов:** все оптимизаторы нормализуют `Allocation` к целым процентам
  (`Σ = 100`) через метод наибольших остатков (переиспользовать принцип из
  `normalizeAllocation`), сохраняя точные доли 0..1 для математической проверки G1.
- **Детерминизм:** все бутстрэп-функции обязаны принимать `seed: number` — запрещён
  `Math.random()`.

---

## 🧪 Проверочные кейсы (Vitest, писать до/вместе с кодом)

Добавить тест-файлы в `src/shared/__tests__/`:

**`portfolio-profile.test.ts`:**

- `W_0 = 25_000_000`, `C_net = 600_000`, `π_e = 0.06`, `τ_eff = 0.10`, `f_drag = 0.003`,
  `preserve = "real"` (числа — условный учебный тест-фикстура, не конфигурация владельца;
  реальный профиль — env `PROFILE_*`):
  - `w_rate = 0.024`;
  - `rReqNetNom = 1.024 * 1.06 - 1 = 0.08544` (8.54 %, допуск ±1e-5);
  - `rReqGross = 0.08544 / 0.90 + 0.003 = 0.097933` (9.79 %, допуск ±1e-5).
- `preserve = "nominal"`: `rReqNetNom = 0.024`.
- `dTolerance = 0.125`, `dBuffer = 0.02`, при `dCapacity >= 0.125` → `dStop = 0.125`,
  `dTest = 0.105`.
- `splitAlmContours` при `contourAYears = 2`: `contourARub = 1_200_000`,
  `contourBRub = 23_800_000`.

**`portfolio-stats.test.ts`:**

- `ledoitWolfShrinkage`: `δ* ∈ [0, 1]`, матрица `Σ_LW` симметрична и положительно
  определена (`w^T Σ_LW w > 0`).
- `computeEulerRiskBudget`: для произвольного `w` (`Σ w_i = 1`) сумма `Σ RC_i^{vol} = 1`
  (±1e-6) и сумма `Σ RC_i^{CVaR} = 1` (±1e-6).
- Наивный портфель 60 % ОФЗ / 40 % акции: вклад акций в волатильность
  `RC_eq^{vol} > 0.75` (проверка тезиса из `docs/analysis-60-40-vs-canonical.md`).

**`portfolio-stress.test.ts`:**

- `computeReverseStress`: проверка алгебраического тождества `−w^T r* ≈ dStop` (±1e-6) и
  совпадения `d_M(r*)` с прямой формой `√((r* - μ)^T Σ^{-1} (r* - μ))` (±1e-5).
- Детерминизм блок-бутстрэпа: два вызова с одинаковым seed возвращают бит-в-бит одинаковые
  `probExceedStop` и `cvar95Mdd`.
- Ключевой регрессионный тест плана v2.2 (6/40/15/15/9/15/0, `dStop = 0.125`,
  `dTest = 0.105`): гейт G3 (исторический дневной стресс) **обязан** вернуть `FAIL`
  (`historicalWorstMdd > 0.105`), а `overallStatus` **обязан** быть `FAIL`.
- Консервативный портфель без акций (50 % ФДМ / 25 % ОФЗ / 5 % корп / 5 % зам /
  10 % золото / 0 % акции / 5 % вклады): G3, G5, G6 возвращают `PASS`.

**`portfolio-optimizer.test.ts`:**

- `solveErc`: для равных `riskBudgets = 1/N` на матрице без жёстких границ все
  `RC_i^{vol}` равны `1/N` с точностью ±0.01.
- `solveHrp`: веса неотрицательны, `Σ w_i = 100`, актив с меньшей волатильностью получает
  больший вес, чем актив с высокой волатильностью при равных корреляциях.
- `solveMinCvar`: итоговый `CVaR_{95 %}` строго меньше или равен `CVaR_{95 %}`
  равновесного портфеля и удовлетворяет `Duration(w) ≤ D_max`.
- `computeBootstrapWeightBands`: для каждого класса `bandLow[i] <= weights[i] <= bandHigh[i]`
  (или интерквартильный диапазон корректен `bandLow[i] <= bandHigh[i]`).

---

## ✅ Definition of Done (из `AGENTS.md` §9)

- [ ] `npm run typecheck` и `npm run typecheck:node` — exit 0.
- [ ] `npm test` — все старые 157 тестов + новые тесты `portfolio-*.test.ts` зелёные.
- [ ] `npm run build` succeeds (`dist/` + `dist/server/server.js`).
- [ ] Все новые/изменённые файлы < 300 строк, все функции < 80 строк.
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → 0 совпадений.
- [ ] Новых зависимостей в `package.json` не добавлено.
- [ ] В `docs/tech-debt.md` занесена запись TD-22 (калиброванные фикстурные ряды до
      подключения `/api/portfolio/history-matrix` в Итерации 2) с маркером `shortcut:`
      в `portfolio-presets.ts`.
- [ ] Ручная проверка UI во вкладке «Советник»:
  - пресет «План v2» показывает честный `FAIL` по G3 и общий вердикт с дисклеймером
    фальсификации;
  - кнопки подстановки ERC / HRP / CVaR обновляют таблицу долей и пересчитывают гейты
    G1–G8 без ошибок в консоли.
- [ ] Реплика исполнителя содержит список пропущенного и оставшихся рисков
      (`AGENTS.md` §9).
