# ТЗ: Валютные и замещающие облигации (расчёт, налог на переоценку, сценарии курса и график в ₽ по ЦБ)

> **Статус:** ТЗ готово к реализации · **Дата:** 2026-12-18 · **База:** `HEAD c29c7ba` (131 файл / 1221 тест)
> **Зависимости:** `0` новых npm-пакетов (используются существующие `lightweight-charts@^5.4.0`, `/api/cbr-rates`, ЦБ `XML_dynamic.asp`, SQLite)
> **Утверждено владельцем (2026-12-18):** полный план (Этап 1: режим валютной/замещающей облигации с разложением прибыли, налоговыми режимами `Брокерский / ЛДВ / ИИС-3 / Без налога` и таблицей 5 сценариев курса + Этап 2: 3-й режим `₽ (ЦБ)` на графике «Динамика тела облигации»).
> **Попутная разгрузка watch-list:** `src/shared/bond-moex.ts` (`298/300 → ~225`), `src/app/components/BondCalculator.vue` (`299/300 → ~225`).
> **Разбиение:** 3 атомарных коммита — **Коммит 1A** (чистое ядро `bond-fx.ts` + разгрузка `bond-moex.ts` + TDD-тесты), **Коммит 1B** (UI валютного расчёта, налогов и сценариев + разгрузка `BondCalculator.vue`), **Коммит 2** (серверный кеш курсов ЦБ `cbr_fx_history_daily` + режим `₽ (ЦБ)` на графике + тесты).

---

## 0. Шаг 0 кодера (ОБЯЗАТЕЛЕН до первой правки)

Контейнер архитектора отстаёт от локального `HEAD c29c7ba`. До первой правки выполни локально:

```bash
git status --short && git log -5 --oneline
wc -l src/shared/bond-moex.ts src/shared/bonds-v2.ts src/shared/bond-history.ts \
      src/shared/bond-history-series.ts \
      src/app/components/BondCalculator.vue src/app/components/useBondCalculator.ts \
      src/app/components/BondCouponEditor.vue src/app/components/BondResultPanel.vue \
      src/app/components/BondPriceHistoryCard.vue src/app/components/useBondHistory.ts \
      src/app/components/useBondHistoryChart.ts \
      server/bond-history-schema.ts server/bond-history.ts server/bonds.ts server/db.ts
Проверь фактический размер useBondCalculator.ts (он может быть близок к 300 после TD-60 и реинвестирования): всю новую FX-логику держи в отдельном композабле src/app/components/useBondFxState.ts, чтобы useBondCalculator.ts остался строго < 300 стр.
Проверь, какой хелпер используется для клиентских запросов (apiRequestJson в useBondHistory.ts / useBondAutoload.ts) — переиспользуй его для GET /api/cbr-rates (§6.7 AGENTS.md).
Проверь актуальные пропы и события BondCalculator.vue (включая реинвестирование, TD-60 и <BondPriceHistoryCard> из f94779d / 12a771e) — ни одна существующая фича для рублёвых бумаг не должна деградировать.
Проверь, нет ли висящего процесса pnpm dev (ss -tlnp | grep 7777) перед смоком.
1. Архитектурный разбор & Blast Radius
Живая верификация источников (проверено 2026-12-18)
MOEX ISS на эталонной замещающей облигации RU000A105JT4 (ГазКЗ-31Д, Газпром капитал ООО ЗО31-1-Д):
Основная доска: TQCB (is_primary=1, currencyid="RUB", история с 2022-12-02, 1 029 торговых дней; вторичная TQOD в USD с 2026-06-22).
Котировка (TQCB): FACEVALUE = 1000, FACEUNIT = "USD", CURRENCYID = "SUR", BONDTYPE = "Валютная облигация", MATDATE = "2031-07-14", COUPONPERCENT = 3.5, COUPONPERIOD = 184, COUPONVALUE = 17.5 (в USD!), ACCRUEDINT = 1270.932152 (уже в рублях!), LAST = 77.5001%, YIELD = 9.81% (в USD).
/bondization.json: 18 купонов, в каждом есть оба поля — value = 17.5 (faceunit = "USD") и value_rub = 1457.49 (в ₽ по текущему курсу ЦБ 83.2852); в amortizations — value = 1000 (USD), value_rub = 83285.2.
Корень текущего бага калькулятора: BondIssDetails не передаёт faceUnit, currencyId и валютный купон valueFx. В результате useBondCalculator.ts подставляет faceValue = 1000 (USD) как будто это 1 000 ₽, одновременно передавая buyNkd = 1270.93 (₽) и coupons[].valueRub = 1457.49 (₽) — смешение USD и ₽ искажает расчёт ~в 100 раз.
Аналогично проверено на CNY-облигации RU000A10BU23 (НорНик1P11): FACEUNIT = "CNY", CURRENCYID = "SUR", ACCRUEDINT в ₽, купоны в bondization имеют value (CNY) и value_rub (₽).
У облигаций на валютных досках (TQOD / CURRENCYID === "USD" / "EUR" / "CNY"): ACCRUEDINT уже в валюте номинала (!isRubSettlementCurrency(currencyId)), делить на курс ЦБ не нужно!
ЦБ РФ XML_dynamic.asp (проверено 2026-12-18):
Все 6 основных валют замещающих/валютных облигаций отвечают одним HTTP-запросом за многолетний период (~150 КБ, < 500 мс):
USD → R01235 (83.2852), EUR → R01239 (89.1485), CNY → R01375 (12.3969), CHF → R01775 (95.7631), GBP → R01035 (106.1137), AED → R01230 (22.6781).
Парсинг <Record Date="DD.MM.YYYY"><Nominal>...</Nominal><Value>...</Value></Record> с делением Value / Nominal уже используется в server/market-history.ts (parseCbrUsd), а текущие курсы уже раздаёт GET /api/cbr-rates.
Налоговая специфика РФ для валютных/замещающих облигаций:
По ст. 214.1 НК РФ налоговая база всегда считается в рублях по курсу ЦБ РФ на даты покупки, выплаты купонов и продажи/погашения. При ослаблении рубля инвестор платит НДФЛ с валютной переоценки тела, что снижает чистую валютную доходность (при сильной девальвации — на 2+ п.п. годовых).
Шкала НДФЛ: переиспользуем applyProgressiveTax (<= 2026: 13/15% от 2,4 млн ₽) и applyProgressiveTax2027 (>= 2027, 363-ФЗ: 13/15/18/20/22% от 2,4/5/20/50 млн ₽) из src/shared/tax.ts — по календарному году события (year >= 2027 ? applyProgressiveTax2027 : applyProgressiveTax).
ЛДВ (ст. 219.1 НК РФ): константа LDV_ANNUAL_EXEMPTION_RUB = 3_000_000 из advisor-tax.ts. Применяется строго при владении бумагой >= 3 полных календарных лет (fullHoldingYears(buyDate, sellDate) >= 3). Освобождает результат от реализации/погашения (тело + валютная переоценка − комиссии) в пределах fullYears × 3 000 000 ₽. Купоны ЛДВ НЕ освобождает! Если срок < 3 лет — льгота не применяется (считается обычный НДФЛ + явное предупреждение).
ИИС-3 (ст. 219.2 НК РФ, ФЗ-589): константы IIS3_MIN_YEARS = 5, IIS3_PROFIT_EXEMPTION_MAX_RUB = 30_000_000 из advisor-tax.ts. Освобождает всю совокупную рублёвую прибыль (и тело + переоценку, и купоны) до 30 000 000 ₽ (превышение облагается по шкале sellYear). Важно: срок 5 лет считается по самому счёту ИИС-3, а не по отдельной облигации! Поэтому если срок бумаги < 5 лет (как RU000A105JT4: 4,57 года до 2031-07-14), льгота ИИС-3 рассчитывается, но выводится явное предупреждение: «Срок бумаги меньше 5 лет — льгота ИИС-3 сохранится, если сам счёт ИИС-3 не закрывать раньше 5 лет».
Blast Radius и бюджеты строк (< 300 стр./файл, < 80 стр./ф-я)
Коммит	Файл	Было	Цель	Роль
1A	src/shared/bond-moex-raw.ts	новый	< 95	Вынос IssTable, readTable, cell, toNumber, toText, toIsoDate, mergeBondizationPages из bond-moex.ts
1A	src/shared/bond-moex.ts	298	< 235	Разгрузка watch-list! Добавление faceUnit, currencyId, BondCouponItem.valueFx?, ре-экспорт mergeBondizationPages
1A	src/shared/bond-fx.ts	новый	< 265	Чистый расчёт валютных/ЗО: calculateFxBond, buildFxScenarios, interpolateFxRate, fullHoldingYears, isFxBond, BOND_FX_UI_TEXT
1A	src/shared/__tests__/bond-fx.test.ts	новый	< 230	TDD-тесты (Golden-кейсы RU000A105JT4, все 4 налоговых режима, девальвация/укрепление, ЛДВ < 3 лет, 5 сценариев)
1A	src/shared/__tests__/bond-moex.test.ts	сущ.	+35	Тесты парсинга FACEUNIT/CURRENCYID/coupons[].valueFx на данных RU000A105JT4 и рублёвой ОФЗ
1B	src/app/components/useBondFxState.ts	новый	< 170	FX-состояние: детекция isFxMode, автоподгрузка /api/cbr-rates, пересчёт ACCRUEDINT ₽→FX, taxMode, fxResult, fxScenarios
1B	src/app/components/BondDetailsModal.vue	новый	< 85	Вынос модалки «Детали вычислений» из BondCalculator.vue (поддержка валютных и рублёвых событий)
1B	src/app/components/BondFxControls.vue	новый	< 130	Блок формы для FX-бумаг: бейдж валюты, курс покупки/продажи + кнопка «Курс ЦБ», переключатель налогового режима
1B	src/app/components/BondFxResultPanel.vue	новый	< 210	Результат в FX и ₽, 3-факторная декомпозиция прибыли, налог на переоценку + экономия ЛДВ/ИИС-3, таблица 5 сценариев курса
1B	src/app/components/BondCouponEditor.vue	120	< 140	Опциональные пропы currencyLabel и useFxField (для рублёвых бумаг — без изменений)
1B	src/app/components/useBondCalculator.ts	~295	< 290	Подключение useBondFxState (минимум строк, без раздувания) + защита addToLadder для FX-бумаг
1B	src/app/components/BondCalculator.vue	299	< 235	Разгрузка watch-list! Динамические единицы (USD/CNY/₽), подключение BondFxControls, BondFxResultPanel, BondDetailsModal
2	server/cbr-fx-history.ts	новый	< 215	SQLite-таблица cbr_fx_history_daily + парсер XML_dynamic.asp для 6 валют + инкрементальный догруз/бэкфилл + inFlight + attachFxRates
2	server/db.ts	~87	< 95	Подключение ensureCbrFxHistorySchema(db) (аналогично ensureBondHistorySchema)
2	server/bond-history.ts	231	< 260	При faceUnit !== "RUB" присоединять fxRate через loadCbrFxHistory + attachFxRates (graceful degradation при сбое ЦБ)
2	src/shared/bond-history.ts & bond-history-series.ts	189/150	< 215/< 195	BondHistoryPoint.fxRate?: number | null, BondHistoryUnit = "pct" | "currency" | "rub", серии/номинал/KPI в ₽ (ЦБ)
2	src/app/components/useBondHistory.ts, useBondHistoryChart.ts, BondPriceHistoryCard.vue	139/179/136	< 160/< 205/< 160	3-я кнопка ₽ (ЦБ) для FX-бумаг, авто-сброс "rub" → "pct" при смене на рублёвую бумагу, курс ЦБ в crosshair-легенде
2	server/__tests__/cbr-fx-history.test.ts & src/shared/__tests__/bond-history.test.ts	новый/сущ.	< 170/+45	Тесты XML-парсинга, Nominal, инкрементального кеша, attachFxRates (лаги/новогодние каникулы), серий и KPI в ₽ (ЦБ)
Что НЕ трогаем: src/shared/bonds-v2.ts, src/shared/bond-ladder*.ts, src/shared/advisor-iis3-compare.ts (299/300), useChartDrawings.ts (299/300), ChartView.vue, index.html, src/app/mount.ts, server/market-history.ts.
2. Детальное ТЗ
ЭТАП 1 — Валютный калькулятор, налоги и сценарии курса
2.1. Разгрузка и расширение src/shared/bond-moex.ts (Коммит 1A)
Создать src/shared/bond-moex-raw.ts (< 95 строк): перенести туда IssTable, isRecord, readTable, cell, toNumber, toText, toIsoDate, mergeBondizationPages. В bond-moex.ts сделать export { mergeBondizationPages } from "./bond-moex-raw"; — все существующие импорты остаются рабочими.
Расширить типы в src/shared/bond-moex.ts (и ре-экспорт в src/shared/types.ts, если типы дублируются):
BondCouponItem: добавить опциональное valueFx?: number (размер купона в валюте номинала из поля value таблицы coupons).
BondIssDetails: добавить:
faceUnit: string — нормализованный код валюты номинала ("SUR" | "RUB" | null → "RUB", иначе trim().toUpperCase(), напр. "USD", "CNY", "EUR").
currencyId: string | null — код валюты расчётов доски из CURRENCYID (напр. "SUR" на TQCB, "USD" на TQOD, "RUB"/"SUR" на TQOB).
Обновить parseCoupons(raw, isFx):
Для рублёвых бумаг (!isFx): поведение 100% прежнее (value_rub > 0, valueFx не заполняется).
Для валютных бумаг (isFx === true): читать оба поля value (rawFx) и value_rub (rawRub). Если rawFx !== null && rawFx > 0 → пушить { date, valueRub: rawRub !== null && rawRub > 0 ? rawRub : 0, valueFx: rawFx }; иначе hasUnknownCoupons = true. (Защита от кейса, когда у замещающей облигации на дальних датах value в USD задан, а value_rub в ISS равен null!)
2.2. Чистое ядро src/shared/bond-fx.ts (Коммит 1A)
Именованные константы (§6.4):
PERCENT_DIVISOR = 100, DAY_MS = 86_400_000, DAYS_PER_YEAR = 365
NDFL_2027_START_YEAR = 2027
LDV_MIN_YEARS = 3
Переиспользовать из ./advisor-tax: LDV_ANNUAL_EXEMPTION_RUB (3_000_000), IIS3_MIN_YEARS (5), IIS3_PROFIT_EXEMPTION_MAX_RUB (30_000_000)
Переиспользовать из ./tax: applyProgressiveTax, applyProgressiveTax2027
FX_SCENARIO_MULTIPLIERS = [0.85, 1.0, 1.15, 1.35, 1.60] as const
FX_SCENARIO_LABELS = ["−15 %", "0 % (текущий)", "+15 %", "+35 %", "+60 %"] as const
BOND_FX_UI_TEXT (as const, §6.6) — все UI-подписи, названия режимов налогообложения, предупреждения, подсказки.
Типы:
FxBondTaxMode = "regular" | "ldv" | "iis3" | "none"
FxBondCoupon: { date: string; valueFx: number }
FxBondParams:
Ts
export interface FxBondParams {
  quantity: number;
  faceValueFx: number;
  faceUnit: string;
  buyPricePercent: number;
  sellPricePercent: number;
  buyDate: string;
  sellDate: string;
  buyFxRate: number;
  sellFxRate: number;
  coupons: FxBondCoupon[];
  buyNkdFx: number;
  sellNkdFx: number;
  brokerCommissionPercent: number;
  taxMode: FxBondTaxMode;
  showDetails: boolean;
}
FxBondDecomposition:
Ts
export interface FxBondDecomposition {
  /** Изменение цены тела в валюте, пересчитанное по курсу продажи. */
  bodyFxPartRub: number;
  /** Сальдо НКД в валюте, пересчитанное по курсу продажи. */
  nkdFxPartRub: number;
  /** Валютная переоценка вложенного тела+НКД: qty × (buyCleanFx + buyNkdFx) × (sellFx − buyFx). */
  fxRevaluationRub: number;
  /** Сумма купонов в ₽ по интерполированным курсам ЦБ. */
  couponsRub: number;
  /** Сумма комиссий покупки и продажи в ₽ (положительное число). */
  commissionsRub: number;
}
Алгебраическое тождество (обязательно проверяется тестом!):
bodyFxPartRub + nkdFxPartRub + fxRevaluationRub + couponsRub - commissionsRub === profitBeforeTaxRub.
FxBondEvent: { index: number; type: "coupon" | "sell" | "tax"; label: string; date: string; fxRate: number; amountFx: number; amountRub: number; cumulativeRub: number }
FxBondResult:
faceUnit, holdingDays, fullYears, couponCount, taxMode, taxModeEffective ("regular" если выбрана ldv при fullYears < 3)
В валюте: totalInvestedFx, totalCouponsFx, priceDiffFx, nkdDiffFx, totalCommissionFx, profitBeforeTaxFx, taxAmountFx, netProfitFx, finalAmountFx, annualYieldBeforeTaxFxPct, periodYieldFxPct, annualYieldFxPct, fxYieldDragPp (annualYieldBeforeTaxFxPct - annualYieldFxPct)
В рублях: totalInvestedRub, totalCouponsRub, priceResultRub, nkdResultRub, totalCommissionRub, profitBeforeTaxRub, taxAmountRub, revalTaxRub, regularTaxRub, taxSavedVsRegularRub, ldvExemptionUsedRub, netProfitRub, finalAmountRub, periodYieldRubPct, annualYieldRubPct
decomposition: FxBondDecomposition
yearTaxes: BondYearTax[] (переиспользовать тип BondYearTax из ./bonds-v2 → совместим с существующей таблицей BondYearTaxTable.vue!)
taxWarnings: string[] (предупреждение при ldv && fullYears < 3 и информационная заметка при iis3 && fullYears < 5)
events: FxBondEvent[]
FxScenarioRow: { label: string; multiplier: number; sellFxRate: number; finalAmountRub: number; annualYieldRubPct: number; annualYieldFxPct: number; taxAmountRub: number; revalTaxRub: number; taxSavedVsRegularRub: number }
Чистые функции (каждая < 70 строк):
isFxBond(faceUnit: string | null | undefined): boolean — true, если нормализованная валюта не пустая и !== "RUB".
isRubSettlementCurrency(currencyId: string | null | undefined): boolean — true для null | "" | "RUB" | "SUR" (определяет, в рублях ли пришёл ACCRUEDINT с ISS).
fullHoldingYears(buyDate: string, sellDate: string): number — точное число полных календарных лет ((sY - bY) - (sellMD < buyMD ? 1 : 0), минимум 0).
interpolateFxRate(date: string, buyDate: string, sellDate: string, buyFxRate: number, sellFxRate: number): number — линейная интерполяция по времени (с клампом t ∈ [0, 1]).
calculateFxBond(params: FxBondParams): FxBondResult:
Шкала по году: taxForYear(year, base) = year >= 2027 ? applyProgressiveTax2027(base) : applyProgressiveTax(base).
Режимы налога:
"none": taxAmountRub = 0.
"regular": по годам — в промежуточные годы base = couponRub[y], в год продажи base = Math.max(0, couponRub[sellYear] + saleProfitRub), где saleProfitRub = priceResultRub + nkdResultRub - totalCommissionRub.
"ldv": если fullYears >= 3 и saleProfitRub > 0, вычет ldvUsed = Math.min(saleProfitRub, fullYears * LDV_ANNUAL_EXEMPTION_RUB), в год продажи base = Math.max(0, couponRub[sellYear] + (saleProfitRub - ldvUsed)); если saleProfitRub <= 0, убыток сальдируется с купонами года продажи Math.max(0, couponRub[sellYear] + saleProfitRub); купоны всех остальных лет облагаются полностью. Если fullYears < 3 → считается как "regular", taxModeEffective = "regular", добавляется taxWarnings.
"iis3": totalProfit = totalCouponsRub + saleProfitRub; если totalProfit <= IIS3_PROFIT_EXEMPTION_MAX_RUB, налог 0; иначе taxForYear(sellYear, totalProfit - IIS3_PROFIT_EXEMPTION_MAX_RUB) в год продажи. Если fullYears < 5 → льгота применяется, но добавляется информационное предупреждение про 5-летний срок самого счёта ИИС-3.
Налог на валютную переоценку revalTaxRub:
Считается как Math.max(0, taxAmountRub - taxWithoutBodyRevalRub), где taxWithoutBodyRevalRub — расчёт того же taxMode, но с saleProfitRub_noReval = bodyFxPartRub + nkdFxPartRub - totalCommissionRub (т.е. при нулевой fxRevaluationRub). При sellFxRate <= buyFxRate или полном покрытии ЛДВ/ИИС-3 даёт строго 0.
Пересчёт налога в валюту (taxAmountFx): налог каждого года row.taxAmount делится на курс ЦБ на дату налога (sellFxRate для sellYear, иначе interpolateFxRate("${year}-12-31", ...)). netProfitFx = profitBeforeTaxFx - taxAmountFx, finalAmountFx = totalInvestedFx + netProfitFx.
Экономия taxSavedVsRegularRub: Math.max(0, regularTaxRub - taxAmountRub).
buildFxScenarios(params: FxBondParams): FxScenarioRow[] — вызывает calculateFxBond({ ...params, sellFxRate: round2(params.buyFxRate * m), showDetails: false }) по 5 множителям [0.85, 1.0, 1.15, 1.35, 1.60].
2.3. Клиент Stage 1: useBondFxState.ts + UI + разгрузка BondCalculator.vue (Коммит 1B)
src/app/components/useBondFxState.ts (< 170 строк):
Определяет isFxMode = computed(() => isFxBond(loadedBond.value?.faceUnit)), currencyLabel = computed(() => isFxMode.value ? loadedBond.value!.faceUnit : "₽").
Хранит buyFxRate = ref(""), sellFxRate = ref(""), taxMode = ref<FxBondTaxMode>("regular"), fxRateDate = ref<string | null>(null), isLoadingFxRate = ref(false), fxRateError = ref(""), fxResult = ref<FxBondResult | null>(null), fxScenarios = ref<FxScenarioRow[]>([]).
loadCbrRateFor(unit: string): Promise<number | null>: вызывает GET /api/cbr-rates через существующий клиентский хелпер (с таймаутом и защитой от гонок requestId), подставляет rates[unit] в buyFxRate и (если пользователь ещё не менял вручную) в sellFxRate с округлением до 2 знаков.
При загрузке FX-облигации в applyBond(bond):
Запускает loadCbrRateFor(bond.faceUnit).
Купоны заполняются в валюте (valueFx).
ACCRUEDINT конвертация (критично!): если bond.accruedInt > 0 && buyDate === todayIso():
если isRubSettlementCurrency(bond.currencyId) (TQCB/SUR): после получения курса ЦБ rate > 0 автоматически пересчитать buyNkd = (bond.accruedInt / rate).toFixed(2) (и вывести подсказку «НКД ISS: 1 270,93 ₽ ÷ 83,29 = 15,26 USD»); если курс не загрузился — оставить 0 и показать inline-предупреждение ввести курс ЦБ вручную.
если !isRubSettlementCurrency(bond.currencyId) (TQOD в USD): buyNkd = String(bond.accruedInt) напрямую без деления!
При сбросе / загрузке рублёвой бумаги: очищает fxResult, fxScenarios, fxRateError, возвращая 100% прежнее поведение рублёвого калькулятора.
src/app/components/BondFxControls.vue (< 130 строк):
Рендерится в форме BondCalculator.vue только при isFxMode.
Компактная плашка: Валютная / замещающая облигация · номинал в {{ currencyLabel }} · расчёты в {{ settlementLabel }}.
Поля Курс {{ currencyLabel }}/₽ при покупке и Прогноз курса при продаже + кнопка [Курс ЦБ] (подтягивает свежий курс + подпись ЦБ на DD.MM.YYYY).
Переключатель налогового режима (.data-seg-group / .data-seg-btn): [Брокерский | ЛДВ > 3 лет | ИИС-3 | Без налога]. (В FX-режиме чекбокс «Без налога (НДФЛ)» скрывается, чтобы не было двух противоречивых контролов!)
0 onXxx-пропов — только v-model / defineEmits.
src/app/components/BondFxResultPanel.vue (< 210 строк):
Показывается вместо BondResultPanel.vue когда isFxMode && fxResult.
Две колонки/блока итога:
В валюте ({{ faceUnit }}): вложено, купоны, чистая прибыль, ИТОГО на руках, доходность годовых до НДФЛ и после НДФЛ РФ (с явной разницей −X,XX п.п. налог).
В рублях (₽): вложено, чистая прибыль, ИТОГО на руках, простая годовая в ₽.
Разложение рублёвой прибыли до НДФЛ (4 строки):
Рост/снижение тела в валюте (bodyFxPartRub)
Купоны в ₽ по курсу ЦБ (couponsRub)
Валютная переоценка тела и НКД (fxRevaluationRub, подсветка num-pos/num-neg)
Сальдо НКД и комиссии (nkdFxPartRub − commissionsRub)
Налоговый блок:
Таблица BondYearTaxTable по годам (переиспользуем существующий компонент!).
Строка Итого НДФЛ + отдельная выделенная строка в т.ч. НДФЛ с валютной переоценки (revalTaxRub).
Если выбран ldv или iis3 и taxSavedVsRegularRub > 0: зелёный бейдж Экономия vs Брокерский: +X ₽ (и для ldv — Использован вычет ЛДВ: X ₽).
taxWarnings (если есть — для ldv < 3 лет или iis3 < 5 лет).
Таблица 5 сценариев курса (−15 % / 0 % / +15 % / +35 % / +60 %):
Колонки: Сценарий, Курс, Итого, ₽, Годовых ₽, Годовых {{ faceUnit }}, НДФЛ (переоц.).
Строка текущего выбранного sellFxRate (если совпадает с 0 %) или ближайшая визуально аккуратно оформлена; горизонтальный скролл .events-scroll на узких экранах.
Разгрузка BondCalculator.vue (299 → < 235 строк):
Вынести <AppModal> + .events-scroll в src/app/components/BondDetailsModal.vue (< 85 строк) — для FX-режима таблица событий показывает также курс и сумму в валюте (Дата | Событие | Курс | Валюта | Сумма, ₽ | Накоплено, ₽).
Динамические подписи полей формы: Номинал, {{ currencyLabel }}, НКД при покупке, {{ currencyLabel }}, НКД при продаже, {{ currencyLabel }}, и в BondCouponEditor передавать :currency-label="currencyLabel" + :use-fx-field="isFxMode".
Кнопка «Добавить в лестницу»: при isFxMode делать :disabled="isFxMode" с title="Лестница поддерживает только рублёвые облигации" (чтобы не подмешать USD-номинал в рублёвую лестницу).
ЭТАП 2 — Третий режим ₽ (ЦБ) на графике «Динамика тела облигации» (Коммит 2)
2.4. Серверный кеш курсов ЦБ (server/cbr-fx-history.ts) + интеграция в server/bond-history.ts
Константы:
CBR_DYNAMIC_URL = "https://www.cbr.ru/scripts/XML_dynamic.asp"
CBR_CURRENCY_CODES: { USD: "R01235", EUR: "R01239", CNY: "R01375", CHF: "R01775", GBP: "R01035", AED: "R01230" }
CBR_FX_TTL_MS = 12 * 60 * 60 * 1000 (12 ч)
CBR_FX_TIMEOUT_MS = 10_000
CBR_FX_LOOKBACK_DAYS = 14 (запрос от firstTradeDate − 14 дн. для новогодних каникул)
CBR_FX_MAX_LAG_DAYS = 14 (максимальный лаг carry-forward курса ЦБ на выходные/праздники)
SQLite-схема (ensureCbrFxHistorySchema(db), вызывается в server/db.ts):
SQL
CREATE TABLE IF NOT EXISTS cbr_fx_history_daily (
  currency TEXT NOT NULL,
  rate_date TEXT NOT NULL,
  rate REAL NOT NULL,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (currency, rate_date)
);
CREATE INDEX IF NOT EXISTS idx_cbr_fx_lookup
  ON cbr_fx_history_daily (currency, rate_date);
Алгоритм loadCbrFxHistory(currency, fromDate, refresh):
Если !CBR_CURRENCY_CODES[currency] → вернуть [].
Дедуп через inFlight Map по ключу currency.
Прочитать из cbr_fx_history_daily по currency (ORDER BY rate_date ASC): rows, minDate, maxDate, lastFetchedAt.
neededFrom = addDaysIso(fromDate, -CBR_FX_LOOKBACK_DAYS), till = mskTodayIso().
Нужно ли идти в ЦБ:
Полный/расширенный догруз назад: если rows.length === 0 или minDate > neededFrom → запросить [neededFrom .. till] (покрывает случай, когда сначала открыли свежий выпуск 2025 года, а затем выпуск 2022 года!).
Инкрементальный догруз вперёд: иначе если refresh || (now - lastFetchedAt >= CBR_FX_TTL_MS) → запросить [addDaysIso(maxDate, 1) .. till].
Иначе → вернуть rows из SQLite (0 сетевых вызовов!).
Парсер parseCbrDynamicXml(xml) (чистая экспортируемая функция, тестируется в Vitest!): парсит <Record Date="DD.MM.YYYY">...<Nominal>...</Nominal><Value>...</Value></Record>, считает rate = parseFloat(value) / parseFloat(nominal), валидирует Number.isFinite(rate) && rate > 0, сортирует по rate_date ASC.
Записать одной транзакцией INSERT OR REPLACE; если ЦБ вернул 0 новых строк (выходной), обновить fetched_at на последней строке (чтобы не долбить ЦБ 12 часов).
При ошибке/таймауте/cooling down: если в SQLite есть rows → вернуть кеш; иначе вернуть [] (graceful degradation, не ронять loadBondHistory!).
Присоединение в server/bond-history.ts:
Pure helper attachFxRates(points: BondHistoryPoint[], fxRows: CbrFxRateRow[]): BondHistoryPoint[]:
Два указателя O(N + M) по отсортированным датам: для каждой точки p.date находится последний fxRow.rate_date <= p.date. Если разница <= CBR_FX_MAX_LAG_DAYS (14 дн.) → fxRate = fxRow.rate, иначе null.
В loadBondHistory: после сборки points (из кеша или ISS), если faceUnit !== "RUB" и points.length > 0, вызвать loadCbrFxHistory(faceUnit, points[0].date, refresh) в try/catch и пропустить points через attachFxRates. Для рублёвых бумаг (faceUnit === "RUB") вообще не обращаться к cbr_fx_history_daily!
2.5. Клиент Stage 2: режим ₽ (ЦБ) в bond-history* и BondPriceHistoryCard
src/shared/bond-history.ts & src/shared/bond-history-series.ts:
BondHistoryPoint: добавить опциональное fxRate?: number | null.
BondHistoryUnit = "pct" | "currency" | "rub".
В toBondPriceSeries(points, unit):
"rub": для каждой точки с p.fxRate != null && p.fxRate > 0 умножить O/H/L/C на (p.faceValue / 100) * p.fxRate (округление до 2 знаков). Точки без fxRate отбрасывать из свечей и мапить в WhitespaceData { time } для line.
В toBondParSeries(points, unit):
При unit === "rub": мапить точки с валидным fxRate в { time: p.date, value: round2(p.faceValue * p.fxRate) } (линия рублёвого эквивалента 100% номинала 1 000 USD × курс ЦБ — сразу видно, сколько дала валюта, а сколько сужение дисконта тела!).
В computeBondHistorySummary(points, unit):
Добавить isFx: boolean (normalizeFaceUnit(last.faceUnit) !== "RUB"), hasRubFx: boolean (есть точки с fxRate > 0), lastFxRate: number | null.
В режиме unit === "rub": currencyLabel = "₽", startPrice/lastPrice/minPrice/maxPrice/changeAbs/changePct считаются в ₽ (ЦБ), firstFaceValue = first.faceValue * first.fxRate, lastFaceValue = last.faceValue * last.fxRate.
useBondHistory.ts, useBondHistoryChart.ts, BondPriceHistoryCard.vue:
При смене бумаги на рублёвую (!summary.isFx) или отсутствии hasRubFx при unitMode === "rub" → автоматически переключать unitMode на "pct".
В BondPriceHistoryCard.vue:
Для рублёвой бумаги — прежние 2 кнопки [% от номинала | ₽].
Для валютной бумаги — 3 кнопки [% от номинала | {{ faceUnitLabel }} | ₽ (ЦБ)] (3-я кнопка :disabled="!summary?.hasRubFx" с пояснением при недоступности ЦБ).
В crosshair-легенде при unitMode === "rub" и point.fxRate: дописывать · ЦБ: {{ formatDecimal(point.fxRate) }} ₽ и · Номинал: {{ formatDecimal(point.faceValue * point.fxRate) }} ₽.
В useBondHistoryChart.ts (соблюдая уроки 12a771e!):
syncPriceFormat() форматирует "rub" как «12 345.67 ₽» (на всех правых сериях, сразу при переключении без смены темы!).
В режиме "rub" всегда рисовать динамическую пунктирную parSeries (faceValue × fxRate) и снимать статичную parLine через clearParLine() (owner.removePriceLine(line)).
3. Граничные случаи и защита архитектуры
Рублёвые облигации (SU26238RMFS4, SU52002RMFS1, SU29020RMFS3): isFxMode === false → форма, расчёт calculateBondV2, «Лестница», «Портфель» и 2-кнопочный график работают без единого изменения (0 регрессий).
ACCRUEDINT на TQCB (SUR) vs TQOD (USD): проверяется через isRubSettlementCurrency(bond.currencyId) — для SUR/RUB делится на курс ЦБ, для USD/EUR/CNY берётся как есть.
ЛДВ при сроке < 3 лет (напр. покупка на 2,5 года): fullHoldingYears возвращает 2 < 3 → льгота НЕ применяется, taxModeEffective = "regular", в результате явное предупреждение.
ИИС-3 при сроке бумаги < 5 лет (RU000A105JT4: 4,57 года): льгота применяется (т.к. срок 5 лет считается по счёту ИИС-3), но выводится явное предупреждение про 5-летний срок счёта; при прибыли > 30 млн ₽ превышение облагается по applyProgressiveTax2027.
Укрепление рубля (sellFxRate < buyFxRate): fxRevaluationRub < 0, revalTaxRub = 0; если saleProfitRub < 0, рублёвый убыток сальдируется с купонами года продажи (налог никогда не отрицательный: Math.max(0, base)).
Недоступность ЦБ РФ (XML_dynamic.asp): /api/bonds/:secid/history НЕ падает — отдаёт бары с fxRate = null, график работает в % и USD/CNY, кнопка ₽ (ЦБ) неактивна с подсказкой.
Экзотическая валюта вне списка ЦБ 6 валют: аналогично — isFxMode работает в калькуляторе (пользователь может ввести курс вручную), а в графике кнопка ₽ (ЦБ) неактивна.
Инварианты AGENTS.md §6–§7: все файлы < 300 стр., функции < 80 стр., 0 as any/@ts-ignore/v-html/alert()/onXxx-пропов, все тексты в UI_TEXT, SQL параметризован, fetchWithTimeout везде, TS 7 .vue blind-spot закрыт выносом логики в .ts.
4. Проверочные кейсы (TDD + ручной смок)
4.1. Golden-кейсы для TDD (СНАЧАЛА тесты, ПОТОМ код — AGENTS.md §5)
Эталонная бумага RU000A105JT4 (qty = 10, faceValueFx = 1000 USD, buyPrice = 77.50%, sellPrice = 100%, buyDate = "2026-12-18", sellDate = "2031-07-14" → holdingDays = 1669, fullYears = 4, buyNkdFx = 15.26 USD, sellNkdFx = 0, brokerCommissionPercent = 0.3%, 10 купонов по 17.50 USD с 2027-01-14 по 2031-07-14):
Кейс	Курс buy → sell	Режим	Вложено (USD / ₽)	Прибыль до НДФЛ (₽)	Переоценка (₽)	НДФЛ (₽)	НДФЛ переоц. (₽)	Экономия (₽)	Годовых ₽	Годовых USD (брутто 10.47%)
G1	83.29 → 83.29	regular	7 926.31 / 660 182.18	315 976.62	0.00	41 076.96	0.00	0.00	9.11 %	9.11 %
G2	83.29 → 110.00	regular	7 926.31 / 660 182.18	606 030.26	+211 078.45	78 783.93	27 440.20	0.00	17.47 %	8.44 %
G3	83.29 → 110.00	ldv	7 926.31 / 660 182.18	606 030.26	+211 078.45	22 036.62	0.00	56 747.32	19.35 %	9.86 %
G4	83.29 → 110.00	iis3	7 926.31 / 660 182.18	606 030.26	+211 078.45	0.00	0.00	78 783.93	20.08 %	10.47 %
G5	83.29 → 133.26	regular	7 926.31 / 660 182.18	858 619.09	+394 892.92	111 620.48	51 336.08	0.00	24.75 %	8.08 %
G6	83.29 → 70.80	regular	7 926.31 / 660 182.18	180 343.16	−98 703.47	23 444.61	0.00	0.00	5.20 %	9.59 %
(Допуск в тестах: ±0.05 ₽ и ±0.02 п.п. на промежуточные округления.)
Дополнительные юнит-тесты:
src/shared/__tests__/bond-fx.test.ts: G1–G6 + проверка алгебраического тождества bodyFxPartRub + nkdFxPartRub + fxRevaluationRub + couponsRub - commissionsRub === profitBeforeTaxRub; ldv при fullYears === 2 (taxModeEffective === "regular", taxWarnings.length === 1); iis3 при прибыли > 30 млн ₽; buildFxScenarios (5 строк, монотонность); fullHoldingYears (±1 день).
src/shared/__tests__/bond-moex.test.ts: парсинг RU000A105JT4 (FACEUNIT="USD", CURRENCYID="SUR", coupons[].valueFx = 17.5) и SU26238RMFS4 (FACEUNIT="SUR" → "RUB", valueFx === undefined).
server/__tests__/cbr-fx-history.test.ts: parseCbrDynamicXml (Nominal=1/10/100), кеш cbr_fx_history_daily (первый прогрев / повтор без сети / догруз назад / инкремент вперёд / fallback при ошибке), attachFxRates (точное совпадение, лаг <= 14 дн., null при > 14 дн.).
src/shared/__tests__/bond-history.test.ts: toBondPriceSeries, toBondParSeries, computeBondHistorySummary в режиме unit = "rub".
4.2. Ручной браузерный смок (Playwright / браузер, обе темы dark и light)
#	Бумага	Что проверить	Ожидаемый результат
С1	RU000A105JT4 (ГазКЗ-31Д, USD)	Загрузить → проверить автоподстановку курса ЦБ и НКД → «Рассчитать» при sellFx = 110	Бейдж USD, номинал 1 000 USD, купоны по 17,50 USD, НКД пересчитан ~15,26 USD (не 1 270,93!), расчёт показывает итог в USD и ₽, 3-факторную декомпозицию, НДФЛ с переоценки ~27,4 тыс. ₽, таблицу 5 сценариев
С2	RU000A105JT4	Переключить налоговый режим Брокерский → ЛДВ → ИИС-3 → Без налога	На ЛДВ: НДФЛ падает с ~78,8к до ~22,0к, переоценка 0 ₽, экономия +56,7к ₽, доходность USD растёт 8,44 → 9,86%; на ИИС-3: НДФЛ 0 ₽ + предупреждение про 5 лет счёта; кнопка «В лестницу» неактивна с подсказкой
С3	RU000A105JT4 + RU000A10BU23 (CNY)	График «Динамика тела»: переключить % ↔ USD/CNY ↔ ₽ (ЦБ) и Свечи ↔ Линия (без смены темы!)	Правая ось сразу меняется % → USD/CNY → ₽, в режиме ₽ (ЦБ) видна пунктирная линия рублёвого номинала 1000 × курс ЦБ, в легенде показывается ЦБ: XX,XX ₽, дублей PriceLine нет, консоль 0 ошибок
С4	SU26238RMFS4 (ОФЗ-ПД) после RU000A105JT4	Переключиться с USD-облигации на рублёвую ОФЗ	FX-блок и сценарии скрываются, unitMode графика сбрасывается с ₽ (ЦБ) на %, в графике только 2 кнопки `[%
С5	dark ↔ light + «Детали вычислений» + «Очистить»	Открыть модалку событий для FX-бумаги, сменить тему, очистить	Модалка показывает курс и суммы в USD и ₽, обе темы корректны (0 хардкода hex), «Очистить» возвращает чистую рублёвую форму
5. Definition of Done (AGENTS.md §9)

Шаг 0 выполнен, в отчёте приведены wc -l всех затронутых файлов (включая разгруженные bond-moex.ts < 235 и BondCalculator.vue < 235, и useBondCalculator.ts < 300)

pnpm typecheck и pnpm typecheck:node — exit 0

pnpm test — все тесты зелёные (TDD: сначала тесты bond-fx.test.ts, bond-moex.test.ts, cbr-fx-history.test.ts, bond-history.test.ts)

pnpm docs:check — exit 0 (при добавлении модулей/композаблов выполнить pnpm docs:sync)

pnpm build — успешно

Все изменённые/новые файлы < 300 строк, функции < 80 строк

grep -rn "as any\|@ts-ignore\|v-html\|alert(" src/ server/ → 0 новых попаданий; 0 onXxx-пропов

curl -s "localhost:7777/api/bonds/RU000A105JT4/history?board=TQCB" → HTTP 200, в точках присутствует числовой fxRate; повторный запрос без обращения к ЦБ/ISS

Браузерные смоки С1–С5 пройдены в обеих темах (dark и light), консоль 0 ошибок

3 поимённых коммита (1A, 1B, 2 — без git add -A)

Отчёт исполнителя заканчивается списком пропущенного и оставшихся рисков
