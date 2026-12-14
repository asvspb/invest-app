# ТЗ: Аудит портфельного ядра — Батч 1 (границы доверия, ребалансировка, округление, DSR)

> **Оговорка о верификации исходных посылок:**
> - Пункты по `server/portfolio-rebalance.ts` (`planId`-снимок/TTL, `POST /rebalance/confirm`, `?cashRub`, фрикции в `plan.after` до `gatesAfter`) не проверялись в численном аудите Sonnet 5.5 (проверены статически по срезу `9501120` и публичному `master`); перед правкой кодер обязан сверить их фактическое состояние на локальном `HEAD`.
> - Возможный двойной учёт `totalFriction` в `src/shared/portfolio-rebalance.ts` (после `TD-38`) **не считается подтверждённым багом** — задача кодера: проверить код на `HEAD` и воспроизвести кейс с большим числом ордеров юнит-тестом; исправлять только при подтверждённом воспроизведении, иначе закрепить регрессионным тестом.
> - Недосходимость `solveMinCvarVector` против LP (0.349% vs 0.2845%, +23%) — подтверждённый факт на снапшоте 2022; причина (размер шага без нормировки) — гипотеза, сама задача закрывается заменой на LP в **Батче 2** и в Батч 1 не входит.

---

## 0. Шаг 0 кодера (обязательно до правок)

1. Выполнить `git status`, `git log -10 --oneline` и `wc -l` по всем файлам из §2 (проверить запас до жёсткого лимита **< 300 строк** на файл и **< 80 строк** на функцию по `AGENTS.md` §6.1).
2. Сверить на локальном `HEAD`:
   - сигнатуру `PATCH /api/portfolio/policies/:id/activate` (если присутствует на `HEAD` — обязательно покрыть серверным гардом наравне с `POST /api/portfolio/policies`);
   - текущую реализацию `buildRebalancePlan` после `TD-38` (`c669c92`), особенно расчёт `plan.after` и `needed - budget - totalFriction`;
   - наличие параллельного WIP владельца — **запрещено** `git add -A` / `git add .`, коммитить строго поимённо.
3. Новые npm-зависимости: **0**. Миграция существующих таблиц SQLite: **не требуется** (если снимки планов хранятся в RAM-кеше с TTL; при выборе SQLite-таблицы — только `CREATE TABLE IF NOT EXISTS`).

---

## 1. Архитектурный разбор & Blast Radius

**Проблемы Батча 1 (P0):**
1. **Сервер доверяет клиентской валидации политик:** `POST /api/portfolio/policies` (и `PATCH /api/portfolio/policies/:id/activate` на `HEAD`) не пересчитывает `runGates`, не проверяет `Σw = 1`, `WEIGHT_BOUNDS`, `INFEASIBLE` и не отклоняет `overallStatus === "FAIL"`. В UI кнопка «Утвердить политику» не заблокирована на `FAIL`, `INFEASIBLE` и в 250-мс окне debounce (`gatesBusy === false` при изменившихся весах).
2. **`plan.after` не нормализован перед `gatesAfter` (G1):** остаточный кэш от целочисленных лотов и фрикций не входит в `plan.after` (`Σ after < 1`), из-за чего G1 (`|Σw − 1| < 1e-4`) ложно падает на валидных планах.
3. **`POST /api/portfolio/rebalance/confirm` доверяет клиентским `orders`:** `GET /rebalance-plan` отдаёт случайный `planId` без сохранения снимка; `POST /confirm` пишет `amountRub`, `estimatedTaxRub`, `feeRub` из тела запроса без сверки с планом и без проверки `gatesAfter`.
4. **Мёртвый Level A (`Cash-Flow First`):** `server/portfolio-rebalance.ts` хардкодит `cashRub: 0`.
5. **Округление `weightsToAllocation` ломает активные ограничения:** метод наибольших остатков может вытолкнуть вес за `WEIGHT_BOUNDS` или нарушить `wᵀD ≤ D_max` / `wᵀμ ≥ r_req` (G1/G2 падают, хотя решатель вернул `feasible: true`).
6. **Ошибка формулы DSR:** `src/shared/portfolio-walkforward.ts:111` использует `(kurt - 3) / 4` вместо `(kurt - 1) / 4` при сыром `kurt` (`kurt = 3` для нормального распределения).

**Blast radius (все файлы соблюдают бюджет < 300 стр.):**
- **Новые модули (для удержания существующих файлов < 300 стр.):**
  - `server/portfolio-policy-guard.ts` (≤ 120 стр.) — серверная валидация весов, профиля и пересчёт `runGates` перед сохранением/активацией политики.
  - `server/portfolio-plan-cache.ts` (≤ 110 стр.) — снимок сгенерированного плана ребалансировки (`planId`, TTL, state-hash лотов и активной политики, сверка ордеров).
- **Изменяемые модули:**
  - `server/portfolio-store.ts`, `server/portfolio-routes.ts`
  - `server/portfolio-rebalance.ts`
  - `src/shared/portfolio-rebalance.ts`
  - `src/shared/portfolio-optimizer.ts`
  - `src/shared/portfolio-walkforward.ts`
  - `src/app/components/useAdvisorGates.ts`, `src/app/components/AdvisorCalculator.vue`
  - `src/app/components/usePortfolioPlan.ts`, `src/app/components/PortfolioPlanPanel.vue`

---

## 2. Детальное ТЗ по модулям

### 2.1. Серверная валидация политик (`server/portfolio-policy-guard.ts`, `server/portfolio-routes.ts`, `server/portfolio-store.ts`)

1. Создать чистый серверный валидатор `validatePolicyForActivation(params)` в `server/portfolio-policy-guard.ts`:
   - Вход: `{ weights, profile, anchorKeyRate, dStop, dBuffer, history }`.
   - Проверки (при любом нарушении — `StoreError(400 | 422, ...)` с явным кодом причины, **запись в БД не создаётся и `is_active` не переключается**):
     1. Все 7 классов из `ASSET_ORDER` — конечные числа `≥ 0`.
     2. `|Σw − 1| ≤ WEIGHT_SUM_TOL` (`1e-4`).
     3. Каждый `w_i` внутри `WEIGHT_BOUNDS[id]` (`low - BOUND_TOL ≤ w_i ≤ high + BOUND_TOL`).
     4. Проверить профиль через `deriveRiskProfile(profile, ...)`:
        - если `feasibility === "INFEASIBLE"` → отказ `422` (`profile_infeasible`);
        - проверить согласованность `dStop` с `min(dCapacity, dTolerance)` (допуск `1e-4`), иначе `400`.
     5. Запустить `runGates({ mode: "express", weights, profile, keyRatePercent: anchorKeyRate, history })` на серверной истории (`assembleHistoryMatrix(readHistoryRows(), buildPresetFallback(), ...)`).
     6. Если `report.overallStatus === "FAIL"` → отказ `422` (`gates_failed`, в теле ответа перечислить `failedGateIds`).
     7. **Важно:** статус `UNVERIFIED` (из-за `G8` в Советнике при отсутствии реального портфеля) **не** блокирует утверждение, если все G1–G7 не `FAIL` и профиль не `INFEASIBLE`.
   - Возвращает **серверно вычисленный** `report` (именно он пишется в `gates_json`, а не клиентский `req.body.gates`).
2. Подключить `validatePolicyForActivation`:
   - в `POST /api/portfolio/policies` до вызова `approvePolicy(...)`;
   - в `PATCH /api/portfolio/policies/:id/activate` (на `HEAD`) — достать политику из БД, прогнать `validatePolicyForActivation` по сохранённым `weights_json` / `profile_json` / `anchor_key_rate`, и только при успехе переключать `is_active`. При отказе транзакция не выполняется.

### 2.2. Блокировка утверждения в UI (`useAdvisorGates.ts`, `AdvisorCalculator.vue`)

1. В `useAdvisorGates.ts`:
   - Ввести состояние `gatesPending = ref(false)` (или выставлять `gatesBusy.value = true` сразу в `schedule()` до истечения `DEBOUNCE_MS = 250`, сбрасывая после прихода актуального `runId`). Устраняет гонку «сменил веса → нажал Утвердить за 250 мс → ушёл старый `report`».
   - Экспортировать вычисляемый признак `canApprove`:
     `!gatesBusy && !approving && canonicalReport !== null && canonicalReport.overallStatus !== "FAIL" && riskThresholds?.feasibility !== "INFEASIBLE"`.
   - В `approveCurrentPolicy` дублировать проверку `canApprove` и выводить понятное inline-сообщение (`policyMessage`), почему утверждение заблокировано.
2. В `AdvisorCalculator.vue`:
   - Кнопку «Утвердить политику» привязать к `:disabled="!canApprove"` с поясняющей подсказкой, если `FAIL` или `INFEASIBLE`. (Помнить о слепом пятне TS 7 в `.vue` — всю логику `canApprove` держать в `useAdvisorGates.ts`!)

### 2.3. Учёт остаточного кэша и фрикций в `plan.after` + проверка `totalFriction` (`src/shared/portfolio-rebalance.ts`)

1. **Сначала аудит `HEAD`:** проверить расчёт `needed - budget - totalFriction` после `TD-38` на сценарии с 15–20 ордерами покупки/продажи. Если комиссия учитывается дважды — исправить; если двойного счёта нет — оформить регрессионным тестом.
2. **Нормализация `plan.after` до `gatesAfter`:**
   - Явно рассчитать:
     - `totalTaxRub` и `totalFeeRub` по всем ордерам плана;
     - `residualCashRub`: фактический свободный денежный остаток после всех продаж (за вычетом налога и комиссий) и покупок (с учётом комиссий).
     - `postTradeCapitalRub = Σ V_i_after + residualCashRub` (уменьшенный на фактические налоги и комиссии).
   - Если `residualCashRub > 0`, включить его в `money_market` при формировании вектора `after` (либо пропорционально/в `money_market` с явным полем `residualCashRub` в `RebalancePlanCore` и пометкой в UI «в т.ч. остаток кэша X ₽»), так чтобы строго выполнялось `|Σ after − 1| < 1e-6` при `postTradeCapitalRub > 0`.
   - В `RebalancePlanCore` добавить поля `residualCashRub: number`, `totalTaxRub: number`, `totalFeeRub: number`.

### 2.4. Серверный снимок плана + проверка `POST /rebalance/confirm` + `?cashRub` (`server/portfolio-plan-cache.ts`, `server/portfolio-rebalance.ts`, `usePortfolioPlan.ts`, `PortfolioPlanPanel.vue`)

1. **`GET /api/portfolio/rebalance-plan?cashRub=<number>`:**
   - Принять опциональный query-параметр `cashRub` (`finite`, `≥ 0`, дефолт `0`; на отрицательное/NaN → `400`). Передать в `buildRebalancePlan({ ..., cashRub })`.
   - После построения плана и расчёта `gatesAfter` сохранить снимок в `server/portfolio-plan-cache.ts` (in-memory `Map` с `TTL = 15 мин`, ограничение размера кеша, напр. 50 записей):
     `{ planId, createdAt, policyVersionId, lotsHash, orders, gatesAfterStatus, feasible }`.
   - `lotsHash`: детерминированный SHA-256 от отсортированного списка `(id, quantity, status, avg_buy_price)` открытых лотов + `policy.id`.
2. **`POST /api/portfolio/rebalance/confirm`:**
   - Найти снимок по `planId`:
     - отсутствует или истёк TTL → `409` (`plan_expired_or_unknown`);
     - `policyVersionId` не совпадает с активной политикой или `lotsHash` изменился → `409` (`portfolio_state_changed`);
     - `!snapshot.feasible` или `snapshot.gatesAfterStatus === "FAIL"` → `422` (`plan_gates_failed`);
     - если клиент передал `orders`, сверить их структурно (длина, `side`, `lotId`, `assetClass`, `accountType`, `quantity`, `amountRub`, `estimatedTaxRub`, `feeRub` в пределах `0.01 ₽`) со снимком — при любом расхождении `409` (`orders_mismatch`); в транзакцию `confirmRebalance` передавать **серверные** `snapshot.orders`, а не клиентские.
   - После успешного `confirmRebalance` удалить `planId` из кеша (защита от повтора сверх `rebalance_confirmations`).
3. **UI (`usePortfolioPlan.ts`, `PortfolioPlanPanel.vue`):**
   - Добавить числовое поле «Свободный кэш для пополнения, ₽» (дефолт `0`, не сохраняется в БД, пересчитывает `GET /api/portfolio/rebalance-plan?cashRub=...` по кнопке «Пересчитать» / Enter).
   - Показывать `residualCashRub` в сводке плана (если `> 1 ₽`).
   - Блокировать кнопку «Подтвердить план» также при `plan.gatesAfter?.overallStatus === "FAIL"`.

### 2.5. Constraint-aware округление до целых процентов (`src/shared/portfolio-optimizer.ts`)

1. Усилить `weightsToAllocation(weights, constraints?)`:
   - По умолчанию сохранять обратную совместимость (если `constraints` не передан — текущий метод наибольших остатков в рамках `[0, 100]`).
   - Если переданы `bounds` (и опционально для `CVAR`: `{ durations, dMax, muNet, rReqNetNom }`):
     1. Сначала выполнить наибольшие остатки с клампом в целочисленные границы `[ceil(low_i * 100), floor(high_i * 100)]`, сохраняя `Σ = 100`.
     2. Если после шага 1 нарушено `duration` или `muNet`, выполнить детерминированный локальный поиск перебросов `±1 п.п.` между парами `(i, j)` внутри целочисленных границ (при 7 классах: до ~50 итераций жадного уменьшения нарушения + минимальной L1-дистанции от `weights`).
     3. В `optimizerAllocation(option, constraints?)` передавать ограничения кандидата; если целочисленная точка всё равно нарушает ограничения, вернуть `null` вместо невалидного портфеля.

### 2.6. Фикс формулы DSR (`src/shared/portfolio-walkforward.ts`)

1. В `deflatedSharpeRatio` (строка 111) заменить `((kurt - 3) / 4)` на `((kurt - 1) / 4)`:
   ```ts
   const denom = Math.sqrt(Math.max(0, 1 - skew * sr + ((kurt - 1) / 4) * sr * sr));
Добавить краткий JSDoc-комментарий, что kurt — сырой эксцесс (3 для нормального распределения, Bailey & López de Prado 2014, eq. 2).
3. Обязательные приёмочные тесты (Vitest)
Серверный отказ (server/__tests__/portfolio-policy-guard.test.ts):
POST /api/portfolio/policies и PATCH /api/portfolio/policies/:id/activate возвращают 4xx и не создают/не активируют запись при:
Σw ≠ 1 (напр. 0.95 или 1.05);
весе вне WEIGHT_BOUNDS (напр. index_equities = 0.45);
INFEASIBLE профиле (dCapacity = 0 при высоком изъятии);
портфеле, проваливающем гейты (overallStatus === "FAIL"), даже если клиент прислал поддельный gates: { overallStatus: "PASS" }.
Валидный портфель со статусом UNVERIFIED (только из-за G8) принимается (201), и в gates_json сохраняется серверный отчёт.
Округление (src/shared/__tests__/portfolio-optimizer.test.ts):
Граничные веса (вплотную к WEIGHT_BOUNDS и на активных ограничениях dMax / rReq): после weightsToAllocation сумма ровно 100, все веса в WEIGHT_BOUNDS, и прогон G1 и G2 не даёт FAIL для feasible решения.
DSR (src/shared/__tests__/portfolio-walkforward.test.ts):
Сверка deflatedSharpeRatio с эталонным ручным значением по Bailey & López de Prado при ненулевом skew и kurt > 3 (напр. sr = 0.1, nObs = 252, trials = 1, skew = -0.5, kurt = 5 → denom = √(1 + 0.05 + 0.01) = √1.06, не √1.055).
Ребалансировка и снимки (src/shared/__tests__/portfolio-rebalance.test.ts, server/__tests__/portfolio-rebalance.test.ts):
plan.after удовлетворяет |Σ after − 1| < 1e-4 при ненулевых налогах, комиссиях и целочисленных лотах; gatesAfter не даёт ложный FAIL по G1.
Кейс с 15+ ордерами на проверку totalFriction (воспроизведение / регрессия).
?cashRub > 0 задействует Level A (reason: "cash_flow") до продаж.
POST /rebalance/confirm отклоняет (409/422): неизвестный/просроченный planId, подменённые amountRub/estimatedTaxRub/feeRub в orders, изменившийся состав лотов, и план с gatesAfter === FAIL.
4. Definition of Done (AGENTS.md §9)

npm run typecheck и npm run typecheck:node — exit 0

npm test — все старые и новые тесты зелёные

npm run build — exit 0

Все новые/изменённые файлы < 300 строк, все функции < 80 строк

grep -rn "as any\|@ts-ignore" src/ server/ → 0

Ручной смок в браузере: Советник (блокировка кнопки при FAIL/debounce, утверждение валидной политики) + Портфель (ввод cashRub, пересчёт плана, residualCashRub, подтверждение)

Поимённый git add (WIP владельца не тронут)

В сдаче кодера — список пропущенного и оставшихся рисков
