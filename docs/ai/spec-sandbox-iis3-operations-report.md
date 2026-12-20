# ТЗ: Пошаговый отчёт по операциям на ИИС-3 (и БС) в «Модельном конструкторе» (Sandbox)

> **Статус:** утверждено владельцем (3 вопроса решены, 7 уточнений внесены) — готово к запуску Этапа 1
> **База анализа:** HEAD `7d2eb5d` (`feat(sandbox): кнопка «План входа в портфель» с графиком входа в модалке`)
> **Свободный TD-ID:** `TD-70` (последний занятый в `docs/tech-debt.md` — `TD-69`)
> **Роль:** Principal Architect & TechLead (`invest-architect`)

---

## 0. Запрос владельца

> «нужен формат отчета по каждому шагу опреций на иис3. с момента внесено, до момента вывод. первоначальные распеределение, помесячные расчеты, выплаты, реинвестирование - все показать досконально»

Контекстный кейс владельца (ориентир для тестов и UX):
- ИИС-3, капитал `20 000 000 ₽`, горизонт `5 лет`.
- Корзина: `LQDT` (10%), `GLDRUB_TOM` (10%), ОФЗ 26254 `SU26254RMFS1` (70%, поэтапный вход ~1 год через буфер ФДМ `rBuf = avgKeyRate - 0.29%`), ОФЗ 29018 `SU29018RMFS7` (10%, флоатер RUONIA).

Требуемые разделы отчёта:
1. **Первоначальное распределение** (внесение, целевые/фактические доли, лоты, цена/НКД, кэш-остаток, парковка отложенных траншей в буфер ФДМ).
2. **Помесячные расчёты** (динамика буфера ФДМ, входы траншей по кривой КС, начисления/переоценка активов, выплаты и налоги по месяцам).
3. **Выплаты** (купоны, дивиденды, амортизации, погашения).
4. **Реинвестирование** (какая сумма после налога, куда и под какую ставку по кривой КС / `reinvestMode` уходит каждая выплата, и какой доход даёт к концу горизонта).
5. **Вывод / закрытие** (продажа длинных бумаг до погашения, налоги и льготы ИИС-3 / ЛДВ / ст. 217 п. 17.1, финальный кэш, сверка 1:1 с `netFinalRub`).

---

## 1. 🏗 Архитектурный разбор & Blast Radius

### 1.1 Фактическое состояние подсистемы (`wc -l`)

| Файл | Строк | Риск лимита (< 300) | Изменение |
|---|---:|---|---|
| `src/shared/sandbox-types.ts` | 246 | низкий | не трогать (контракты отчёта — в новый файл) |
| `src/shared/sandbox-sim.ts` | 157 | низкий | **минимальная правка**: экспорт `runCoreSimulationDetailed` (без изменения поведения `simulateSandboxPortfolio`) |
| `src/shared/sandbox-tax-ledger.ts` | 267 | **средний** | **минимальная правка** (≤ 25 строк): опциональный `collectTrace?: boolean` для возврата `reinvestTrace` без дублирования формул |
| `src/shared/sandbox-staged-flows.ts` | 251 | низкий | не трогать (`entrySchedule` уже содержит все транши, `allocatedAtStartRub`, `bufferGrossRub`, `dirtyPriceRub`, `lots`, `quantity`, `executed`) |
| `src/shared/sandbox-instrument-flows.ts` | 295 | **высокий (на пределе)** | **НЕ ТРОГАТЬ** |
| `src/shared/sandbox-floater-flows.ts` | 102 | низкий | не трогать |
| `src/shared/sandbox-bond-exit.ts` | 70 | низкий | не трогать |
| `src/shared/sandbox-entry-plan.ts` | 151 | низкий | не трогать (переиспользовать `DEFAULT_BUFFER_TER`) |
| `src/app/components/useSandboxPortfolio.ts` | 174 | низкий | **минимальная правка**: вернуть хелпер `buildCurrentReportInput()` (или `currentSimInput: ComputedRef<SandboxSimInput>`), чтобы отчёт строился **лениво** |
| `src/app/components/SandboxSummaryPanel.vue` | 156 | низкий | кнопка «Пошаговый отчёт (ИИС-3)» + монтирование `SandboxReportModal.vue` |
| `src/app/components/ui/AppModal.vue` | 73 | низкий | опциональный проп `wide?: boolean` (обратно совместимый) |
| `src/styles/sandbox.css` | 217 | низкий | не раздувать; новые стили → `src/styles/sandbox-report.css` |

Потребители `simulateSandboxPortfolio` / `runTaxLedger` / `computeInstrumentFlows` (проверено `grep -rn`):
- `src/app/components/useSandboxPortfolio.ts` (2 вызова `simulateSandboxPortfolio`: основной и `lumpSumCompare`)
- `src/shared/__tests__/sandbox-{sim,floater,key-rate,macro,entry-plan}.test.ts`

### 1.2 Ключевое архитектурное решение: единый источник правды (SSOT)

1. **Никакого пересчёта формул в генераторе отчёта или во Vue.**
   `simulateSandboxPortfolio` внутри вызывает `runCoreSimulation`. В `src/shared/sandbox-sim.ts` выделяется `runCoreSimulationDetailed(input, collectTrace)`:
   - `simulateSandboxPortfolio(input)` продолжает работать **без изменений** (не тащит тяжёлый журнал на каждый тик ползунков — сейчас он запускается 3–4 раза на каждое изменение ввода!).
   - `buildSandboxOperationsReport(input)` в новом `src/shared/sandbox-report.ts` вызывает `runCoreSimulationDetailed(input, true)` и строит отчёт **строго из уже посчитанных `flows`, `ledgerOut`, `result`, `entryPlanBase`**.
2. **Важное открытие по `buffer_gain` на ИИС-3** (`src/shared/sandbox-staged-flows.ts:186`):
   - В `state.events` событие `buffer_gain` пушится **только для `row.account === "bs"`** (на ИИС-3 прибыль буфера учитывается одной суммой через `row.bufferGainRub` в конце срока в `runTaxLedger`).
   - Поэтому генератор отчёта **обязан** строить операции `buffer_park` и `buffer_release` напрямую из `flow.entrySchedule` (где есть `allocatedAtStartRub`, `bufferGrossRub`, `entryDate`, `lots`, `dirtyPriceRub`, `executed`), а не полагаться на `flow.events`. При этом в сверке прибыль буфера считается **один раз** (в составе `terminalProceedsGrossRub` / `grossFinalRub`).
3. **Учёт нецелочисленного округления (rounding drift):**
   - В `SandboxSimResult` и `SandboxRowResult` значения проходят через `Math.round(...)`. Сумма округлённых строк может расходиться с округлённым итогом на ±1..N ₽.
   - Сверка `reconciliation` выполняется **в float (до `Math.round`)** с допуском `|diff| < 0.01 ₽` → `isExactMatch = true`. Отдельно сохраняется `roundingDiffRub` для честной сноски в UI.
4. **Помесячные расчёты — прозрачная маркировка:**
   - Инструменты `fund_mm`, `fund_gold`, `spot_gold`, `fund_other` и парковочный буфер ФДМ в текущем ядре считаются закрытой формулой `base * (1 + r)^t`.
   - Помесячная таблица (`monthlyTimeline`) — **аналитическая проекция**, согласованная с точным итогом на `endDate`, с явным дисклеймером и записью `TD-70` в `docs/tech-debt.md`. Она **не** участвует в суммировании операций сверки `reconciliation`.
5. **Осторожно с `.vue`:** TypeScript 7 (`pnpm typecheck`) не проверяет `<script setup>` и шаблоны `.vue`. Вся логика фильтрации/агрегации/экспорта — в `.ts` (`src/shared/sandbox-report*.ts`).

---

## 2. План этапов (задача > 4 сущностей — раздельные коммиты)

| Этап | Содержание | Коммитится отдельно? |
|---|---|---|
| **Этап 1: Ядро и контракты** | `sandbox-report-types.ts`, минимальная трассировка `reinvestTrace` в `sandbox-tax-ledger.ts` (без выхода `runTaxLedger` за 80 строк), экспорт `runCoreSimulationDetailed` в `sandbox-sim.ts`, генератор `sandbox-report.ts` (операции + сверка 1:1) и `sandbox-report-monthly.ts` (помесячные срезы 0..60) + юнит-тесты сверки 1:1 `src/shared/__tests__/sandbox-report.test.ts` + запись `TD-70` в `docs/tech-debt.md` | Да |
| **Этап 2: Чистые экспортёры** | `src/shared/sandbox-report-export.ts` (CSV UTF-8+BOM `;`, Markdown, JSON) + тесты в `src/shared/__tests__/sandbox-report-export.test.ts` | Да |
| **Этап 3: UI-модалка и интеграция** | `wide?` в `AppModal.vue`, `SandboxReportOpsTab.vue`, `SandboxReportMonthlyTab.vue`, `SandboxReportModal.vue`, `src/styles/sandbox-report.css`, подключение в `useSandboxPortfolio.ts` и `SandboxSummaryPanel.vue` | Да |

Новые зависимости и изменения на сервере/SQLite **не требуются**.

---

## 3. 📋 Детальное ТЗ по файлам

### 3.1 `src/shared/sandbox-report-types.ts` (новый, < 180 строк)

Определить чистые контракты (без импортов Vue/DOM):

- `SandboxOperationKind`:
  `"deposit" | "buy" | "buffer_park" | "buffer_release" | "coupon" | "dividend" | "amortization" | "redemption" | "reinvest" | "tax_annual" | "sell_exit" | "tax_terminal" | "withdraw"`
- `SandboxReportScope`: `"all" | "iis3" | "bs"`
- `SandboxReinvestTraceItem`:
  `rowIndex`, `secid`, `account`, `sourceDate`, `yearIndex`, `tYears`, `sourceKind` (`"coupon" | "dividend"`), `grossAmountRub`, `taxWithheldRub`, `netReinvestedRub`, `rateAnnualFraction`, `rateMode` (`SandboxReinvestMode`), `horizonDeltaYears`, `growthToEndRub`, `endValueRub`.
- `SandboxInitialAllocationRow`:
  `secid`, `shortName`, `kind`, `account`, `targetWeightPercent`, `actualWeightPercent`, `targetRub`, `initialLots`, `initialQuantity`, `dirtyPriceRub`, `dirtyLotCostRub`, `investedAtStartRub`, `parkedInBufferRub`, `uninvestedCashRub`, `isStaged`, `noteRu`.
- `SandboxOperationRow`:
  `seq`, `date`, `monthIndex`, `yearIndex`, `account` (`SandboxAccount | "portfolio"`), `secid` (`string | null`), `shortName` (`string | null`), `kind`, `labelRu`, `amountRub` (знак/модуль в соответствии с типом), `quantity` (`number | null`), `priceRub` (`number | null`), `ratePercent` (`number | null`), `taxRub` (`number`), `reinvestGainRub` (`number`), `detailsRu`.
- `SandboxMonthlySnapshotRow`:
  `monthIndex` (`0..totalMonths`), `date`, `keyRatePercent`, `bufferBalanceRub`, `securitiesValueRub`, `reinvestPoolRub`, `cashBalanceRub`, `portfolioValueRub`, `monthCouponsRub`, `monthDividendsRub`, `monthPrincipalRub`, `monthTaxRub`, `trancheEntriesCount`, `eventsSummaryRu`.
- `SandboxReportReconciliation`:
  `capitalRub`, `investedExactRub`, `uninvestedCashExactRub`, `couponsAndDivsExactRub`, `terminalProceedsExactRub`, `reinvestGainExactRub`, `grossFinalExactRub`, `totalTaxExactRub`, `netFinalExactRub`, `simGrossFinalRub`, `simTotalTaxRub`, `simNetFinalRub`, `diffGrossRub`, `diffTaxRub`, `diffNetRub`, `roundingDiffRub`, `isExactMatch`.
- `SandboxOperationsReport`:
  `asOfDate`, `endDate`, `horizonYears`, `capitalRub`, `reinvestMode`, `taxScaleMode`, `entryMode`, `iisTermStatus`, `macroSummary`, `initialAllocations`, `operations`, `reinvestTrace`, `monthlyTimeline`, `reconciliation`, `warningsRu`, `notesRu`.

### 3.2 `src/shared/sandbox-tax-ledger.ts` (правка ≤ 25 строк; итог < 295 строк; `runTaxLedger` ≤ 80 строк)

- Интерфейс `SandboxReinvestTraceItem` живёт в `sandbox-report-types.ts` (в `sandbox-tax-ledger.ts` — только `import type`).
- Добавить в `LedgerSimOutput` опциональное поле `reinvestTrace?: SandboxReinvestTraceItem[]`.
- `runTaxLedger` сейчас занимает 78 из 80 строк (`190–267`): не раздувать её — прокинуть опциональный `collectTrace?: boolean` напрямую в `processAnnualReinvest` и в `return` одной строкой.
- Внутри `processAnnualReinvest`: при `collectTrace === true` для каждого `ev` (`ev.kind !== "buffer_gain"`) записывать фактические уже вычисленные числа:
  - `grossAmountRub = ev.amountRub`
  - `taxWithheldRub = taxedAtSource ? ev.amountRub * ratio : 0`
  - `netReinvestedRub = netAmt`
  - `rateAnnualFraction = fwd` (из `reinvestRateForEvent`)
  - `horizonDeltaYears = dt`
  - `growthToEndRub = growth`
  - `endValueRub = netAmt + growth`
- **Поведение по умолчанию** (когда `collectTrace` не передан) — 100% неизменно.

### 3.3 `src/shared/sandbox-sim.ts` (правка ≤ 20 строк; итог < 180 строк)

- Выделить интерфейс `CoreSimulationDetailed`:
  `{ result: Omit<SandboxSimResult, "checkpoints">; flows: InstrumentFlowOutput[]; ledgerOut: LedgerSimOutput; input: SandboxSimInput }`.
- Экспортировать `runCoreSimulationDetailed(input: SandboxSimInput, collectTrace = false): CoreSimulationDetailed`.
- `runCoreSimulation(input)` становится тонкой обёрткой `return runCoreSimulationDetailed(input, false).result`.
- **Никаких** изменений в расчётах `simulateSandboxPortfolio`.

### 3.4 `src/shared/sandbox-report.ts` (операции + сверка 1:1) и `src/shared/sandbox-report-monthly.ts` (помесячные срезы 0..60) — оба новых, каждый < 250 строк

Сразу разделить, чтобы не пробить лимит `< 300` строк: `sandbox-report.ts` строит распределение, журнал операций и сверку 1:1; `sandbox-report-monthly.ts` строит `monthlyTimeline`.

Чистая функция `buildSandboxOperationsReport(input: SandboxSimInput): SandboxOperationsReport`.

Алгоритм (псевдокод):
1. Вызвать `detailed = runCoreSimulationDetailed(input, true)`.
2. **Первоначальное распределение (`initialAllocations`)**:
   - Для каждого `flow` в `detailed.flows`:
     - `targetRub = safeCapital * (flow.targetWeightPercent / 100)`.
     - Если есть `entrySchedule` (staged-режим):
       - `t0Item = entrySchedule.find(i => i.offsetMonths === 0)`
       - `investedAtStartRub = t0Item ? t0Item.lots * flow.dirtyLotCostRub : 0`
       - `parkedInBufferRub = sum(item.allocatedAtStartRub for item in entrySchedule where item.offsetMonths > 0)`
       - `initialLots = t0Item?.lots ?? 0`, `initialQuantity = t0Item?.quantity ?? 0`
     - Иначе:
       - `investedAtStartRub = flow.investedRub`, `parkedInBufferRub = 0`, `initialLots = flow.lots`, `initialQuantity = flow.quantity`.
3. **Журнал операций (`operations`)**:
   - `t = 0`: `deposit` на `safeCapital` (`account: "portfolio"`).
   - Для каждого `flow`:
     - Если `initialLots > 0`: `buy` на `investedAtStartRub` (цена `dirtyPriceRub`, кол-во `initialQuantity`).
     - Если есть отложенные транши (`entrySchedule`, `offsetMonths > 0`):
       - Операции буфера (`buffer_park` / `buffer_release` / незавершённый остаток) строить **из `flow.entrySchedule` для обоих счетов (`iis3` и `bs`)**, игнорируя `ev.kind === "buffer_gain"` в журнале операций, чтобы не допустить двойного счёта на БС.
       - На `t = 0`: `buffer_park` на `item.allocatedAtStartRub` с пояснением `Буфер ФДМ (КС − 0,29%)`.
       - На `item.entryDate`:
         - `buffer_release` на `item.bufferGrossRub` (в `detailsRu` показать тело `allocatedAtStartRub` и прирост `bufferGrossRub - allocatedAtStartRub`, плюс расчётную ставку буфера).
         - Если `item.executed && item.lots > 0`: `buy` на `item.lots * item.dirtyPriceRub * spec.lotSize` (с `item.entryYtmPercent`). Копеечный остаток `leftover_k = bufferGrossRub - cost` (`sandbox-staged-flows.ts:197, 204`) попадает в `exitMarketValueRub` (не в `uninvestedCashRub`) — обязательно отразить его отдельной строкой/пометкой в журнале.
         - Если `!item.executed` (`entryDate >= endDate`, `sandbox-staged-flows.ts:166–173`): `bufGross` остаётся в буфере до `endDate` и должен быть отражён в журнале, чтобы сверка не разошлась.
   - Для каждого `ev` в `flow.events`:
     - `"coupon"` → `coupon` (пометить флоатер, если `spec.couponModel === "floating"`).
     - `"dividend"` → `dividend`.
     - `"principal"` → если `ev.date === spec.matDate` → `redemption`, иначе `amortization`. **Важно:** события `principal` уже входят в `terminalProceedsGrossRub = principalPaidInsideRub + exitMarketValueRub` — терминальной оценкой бумаг в отчёте должна идти **строго `exitMarketValueRub`**, иначе `principal` учтётся дважды.
     - (`"buffer_gain"` в `operations` игнорируется — он уже раскрыт через `flow.entrySchedule` / `buffer_release`.)
   - Для каждого `tr` в `detailed.ledgerOut.reinvestTrace ?? []`:
     - Если `reinvestMode !== "none"` и `tr.netReinvestedRub > 0`:
       - `reinvest` на дату `tr.sourceDate`: `amountRub = tr.netReinvestedRub`, `ratePercent = tr.rateAnnualFraction * 100`, `reinvestGainRub = tr.growthToEndRub`, `detailsRu`: режим (`ФДМ по кривой КС` / `роллирование целевой`), срок `horizonDeltaYears`, доход к `endDate`.
   - По каждому `yearRow` в `ledgerOut.yearlyLedger`:
     - Если `yearRow` имеет промежуточный годовой налог (для последнего года — `prevTax`, т.е. `yearRow.taxPaidRub - incrementalTerminalTaxRub`):
       - `tax_annual` на дату конца годового окна (`addDaysIso(asOfDate, min(yearIndex * 365, horizonYears * 365))`).
   - На `endDate`:
     - Для каждого `flow` с `flow.exitMarketValueRub > 0`: `sell_exit` на `flow.exitMarketValueRub` (`detailsRu`: продажа длинной бумаги по модельной цене / погашение / сдача от буфера).
     - Если `ledgerOut.incrementalTerminalTaxRub > 0` или есть льготы (`ldvDeductionUsedRub`/`art217ExemptGainRub`/`iisExemptGainRub` > 0): `tax_terminal` на `endDate` с разбивкой базы и применённых льгот.
     - `withdraw` на `netFinalExactRub` (`account: "portfolio"`, `detailsRu`: итоговый вывод после всех налогов).
   - Отсортировать `operations` стабильно по `(date, kindOrder, secid)` и присвоить `seq = 1..N`.
4. **Помесячный расчёт (`monthlyTimeline`)**:
   - `totalMonths = Math.max(1, Math.ceil(horizonYears * 12))`.
   - Для каждого `m = 0..totalMonths`:
     - Дата `d = addDaysIso(asOfDate, min((m / 12) * 365, horizonYears * 365))`, `t = daysBetweenIso(asOfDate, d) / 365`.
     - `keyRatePercent = keyRateAtPercent(curve, t)`.
     - За месяц `(prevDate, d]` агрегировать `monthCouponsRub`, `monthDividendsRub`, `monthPrincipalRub`, `monthTaxRub`, `trancheEntriesCount`.
     - **Оценка остатков (аналитическая проекция, `TD-70`):**
       - `bufferBalanceRub`: сумма по ещё не вышедшим отложенным траншам `alloc * (1 + avgBufferRate(0, t))^t`.
       - `reinvestPoolRub`: сумма по `reinvestTrace` с `sourceDate <= d`: `netReinvestedRub * (1 + rateAnnualFraction)^min(dtSinceSource, horizonDeltaYears)`.
       - `securitiesValueRub`: линейная/экспоненциальная интерполяция стоимости активной позиции к `exitMarketValueRub` (для облигаций с `t < matDate`, для не-облигаций по `(1 + rNet)^t`).
       - `portfolioValueRub = bufferBalanceRub + securitiesValueRub + reinvestPoolRub + cashBalanceRub`.
     - При `m === totalMonths` убедиться, что `eventsSummaryRu` включает закрытие и финальный вывод.
5. **Сверка (`reconciliation`)**:
   - Все суммы в float из `detailed.flows`, `detailed.ledgerOut`, `detailed.result`:
     - `grossFinalExactRub = sum(f.couponsAndDivsGrossRub + f.terminalProceedsGrossRub) + sum(reinvestGainByRow) + uninvestedCashExactRub`
     - `totalTaxExactRub = ledgerOut.totalTaxRub`
     - `netFinalExactRub = grossFinalExactRub - totalTaxExactRub`
     - `diffGrossRub = grossFinalExactRub - detailed.result.grossFinalRub`
     - `diffTaxRub = totalTaxExactRub - detailed.result.totalTaxRub`
     - `diffNetRub = netFinalExactRub - detailed.result.netFinalRub`
     - `isExactMatch = Math.abs(grossFinalExactRub - rawGross) < 0.01 && Math.abs(totalTaxExactRub - rawTax) < 0.01`
     - Примечание: сравнивать `grossFinalExactRub` с **неокруглёнными** итогами `runCoreSimulationDetailed`, а `roundingDiffRub` считать отдельно как `Math.round(grossFinalExactRub) - Math.round(totalTaxExactRub) - detailed.result.netFinalRub`.
6. **Хелпер фильтрации**:
   - `filterReportOperations(ops, filters: { scope: SandboxReportScope; secid: string | null; kinds: SandboxOperationKind[] | null }): SandboxOperationRow[]` (чистая функция для UI и тестов).

### 3.5 `src/shared/sandbox-report-export.ts` (новый, < 180 строк)

Чистые функции (без DOM, чтобы покрывались Vitest):
- `formatReportCsv(report: SandboxOperationsReport, scope?: SandboxReportScope): string`
  - UTF-8 с BOM `\uFEFF`, разделитель `;`, десятичная запятая для чисел (дружелюбно к Excel RU), экранирование строковых ячеек с `;`, `"`, переносами строк и префиксом формул (`=`, `+`, `@`).
  - Секции или плоский журнал операций (рекомендуется **плоский журнал операций** с колонками: `№;Дата;Месяц;Год;Счёт;Тикер;Название;Операция;Описание;Сумма, ₽;Кол-во;Цена, ₽;Ставка, %;НДФЛ, ₽;Доход реинвеста, ₽`).
- `formatReportMarkdown(report: SandboxOperationsReport, scope?: SandboxReportScope): string`
  - Заголовок, параметры симуляции, таблица первоначального распределения, сводка сверки 1:1, таблица операций, таблица помесячных расчётов, сноски/предупреждения.
- `formatReportJson(report: SandboxOperationsReport): string`
  - `JSON.stringify(report, null, 2)`.

### 3.6 UI-компоненты (Этап 3)

- `src/app/components/ui/AppModal.vue` (74 стр.):
  - Добавить проп `wide?: boolean` (default `false`), на `.modal-content` навешивать класс `modal-content--wide` при `props.wide`.
  - Модификатор `.modal-content--wide` (`max-width: 1120px; width: 95%`, с адаптацией на `390px`) добавить в `src/styles/modal.css` (где сейчас `.modal-content`: `width: 90%; max-width: 700px; max-height: 85vh`).
- `src/app/components/useSandboxPortfolio.ts` (175 стр., сама функция уже 93 стр.):
  - Не раздувать логику: экспортировать `simInput = computed<SandboxSimInput>(...)` (переиспользовав его в `simResult`) и передавать в `SandboxSummaryPanel.vue` → `SandboxReportModal.vue`, где отчёт строится **только** при `props.open === true`.
- `src/app/components/SandboxSummaryPanel.vue`:
  - Проп `simInput?: SandboxSimInput`.
  - Кнопка в `.sbx-footer-actions`: `Отчёт по операциям` (рядом с «План входа в портфель»).
  - Состояние `reportOpen = ref(false)`.
  - При `reportOpen === true` монтировать `<SandboxReportModal :open="reportOpen" :input="props.simInput" @close="reportOpen = false" />`.
- `src/app/components/SandboxReportModal.vue` (новый, < 220 строк):
  - Использует `<AppModal :open="props.open" :wide="true" title="Пошаговый отчёт по операциям">`.
  - Внутри `computed` строит `report = props.open && props.input ? buildSandboxOperationsReport(props.input) : null`.
  - Вкладки:
    1. **Сводка и сверка** — карточка `reconciliation` (бейдж «Сошлось 1:1» / «Расхождение»), таблица `initialAllocations`, предупреждения и допущения (`TD-65..70`).
    2. **Журнал операций** — `<SandboxReportOpsTab :operations="report.operations" :secids="..." />`.
    3. **Помесячный расчёт** — `<SandboxReportMonthlyTab :rows="report.monthlyTimeline" />`.
    4. **Реинвестирование** — таблица `reinvestTrace` с итогами `sum(netReinvestedRub)` и `sum(growthToEndRub)`.
  - Кнопки экспорта в шапке/футере: `Скачать CSV`, `Копировать MD`, `Скачать JSON` (через `Blob` + `<a download>` и `navigator.clipboard.writeText` с тостом; без `alert()` и без `v-html`).
- `src/app/components/SandboxReportOpsTab.vue` (новый, < 180 строк):
  - Фильтры: `Счёт` (`Все / ИИС-3 / БС`), `Тикер` (`Все` + тикеры корзины), `Тип операции`.
  - Использует `filterReportOperations` из `@shared/sandbox-report`.
- `src/app/components/SandboxReportMonthlyTab.vue` (новый, < 130 строк):
  - Помесячная таблица (`Месяц / Дата / КС % / Буфер ФДМ / Бумаги / Реинвест-пул / Итого портфель / Выплаты за мес. / НДФЛ`).
  - Явная сноска о расчётной интерполяции (`TD-70`).
- `src/styles/sandbox-report.css` (новый, < 160 строк, подключить в `src/main.ts:17` сразу после импорта `src/styles/sandbox.css` на строке 16).

---

## 4. 🛡 Граничные случаи & Защита архитектуры

1. **Пустая корзина / `capitalRub === 0` / все лоты = 0:** отчёт не падает, `operations` содержит только `deposit` (если `capitalRub > 0`) и `withdraw`, `isExactMatch === true`.
2. **Rounding drift:** в UI показывать точные суммы округлённо + строку «Расхождение округления: ±N ₽», если `roundingDiffRub !== 0`.
3. **Поэтапный вход на ИИС-3 (`buffer_gain`):** не терять прибыль буфера (т.к. `sandbox-staged-flows.ts` не пушит `buffer_gain` в `events` для `iis3`), брать её из `entrySchedule`.
4. **Неисполненный транш (`executed === false`, `entryDate >= endDate`):** в `operations` отображать `buffer_release` на `endDate` без `buy`.
5. **Режим `reinvestMode === "none"`:** вкладка «Реинвестирование» показывает пустое состояние с пояснением «Реинвестирование выключено — чистые выплаты выводятся счётом», операции `reinvest` не генерируются.
6. **Режим `reinvestMode === "target_roll"`:** в `reinvestTrace` ставка для ОФЗ и корп. облигаций отражает `rAt + spread` (и PD×LGD для корпов), для остальных — среднюю КС.
7. **Досрочное закрытие ИИС-3 (`!iisTermStatus.iisExempt`):** в `tax_terminal` и предупреждениях явно показать аннулирование льготы 0%.
8. **Превышение лимита прибыли ИИС-3 (30 млн ₽):** явно показать в `tax_terminal` необлагаемые 30 млн ₽ и облагаемый остаток.
9. **Флоатер (`floating` и `floating_unsupported`):** купоны помечаются в `detailsRu` как расчётные (для `floating`) или только известные ISS (для `floating_unsupported`).
10. **Нецелый горизонт (напр. 3.5 года):** `totalMonths = Math.ceil(3.5 * 12) = 42`, последняя дата — строго `endDate`.
11. **Производительность:** `buildSandboxOperationsReport` НЕ вызывается при перетаскивании слайдеров; только при `reportOpen === true`.
12. **Безопасность:** никакого `v-html`/`innerHTML`, никакого `alert()`, CSV защищён от формул (экранирование ведущих `=`, `+`, `-`, `@` в текстовых полях — или строгий комментарий, если текстовые поля только свои/ISS).

---

## 5. 🧪 Проверочные кейсы (для `sandbox-report.test.ts` и `sandbox-report-export.test.ts`)

1. **Кейс владельца (ИИС-3, 20 млн ₽, 5 лет, staged `auto_balanced`):**
   - `LQDT` 10%, `GLDRUB_TOM` 10%, `SU26254RMFS1` 70%, `SU29018RMFS7` 10%, растущая к пику кривая КС (напр. 14 → 17 → 8%).
   - Проверки:
     - `report.reconciliation.isExactMatch === true` (`|diffGrossRub| < 0.01`, `|diffTaxRub| < 0.01`, `|diffNetRub| < 0.01`).
     - В `initialAllocations` 4 строки, сумма `investedAtStartRub + parkedInBufferRub + uninvestedCashRub === capitalRub` (с точностью до 1 ₽).
     - Для `SU26254RMFS1` присутствуют операции `buffer_park`, `buffer_release` и `buy` для каждого отложенного транша.
     - Сумма `reinvestTrace.map(r => r.growthToEndRub)` совпадает с `sum(sim.rows.map(r => r.reinvestGainGrossRub))` в пределах округления строк.
     - Последняя операция — `withdraw` с `amountRub === report.reconciliation.netFinalExactRub`.
2. **Матрица режимов (`lump_sum` / `auto_balanced` × `fdm_curve` / `target_roll` / `none` × `iis3` / `bs`):**
   - Для каждой комбинации `reconciliation.isExactMatch === true`.
   - Для `reinvestMode === "none"` нет операций `kind === "reinvest"` и `reinvestTrace.length === 0`.
3. **Досрочное закрытие ИИС-3 (3 года, открыт в 2026) и превышение лимита 30 млн ₽:**
   - Присутствует `tax_terminal`, `iisTermStatus.iisExempt === false` (для 3 лет) и соответствующее предупреждение.
4. **Неделимые/крайние случаи:**
   - Пустая корзина (`rows: []`), нулевой капитал (`capitalRub: 0`), `horizonYears: 0.5`.
5. **Инвариант неизменности `simulateSandboxPortfolio`:**
   - Существующие тесты `sandbox-sim.test.ts`, `sandbox-entry-plan.test.ts`, `sandbox-floater.test.ts`, `sandbox-key-rate.test.ts`, `sandbox-macro.test.ts` проходят без изменений.
6. **Экспорт (`sandbox-report-export.test.ts`):**
   - CSV начинается с `\uFEFF`, содержит `;`, заголовки на русском, корректно экранирует `"` и `;`.
   - Markdown содержит разделы «Первоначальное распределение», «Сверка», «Журнал операций».
   - JSON валидно парсится через `JSON.parse` и сохраняет `reconciliation.isExactMatch === true`.

---

## 6. Запись для `docs/tech-debt.md`

- **TD-70:** Помесячная таблица отчёта (`sandbox-report.ts`) интерполирует стоимость активов с закрытой формулой `(1 + r)^t` (`fund_mm`, `fund_gold`, `spot_gold`, `fund_other`) и парковочного буфера ФДМ; точные значения сверяются на дату закрытия `endDate`. Условие закрытия — переход ядра симулятора на помесячную дискретную модель при наличии запроса владельца.

---

## 7. Решения владельца (утверждено)

1. **Экспорт:** все 3 формата (`CSV UTF-8+BOM ;`, `Markdown`, `JSON`).
2. **Фильтр счёта по умолчанию:** «Все счета» + переключатель `Все / ИИС-3 / БС` (при фильтре одного счёта на смешанной корзине показывать короткую сноску, что прогрессивная шкала НДФЛ считается по совокупной базе обоих счетов).
3. **Помесячная таблица:** все 61 месяц (`0..60`) со скроллом и `sticky`-заголовком (с лёгкой визуальной отбивкой границ лет).

---

## 8. Definition of Done (`AGENTS.md` §9)

- [ ] `pnpm typecheck` **и** `pnpm typecheck:node` — exit 0 (главный статический шлюз)
- [ ] `pnpm test` — все зелёные; при правке `src/shared/*`/`server/*` — добавлен кейс
- [ ] `pnpm build` succeeds → `dist/` + `dist/server/server.js`
- [ ] dev-smoke: `pnpm dev` поднимает `:5173` и `:7777`; `GET /` = 200, нужные `/api/*` отвечают
- [ ] `docker build .` — **не требуется** (dev-only); только по явной задаче о деплое
- [ ] изменённые экраны пересчитывают; панели/модалки, выключенные по умолчанию, открываются
      (`.vue` не проверяется `typecheck` — см. §12, смокать руками)
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → 0
- [ ] секреты только из серверного `.env`; `PROFILE_*` — только `GET /api/profile`
- [ ] расчётная логика — ручные кейсы «входные числа → ожидаемые суммы»
- [ ] диф минимален (§6.7); все `shortcut:`-маркеры имеют записи в `docs/tech-debt.md`
- [ ] документация синхронна: `pnpm docs:check` зелёный (после правок вкладок, тестов,
      таблиц/эндпоинтов — `pnpm docs:sync`, см. §13)
- [ ] отчёт исполнителя заканчивается списком пропущенного и оставшихся рисков

---

## 9. Пропущенное и оставшиеся риски

- Не проверено место импорта `src/styles/sandbox.css` в `src/main.ts` — кодеру сверить перед добавлением `sandbox-report.css`.
- Не проверена точная формулировка стилей `.modal-content` в `src/styles/` для добавления `.modal-content--wide` (проверить `grep -rn "modal-content" src/styles/`).
- Помесячный профиль для инструментов с формулой `(1 + r)^t` является аналитической проекцией (`TD-70`), а не результатом пошаговой дискретной симуляции движка — это нужно явно показывать пользователю в сноске вкладки «Помесячный расчёт».
- Округление `Math.round` в строках `SandboxSimResult` может давать ±1..N ₽ визуальной разницы с суммой округлённых слагаемых — митигируется отдельным полем `roundingDiffRub` и сверкой в float.
