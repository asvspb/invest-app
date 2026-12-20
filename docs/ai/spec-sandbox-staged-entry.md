# ТЗ: Поэтапный вход по кривой КС (Staged Entry) в «Модельном конструкторе»

- **Статус:** ГОТОВО К РЕАЛИЗАЦИИ (рев. 1, аудит черновика по факту `origin/master` `d05720b`)
- **Базовый коммит:** `d05720b` (`2026-12-20`, 153 файла / 1446 тестов)
- **Декомпозиция:** 2 атомарных коммита (**Этап A** — чистое ядро, леджер, симулятор, тесты; **Этап B** — персистенция/эталоны, UI, защита переноса в боевой портфель, `docs/tech-debt.md`)
- **Новые зависимости:** `0` npm-пакетов · **Сервер / SQLite:** `0` правок (всё вычисление чисто синхронно на клиенте)

---

## Шаг 0 кодера (обязательная сверка на локальном `HEAD`)

```bash
git log -10 --oneline
wc -l src/shared/sandbox-types.ts src/shared/sandbox-bond-exit.ts \
      src/shared/sandbox-instrument-flows.ts src/shared/sandbox-tax-ledger.ts \
      src/shared/sandbox-sim.ts src/shared/sandbox-draft-sanitize.ts \
      src/app/components/useSandboxPortfolio.ts src/app/components/PortfolioSandboxView.vue \
      src/app/components/SandboxMacroBar.vue src/app/components/SandboxSummaryPanel.vue \
      src/styles/sandbox.css
grep -o "TD-[0-9]\+" docs/tech-debt.md | sort -t- -k2 -n | tail -5
Подтверди, что максимум в docs/tech-debt.md = TD-67 (тогда новые маркеры TD-68, TD-69; если заняты — возьми следующие свободные и синхронизируй в коде и реестре).
sandbox-instrument-flows.ts находится в watch-list (286/300 стр.): запрещено наращивать цикл траншей прямо внутри этого файла — вся логика траншей выносится в новые модули sandbox-entry-plan.ts и sandbox-staged-flows.ts.
Правило git-гигиены: добавляй в коммит только свои файлы поимённо (git add <файлы>), никогда git add -A / git add ..
🏗 1. Архитектурный аудит черновика и Blast Radius
7 дефектов черновика, закрытых до старта кодинга
Watch-list sandbox-instrument-flows.ts (286/300 стр.): цикл траншей внутри этого файла гарантированно пробил бы лимит 300 строк (AGENTS.md §6.1). Выносим в два компактных чистых модуля: src/shared/sandbox-entry-plan.ts (классификация, пик КС, генерация траншей, расчёт цены входа) и src/shared/sandbox-staged-flows.ts (исполнение траншей, буфер, агрегация FlowMetrics + SandboxEntryScheduleItem[]). В sandbox-instrument-flows.ts — лишь экспорт yearIndexForDate и делегирование в 4–6 строк (286 → ~294).
Риск двойного налогообложения / двойного реинвеста buffer_gain в sandbox-tax-ledger.ts:
В sandbox-sim.ts:95 налог вычитается единожды (netFinalRub = grossFinalRub - totalTaxRub). Если уменьшать сумму покупки транша на оценочный НДФЛ буфера И одновременно включать buffer_gain в runTaxLedger, налог вычтется дважды.
В processAnnualReinvest (sandbox-tax-ledger.ts:112-126) цикл по b.events безусловно реинвестирует каждое событие (reinvestMode !== "none") или отправляет его в netCashOutputs (reinvestMode === "none"). Наивное добавление kind: "buffer_gain" в b.events дало бы фантомный двойной доход/выплату в XIRR.
Решение: на покупку транша k > 0 идёт bufGross_k; база капитального прироста облигации транша = cost_k (не alloc_k!), чтобы bufProfit_k не облагался вторично на выходе; на БС bufProfit_k попадает в b.bufferGainBs → annualBase года y_k (точная прогрессивная шкала 13/15% и 363-ФЗ) и в redemptionsAndSalesGainBsRub этого года, пропуская цикл реинвеста (а при reinvestMode === "none" эмитит в netCashOutputs отток -bufProfit_k * ratio на entryDate для точного XIRR). На ИИС-3 bufferGainRub суммируется в iisSecGain → iisTotalProfit (участвует в лимите 30 млн ₽, counterfactualTax и досрочном закрытии). Упущенное реинвестирование суммы налога БС с t_k до H (~0,1% на 5л) явно фиксируется в TD-69.
Учёт leftover_k и тождество рубль-в-рубль (grossFinalRub):
sandbox-sim.ts:87 считает uninvestedCashRub = max(0, safeCapital - sum(f.investedRub)), игнорируя f.uninvestedCashRub.
Решение: для многотраншевой строки row.investedRub = cost_0 + Σ_{k>0} alloc_k (весь бюджет отложенных траншей работает в парковочном буфере с t = 0), row.uninvestedCashRub = targetRub - row.investedRub = rem_0. Копеечный остаток от округления лотов на дате перекладки leftover_k = bufGross_k - cost_k (< 1 лота) включается в exitMarketValueRub (но не в bondCapitalGain_k). Проверка тождества для транша k > 0:
(principal_k + bondExit_k + leftover_k) - alloc_k === (principal_k + bondExit_k - cost_k) + (bufGross_k - alloc_k) === bondCapitalGain_k + bufProfit_k. Точность 0,00 ₽.
Раздельный ЛДВ по траншам на БС (sandbox-tax-ledger.ts:189-203):
Один heldYearsForLdv на строку не позволяет отличить транш t = 0 (5 лет ≥ 3 → ЛДВ) от транша t = 2,5 г. (2,5 г. < 3 → без ЛДВ).
Решение: опциональное поле trancheCapitalGains?: Array<{ capitalGainRub: number; heldYears: number }> на InstrumentFlowOutput. При его отсутствии (lump_sum) выполняется неизменённая ветка (100% побитовое совпадение). При наличии каждый транш с ldvEligible && heldYears >= 3 && capitalGainRub > 0 идёт в bsLdvPool, с heldYears < 3 или убытком — в bsOther; индивидуальный потолок ЛДВ по ст. 219.1 (LDV_ANNUAL_EXEMPTION_RUB * floor(heldYears)) ограничивает каждый eligible-транш, а общий пул — общим ldvCap.
Ловушка «Перенести в боевой портфель» (PortfolioSandboxView.vue:101-133):
При поэтапном входе row.quantity — сумма лотов всех траншей (включая будущие по более низкой цене). Прямой перенос записал бы в боевой SQLite-портфель несовершённые будущие сделки по сегодняшней цене!
Решение: в SandboxRowResult добавить initialLots?: number и initialQuantity?: number (для lump_sum равны lots/quantity; для staged-строки — строго лоты/штуки транша t = 0). Модалка переноса и onTransferConfirm() используют initialQuantity и при активном поэтапном входе показывают явное предупреждение: «Переносятся только покупки на сегодня (t = 0). Отложенные транши (сумма X ₽ в парковочном буфере) выполняются по графику».
Интеграция с «Сохранёнными эталонами» (2979b6e + 54e4a4e):
sandbox-draft-sanitize.ts — единый SSOT для invest_sandbox_draft_v2 и invest_sandbox_presets_v1. Добавляем entryMode: SandboxEntryMode (дефолт "lump_sum") в SandboxDraftParams с allowlist-санитизацией → старые черновики и эталоны автоматически мигрируют в "lump_sum" без версионного сброса, а новые эталоны сохраняют и восстанавливают режим входа автоматически.
Устранение противоречия режимов и скрытой связи с reinvestMode:
В черновике при 14 → 17 (deltaPeakPp = 3,0 п.п.) порог > 3,0 не срабатывал и режим 25/35/40% оставался недоступным. Делаем плоский 5-значный SandboxEntryMode: "lump_sum" | "auto_balanced" | "auto_peak" | "split_50_50" | "dca_4q" (один <select>, без вложенных поднастроек).
Ставка парковочного буфера всегда использует DEFAULT_BUFFER_TER = 0.0029 (TER LQDT), независимо от reinvestMode (убираем неочевидное обнуление TER при reinvestMode === "fdm_curve").
Blast Radius и бюджеты строк (AGENTS.md §6.1: < 300 стр./файл, < 80 стр./функция)
Этап	Файл	Сейчас (d05720b)	Прогноз	Назначение
A	src/shared/sandbox-types.ts	206	~246	SandboxEntryMode, SandboxEntryTranche, SandboxEntryScheduleItem, SandboxEntryPlanSummary, entryMode? в SandboxSimInput, entryPlan? в SandboxSimResult, initialLots?/initialQuantity? в SandboxRowResult
A	src/shared/sandbox-bond-exit.ts	54	~78	Экспорт общей чистой priceFixedRubBondAtDate (переиспользование в priceLongBondAtEnd и в цене входа транша, 0 дублей)
A	src/shared/sandbox-entry-plan.ts	NEW	~175	Классификация isStagedEntryCandidate, поиск пика КС, генератор resolveEntryTranches, priceStagedEntryBond
A	src/shared/sandbox-staged-flows.ts	NEW	~160	Исполнение траншей (буфер, лоты, купоны/амортизации, выход, trancheCapitalGains, scheduleItems)
A	src/shared/sandbox-instrument-flows.ts	286	~294	Экспорт yearIndexForDate, FlowMetrics; добавление опц. entryMode, 4-строчный делегат в computeStagedBondFlow
A	src/shared/sandbox-tax-ledger.ts	240	~272	buffer_gain в YearBuckets, пропуск реинвеста buffer_gain, отток -tax в netCashOutputs при none, per-tranche ЛДВ, bufferGainRub в iisSecGain
A	src/shared/sandbox-sim.ts	136	~158	Проброс entryMode, сборка entryPlan, проброс initialLots/initialQuantity
A	src/shared/__tests__/sandbox-entry-plan.test.ts	NEW	~240	Эталонные, инвариантные, числовые и налоговые тесты
B	src/shared/sandbox-draft-sanitize.ts	159	~170	entryMode: SandboxEntryMode в SandboxDraftParams + allowlist
B	src/app/components/useSandboxPortfolio.ts	158	~172	Проброс entryMode в buildSandboxInput + лёгкий lumpSumCompare (только при entryMode !== "lump_sum" и stagedSecids.length > 0)
B	src/app/components/SandboxMacroBar.vue	164	~182	<select> «Вход в длинные ОФЗ» в .sbx-param-grid
B	src/app/components/SandboxEntrySchedulePanel.vue	NEW	~140	Компактный блок «График покупок по траншам» + плашка Δ к «всё сразу»
B	src/app/components/PortfolioSandboxView.vue	214	~232	Монтирование <SandboxEntrySchedulePanel> + безопасный перенос initialQuantity в onTransferConfirm
B	src/app/components/SandboxSummaryPanel.vue	136	~158	Отображение initialQuantity и предупреждения об отложенных траншах в модалке переноса
B	src/styles/sandbox.css	188	~220	Стили панели графика покупок + адаптив 390px
B	docs/tech-debt.md	—	+2 записи	TD-68 и TD-69
Anti-scope (НЕ трогать): server/*, src/app/sandbox-store.ts, src/app/sandbox-presets-store.ts, src/shared/sandbox-presets.ts, src/app/components/SandboxBasketTable.vue (284/300), src/app/components/useBondCalculator.ts (296/300), src/shared/advisor-iis3-engine.ts (294/300), src/app/key-rate-forecast-store.ts.
📋 2. Детальное ТЗ — Этап A (Коммит 1: feat(sandbox): ядро поэтапного входа по кривой КС)
A.1. Контракты типов (src/shared/sandbox-types.ts)
Добавить аддитивные типы (100% обратная совместимость):
Code
type SandboxEntryMode =
  | "lump_sum"       // всё сразу на t = 0 (дефолт)
  | "auto_balanced"  // авто по пику КС: 3 равных транша (33/33/34%)
  | "auto_peak"      // авто по пику КС: со смещением к пику (25/35/40%)
  | "split_50_50"    // 50% сразу + 50% на пике КС (или 12м)
  | "dca_4q"         // 4 равных квартальных транша (0 / 3 / 6 / 9 мес.)

interface SandboxEntryTranche {
  offsetMonths: number;
  share: number;
}

interface SandboxEntryScheduleItem {
  secid: string;
  shortName: string;
  account: SandboxAccount;
  trancheIndex: number;          // 1..N
  offsetMonths: number;
  entryDate: string;             // YYYY-MM-DD
  sharePercent: number;          // 0..100, округление до 0.1
  allocatedAtStartRub: number;   // бюджет транша на t = 0
  bufferGrossRub: number;        // сумма к покупке на entryDate (с доходом буфера)
  entryYtmPercent: number | null;
  dirtyPriceRub: number;
  lots: number;
  quantity: number;
  executed: boolean;             // false, если entryDate >= endDate (остался в буфере)
}

interface SandboxEntryPlanSummary {
  mode: SandboxEntryMode;
  peakMonths: number;
  deltaPeakPp: number;
  stagedSecids: string[];
  parkedAtStartRub: number;      // сумма alloc_k для всех k > 0 на t = 0
  schedule: SandboxEntryScheduleItem[];
}
В SandboxSimInput: добавить entryMode?: SandboxEntryMode (дефолт "lump_sum").
В SandboxRowResult: добавить опционально initialLots?: number; initialQuantity?: number;.
В SandboxSimResult: добавить опционально entryPlan?: SandboxEntryPlanSummary.
A.2. Общая оценка рублёвой фикс-облигации на дату (src/shared/sandbox-bond-exit.ts)
Извлечь и экспортировать чистую функцию:
Code
priceFixedRubBondAtDate(spec, remainingFace, atDate, tYears, macro)
  -> { dirtyPriceNative: number; ytmPercent: number }
Логика (идентичная текущей priceLongBondAtEnd, строки 37–51):
rateCurve = resolveSandboxKeyRateCurve(macro)
shiftPct = spec.currency === "RUB" ? (keyRateAtFraction(rateCurve, tYears) - macro.spotKeyRatePercent / 100) * 100 : 0
baseYtm = spec.ytmPercent ?? (spec.currency === "RUB" ? 14 : 7)
ytmPercent = Math.max(0.5, baseYtm + shiftPct)
futureCoupons = spec.couponsNative.filter(c => c.date > atDate && c.value > 0)
dirtyPriceNative = priceBondByYield(futureCoupons, remainingFace, atDate, ytmPercent, spec.matDate)
// shortcut: TD-68 — параллельный сдвиг YTM на ΔКС без изменения формы КБД и без брокерской комиссии/спреда стакана.
priceLongBondAtEnd вызывает priceFixedRubBondAtDate без изменения своего поведения (побитовая эквивалентность).
A.3. Чистое ядро плана входа (src/shared/sandbox-entry-plan.ts, < 180 стр.)
Именованные константы вверху модуля:
STAGED_MIN_MATURITY_YEARS = 2
MAX_ENTRY_MONTHS = 36
MIN_TRANCHE_HOLD_MONTHS = 3
PEAK_MIN_TRIGGER_PP = 0.5
DEFAULT_BUFFER_TER = 0.0029 (TER LQDT)
SPLIT_FALLBACK_MONTHS = 12
EXP_SCAN_STEP_MONTHS = 6
BALANCED_3_SHARES = [1 / 3, 1 / 3, 1 / 3]
PEAK_3_SHARES = [0.25, 0.35, 0.40]
BALANCED_2_SHARES = [0.5, 0.5]
PEAK_2_SHARES = [0.4, 0.6]
DCA_4Q_MONTHS = [0, 3, 6, 9]
Функции:
isStagedEntryCandidate(spec, asOfDate): boolean
true строго при выполнении всех условий:
spec.kind === "ofz" || spec.kind === "corp_bond",
spec.couponModel !== "floating" && spec.couponModel !== "floating_unsupported",
spec.currency === "RUB",
spec.matDate !== null && spec.couponsNative.length > 0,
daysBetweenIso(asOfDate, spec.matDate) / 365 > STAGED_MIN_MATURITY_YEARS.
Иначе false.
findKeyRatePeak(curve, horizonYears): { peakMonths: number; peakRatePercent: number; deltaPeakPp: number }
maxMonths = Math.min(MAX_ENTRY_MONTHS, Math.max(0, Math.floor(horizonYears * 12) - MIN_TRANCHE_HOLD_MONTHS))
Кандидаты: [0] + если curve.kind === "points": все нормализованные p.months в (0, maxMonths] (плюс maxMonths, если maxMonths >= 3 и попадает между узлами); если curve.kind === "exp": 6, 12, ... <= maxMonths.
Находим (peakMonths, peakRatePercent) с максимальной keyRateAtPercent(curve, m / 12) (при равенстве — ближайшую к 0).
deltaPeakPp = peakRatePercent - keyRateAtPercent(curve, 0).
resolveEntryTranches(mode, curve, horizonYears): { tranches: SandboxEntryTranche[]; peakMonths: number; deltaPeakPp: number }
Всегда возвращает tranches с offsetMonths >= 0, возрастающим offsetMonths и Σ share === 1.
mode === "lump_sum" → [{ offsetMonths: 0, share: 1 }].
mode === "auto_balanced" || mode === "auto_peak":
Если deltaPeakPp <= PEAK_MIN_TRIGGER_PP || peakMonths < MIN_TRANCHE_HOLD_MONTHS → [{ offsetMonths: 0, share: 1 }].
Иначе mid = Math.max(MIN_TRANCHE_HOLD_MONTHS, Math.round(peakMonths / 2)):
Если mid >= peakMonths → 2 транша [0, peakMonths] с долями BALANCED_2_SHARES / PEAK_2_SHARES.
Иначе → 3 транша [0, mid, peakMonths] с долями BALANCED_3_SHARES / PEAK_3_SHARES.
mode === "split_50_50":
maxAllowed = Math.max(0, Math.floor(horizonYears * 12) - MIN_TRANCHE_HOLD_MONTHS).
Если maxAllowed < MIN_TRANCHE_HOLD_MONTHS → [{ offsetMonths: 0, share: 1 }].
target = (deltaPeakPp > PEAK_MIN_TRIGGER_PP && peakMonths >= MIN_TRANCHE_HOLD_MONTHS) ? peakMonths : Math.min(SPLIT_FALLBACK_MONTHS, maxAllowed).
Возвращает [{ offsetMonths: 0, share: 0.5 }, { offsetMonths: target, share: 0.5 }].
mode === "dca_4q":
Фильтруем DCA_4Q_MONTHS по m < horizonYears * 12 (минимум [0]), распределяем равные доли 1 / valid.length.
A.4. Исполнение траншей и агрегация (src/shared/sandbox-staged-flows.ts, < 165 стр.)
Функция computeStagedBondFlow(params): InstrumentFlowOutput:
Предобработка траншей относительно spec.matDate: если у транша offsetMonths > 0 дата entryDate = addDaysIso(asOfDate, Math.round((offsetMonths / 12) * 365)) >= spec.matDate, его доля схлопывается в offsetMonths = 0.
Для каждого транша k с alloc_k = targetRub * share_k:
Ветка offsetMonths === 0:
lotCost = spec.dirtyLotCostRub; lots_0 = lotCost > 0 ? Math.floor((alloc_0 + 1e-6) / lotCost) : 0; qty_0 = lots_0 * lotSize; cost_0 = lots_0 * lotCost.
investedAtStart += cost_0, uninvestedStart += Math.max(0, alloc_0 - cost_0).
initialLots = lots_0, initialQuantity = qty_0.
Ветка offsetMonths > 0:
entryDate = addDaysIso(asOfDate, Math.round((offsetMonths / 12) * 365)).
investedAtStart += alloc_k (работает в буфере с t = 0).
Защита чекпоинта (entryDate >= endDate): транш остаётся в буфере на весь horizonYears:
rBuf = Math.max(0, keyRateAverageFraction(curve, 0, horizonYears) - DEFAULT_BUFFER_TER) (// shortcut: TD-69).
bufGross = alloc_k * Math.pow(1 + rBuf, horizonYears), bufProfit = bufGross - alloc_k.
exitMarketValueRub += bufGross, bufferGainRub += bufProfit; на БС — SandboxCashEvent { kind: "buffer_gain", date: endDate, yearIndex: totalYears, tYears: horizonYears, amountRub: bufProfit }; executed = false.
Обычное исполнение (entryDate < endDate):
t_k = daysBetweenIso(asOfDate, entryDate) / 365.
rBuf = Math.max(0, keyRateAverageFraction(curve, 0, t_k) - DEFAULT_BUFFER_TER).
bufGross = alloc_k * Math.pow(1 + rBuf, t_k), bufProfit = bufGross - alloc_k, bufferGainRub += bufProfit.
Если row.account === "bs" && bufProfit > 0: пушим SandboxCashEvent { kind: "buffer_gain", date: entryDate, yearIndex: yearIndexForDate(asOfDate, entryDate, totalYears), tYears: t_k, amountRub: bufProfit, ... }.
Амортизации до входа: amortBefore = sum(a.value for a in spec.amortizationsNative where a.date > asOfDate && a.date <= entryDate && a.value > 0).
entryRemainingFace = Math.max(0, spec.faceValueNative - amortBefore).
Цена входа: { dirtyPriceNative, ytmPercent } = priceFixedRubBondAtDate(spec, entryRemainingFace, entryDate, t_k, macro).
dirtyLotCost_k = dirtyPriceNative * lotSize.
lots_k = dirtyLotCost_k > 0 ? Math.floor((bufGross + 1e-6) / dirtyLotCost_k) : 0, qty_k = lots_k * lotSize, cost_k = lots_k * dirtyLotCost_k, leftover_k = Math.max(0, bufGross - cost_k).
Потоки облигации транша k на (entryDate, endDate] (если qty_k > 0):
Купоны c.date > entryDate && c.date <= endDate && c.value > 0 → events (kind: "coupon").
Амортизации a.date > entryDate && a.date <= endDate && a.value > 0 → events (kind: "principal"), principal_k.
remainingFaceEnd = Math.max(0, entryRemainingFace - amortizedDuring_k).
Если spec.matDate <= endDate: доплата остатка номинала на matDate, bondExit_k = 0, heldYears_k = daysBetweenIso(entryDate, spec.matDate) / 365.
Иначе: bondExit_k = qty_k * priceLongBondAtEnd(spec, remainingFaceEnd, endDate, horizonYears, macro), heldYears_k = Math.max(0, horizonYears - t_k).
bondCapitalGain_k = principal_k + bondExit_k - cost_k.
trancheCapitalGains.push({ capitalGainRub: bondCapitalGain_k, heldYears: heldYears_k }).
exitMarketValueRub += bondExit_k + leftover_k, principalPaidInsideRub += principal_k.
Если qty_k === 0 и executed: exitMarketValueRub += leftover_k.
Записываем SandboxEntryScheduleItem.
В InstrumentFlowOutput (src/shared/sandbox-instrument-flows.ts) добавляем опциональные поля: trancheCapitalGains?, bufferGainRub?, initialLots?, initialQuantity?, entrySchedule?. В SandboxCashEvent.kind добавить "buffer_gain".
Инвариант lump_sum: при entryMode === "lump_sum" ИЛИ !isStagedEntryCandidate(spec, asOfDate) ИЛИ tranches.length <= 1 выполняется существующий путь без изменений (100% побитовое совпадение).
A.5. Налоговый леджер (src/shared/sandbox-tax-ledger.ts, ≤ 275 стр.)
YearBuckets: добавить bufferGainBs: number (0).
collectBuckets: при ev.kind === "buffer_gain" && ev.account === "bs" → b.bufferGainBs += ev.amountRub.
processAnnualReinvest:
annualBase = b.couponsBs + b.divsBs + b.divsIis + b.bufferGainBs.
В цикле for (const ev of b.events): при ev.kind === "buffer_gain" НЕ реинвестировать; если reinvestMode === "none" && ev.account === "bs" && ratio > 0 → netCashOutputs.push({ date: ev.date, amountRub: -(ev.amountRub * ratio) }); continue.
В ledger.push(...): redemptionsAndSalesGainBsRub: b.bufferGainBs.
Терминальный блок (runTaxLedger):
row.account === "iis3": iisSecGain += row.capitalGainRub + (row.bufferGainRub ?? 0).
row.account === "bs" и row.trancheCapitalGains: для каждого транша tr: если row.ldvEligible && tr.heldYears >= 3 && tr.capitalGainRub > 0 → eligible = Math.min(tr.capitalGainRub, LDV_ANNUAL_EXEMPTION_RUB * Math.floor(tr.heldYears)), bsLdvPool += eligible, bsOther += Math.max(0, tr.capitalGainRub - eligible); иначе bsOther += tr.capitalGainRub.
lastRow.redemptionsAndSalesGainBsRub += bsSpotGoldExempt + bsLdvPool + bsOther.
A.6. Оркестратор (src/shared/sandbox-sim.ts, ≤ 160 стр.)
runCoreSimulation резолвит entryMode = input.entryMode ?? "lump_sum" и resolveEntryTranches(...), передаёт в computeInstrumentFlows, собирает entryPlan (только при entryMode !== "lump_sum", при lump_sum — undefined), пробрасывает initialLots/initialQuantity в SandboxRowResult.
A.7. Эталонные тесты (src/shared/__tests__/sandbox-entry-plan.test.ts — сначала тест → потом код)
Классификация (isStagedEntryCandidate): ОФЗ-ПД > 2л RUB и корп. фикс > 2л RUB → true; GLDRUB_TOM, GOLD, LQDT, флоатеры (floating и floating_unsupported), короткая ОФЗ (1,5 г.), валютная (USD/CNY), акция, облигация без couponsNative → false.
Авто-генерация траншей (resolveEntryTranches):
Плоская/падающая кривая (14 → 12 → 10 → 8) → [{ offsetMonths: 0, share: 1 }].
14 → 17 (12м) → 12 (36м) → 15 (60м): auto_balanced (0/6/12 равные), auto_peak (25/35/40%), split_50_50 (0/12 по 0.5), dca_4q (0/3/6/9 по 0.25).
Сильный рост (14 → 20 (12м) → 16 → 12): peakMonths === 12, deltaPeakPp === 6.
Схлопывание m2 >= m3 при peakMonths = 3 → 2 транша [0, 3] (0.5/0.5 и 0.4/0.6).
Граничный горизонт: H = 0.5 + dca_4q → [0, 3] по 0.5; чекпоинт H = 3 с пиком 36м → транши не выходят за endDate.
Побитовый инвариант lump_sum: simulateSandboxPortfolio({ ...input, entryMode: "lump_sum" }) строго toEqual с simulateSandboxPortfolio(input).
Числовой эталон 15/15/70 (20 млн ₽, H = 5, ИИС-3 + золото на БС, 14 → 17 → 12 → 15):
dirty(t=12м) < dirty(t=6м) < dirty(t=0) (~815 → ~762 → ~715 ₽ для 26254).
netFinalRub: auto_peak > auto_balanced > lump_sum (auto_balanced − lump_sum ≈ +1,7..+2,0 млн ₽, +0,9..+1,1 п.п. CAGR).
На падающей кривой (14 → 10 → 8 → 7): lump_sum строго выше dca_4q и split_50_50; auto_balanced совпадает с lump_sum.
Тождество netFinalRub === grossFinalRub - totalTaxRub (±1 ₽) для всех 5 режимов × 3 reinvestMode.
Налоговые кейсы:
БС + ЛДВ по траншам: H = 5, пик 30м → транш t = 0 получает ЛДВ (ldvDeductionUsedRub > 0), транш t = 30м (2,5 г. < 3) не получает ЛДВ.
БС + буфер: bufProfit попадает в yearlyLedger[y_k - 1].taxableBaseRub и redemptionsAndSalesGainBsRub в год перекладки, без двойного реинвеста и двойного налога.
ИИС-3 + лимит 30 млн ₽ / досрочное закрытие: bufferGainRub входит в iisTotalProfit, триггерит предупреждение о превышении 30 млн ₽ и облагается при досрочном закрытии (H = 3).
reinvestMode === "none" + БС: xirrNetPercent конечен и учитывает отток НДФЛ на entryDate.
📋 3. Детальное ТЗ — Этап B (Коммит 2: feat(ui): режим поэтапного входа и график покупок в конструкторе)
B.1. Санитизация (src/shared/sandbox-draft-sanitize.ts)
Добавить entryMode: SandboxEntryMode (дефолт "lump_sum") в SandboxDraftState / SandboxDraftParams + allowlist-проверка.
Кейс в sandbox-presets.test.ts: старый JSON без entryMode → "lump_sum", новый эталон сохраняет и сравнивает entryMode в isDraftMatchingPreset.
B.2. Композабл (src/app/components/useSandboxPortfolio.ts)
Пробросить entryMode: d.entryMode в buildSandboxInput.
Добавить lumpSumCompare ({ deltaNetRub, deltaCagrPp } | null): считается синхронно только когда draft.entryMode !== "lump_sum" и stagedSecids.length > 0 (null в дефолтном режиме).
B.3. UI-переключатель (src/app/components/SandboxMacroBar.vue)
В .sbx-param-grid добавить <select> «Вход в длинные ОФЗ» (lump_sum / auto_balanced / auto_peak / split_50_50 / dca_4q) → emit("patch", { entryMode }).
B.4. Панель «График покупок» (src/app/components/SandboxEntrySchedulePanel.vue, < 145 стр.)
Показывается в PortfolioSandboxView.vue между <SandboxBasketTable> и <SandboxSummaryPanel> при sim.entryPlan.
Шапка: заголовок, сводка пика КС (или «пик КС на старте — покупка на t = 0»), сумма парковки parkedAtStartRub, плашка vs «сразу»: ±X ₽ (±Y п.п. CAGR).
Таблица в .table-scroll: Дата / срок, Инструмент, Доля, Бюджет t=0, ₽, К покупке (с буфером), ₽, Ориентир YTM / цены, Кол-во (шт.) + дисклеймер TD-68/69.
B.5. Безопасный перенос в боевой портфель (PortfolioSandboxView.vue + SandboxSummaryPanel.vue)
transferableRows и onTransferConfirm() используют initialLots ?? lots и initialQuantity ?? quantity (только транш t = 0).
При parkedAtStartRub > 0 в модалке переноса выводится .sbx-preset-warn с суммой отложенных траншей.
B.6. Стили (src/styles/sandbox.css) и техдолг (docs/tech-debt.md)
Стили .sbx-entry-card, .sbx-entry-head, .sbx-entry-delta на токенах проекта, адаптив 390px, обе темы.
Записи TD-68 (параллельный сдвиг YTM входа без спреда/комиссии) и TD-69 (единая ставка буфера без тикера + неучёт упущенного реинвеста НДФЛ буфера на БС) в docs/tech-debt.md.
🛡 4. Граничные случаи & Защита архитектуры
capitalRub = 0 или бюджет < 1 лота → lots_k = 0, leftover_k = bufGross_k, 0 NaN/Infinity.
Строка с весом 0% → не попадает в entrySchedule.
Кривая КС kind === "exp" → скан шагом 6 мес. до maxMonths.
Коррупция localStorage → неизвестный entryMode санитизируется в "lump_sum".
Слепое пятно TS 7 в .vue → все вычисления только в .ts.
0 as any, @ts-ignore, v-html, innerHTML, alert, confirm, тихих .catch(() => {}).
✅ 5. Definition of Done (AGENTS.md §9)

pnpm typecheck и pnpm typecheck:node — exit 0

pnpm test — все тесты зелёные (включая sandbox-entry-plan.test.ts + регрессию sandbox-sim.test.ts и sandbox-presets.test.ts)

pnpm build — dist/ + dist/server/server.js собраны без ошибок

pnpm docs:sync && pnpm docs:check — зелёные

dev-smoke (pnpm dev): GET / = 200, /api/* отвечают; в браузере (светлая + тёмная темы, 390px) проверены все 5 режимов, растущая/падающая кривая КС, сохранение/загрузка эталона с entryMode и модалка переноса в боевой портфель (t = 0 + предупреждение)

все 4 калькулятора пересчитывают; модалка «Показать вычисление» открывается

в index.html нет id, кроме корней монтирования

grep -rn "as any\|@ts-ignore" src/ server/ → 0

все новые и изменённые файлы < 300 строк, функции < 80 строк (sandbox-instrument-flows.ts ≤ 295)

секреты только из .env и только на сервере; в git, public/ и ответах /api их нет

эталонные числовые кейсы подтверждены

диф минимален (§6.7), TD-68/TD-69 внесены в docs/tech-debt.md (§6.8)

реплика исполнителя заканчивается списком пропущенного и оставшихся рисков
