# ТЗ (Этап 1): XIRR и реинвестирование купонов в Калькуляторе облигаций (ОФЗ-ПД)

- **Дата:** 2026-12-09
- **Родмап:** `docs/plan-bond-reinvest.md` (Этап 1 из 2)
- **Роль:** Architect & TechLead (`docs/ai/architect.md`, `AGENTS.md`)
- **Закрываемый техдолг:** `TD-16` (XIRR вместо только простой годовой доходности) +
  база для `TD-20` (Этап 2).
- **База (ориентир):** `origin/master HEAD`.
- **Ограничения (hard):**
  - `server/*`, `package.json`, `src/shared/types.ts`, `src/shared/bonds.ts` (legacy v1) —
    **0 правок**.
  - Все существующие тесты (`bonds-v2.test.ts` и др.) проходят **без правок** (полная
    обратная совместимость `calculateBondV2`).
  - Каждый новый и изменённый файл `< 300` строк, каждая функция `< 80` строк
    (`AGENTS.md §6.1`).
  - `as any` / `@ts-ignore` = 0; `alert()` / `v-html` / `innerHTML` = 0 (`AGENTS.md §7`).
  - В Vue-компонентах **запрещены пропы `onXxx`** (правило `7421b7e` из `ARCHLEAD-MEMORY.md`).
  - При правке расчётного ядра — **сначала тесты** с ожидаемыми числами из §Проверочные кейсы,
    затем код (`AGENTS.md §5`).

---

## Шаг 0 (обязательный, до первой правки кода)

Локальный `origin/master HEAD` впереди среза аудита (`9501120`). До первой правки кодер обязан
выполнить:

```bash
git log --oneline -10
wc -l src/shared/bonds-v2.ts src/shared/bond-dates.ts \
      src/app/components/useBondCalculator.ts \
      src/app/components/BondCalculator.vue \
      src/app/components/BondResultPanel.vue
```

**Сверка на срезе `102e860` (выполнена при приёмке ТЗ, 2026-12-09):**

| Файл | Строк на `102e860` | Бюджет ТЗ |
|---|---|---|
| `src/shared/bonds-v2.ts` | 237 | < 270 |
| `src/shared/bond-dates.ts` | 86 | не меняется |
| `src/app/components/useBondCalculator.ts` | 261 | < 295 |
| `src/app/components/BondCalculator.vue` | 263 | < 298 |
| `src/app/components/BondResultPanel.vue` | 101 | < 125 |
| `src/shared/types.ts` | 288 | **0 правок** |

Запас по строкам на локальном HEAD больше, чем в срезе аудита, — но структура остаётся
прежней: форма реинвестирования выносится в отдельные `useBondReinvestForm.ts` /
`BondReinvestPanel.vue`, а не дописывается внутрь калькулятора.

Ещё проверить на актуальном HEAD:

- Актуальные CSS-токены из `src/styles/tokens.css` (без хардкода hex-цветов в новых стилях).
- Сигнатуру `fetchCbrRateValue(): Promise<number>` в `src/cbr.ts` (для подстановки актуальной
  КС ЦБ как дефолта ставки буфера, с fallback 14 при ошибке сети).
- `BondCouponItem` (`{ date: "YYYY-MM-DD"; valueRub: number }`) из `src/shared/bond-moex.ts`
  (реэкспортируется через `src/shared/types.ts`) — поля должны совпадать с тем, что в ТЗ.

---

## 🏗 Архитектурный разбор и Blast Radius

### Почему 3 режима и честная цена по доходности

- **`"none"` (по умолчанию):** купоны выводятся как денежный поток (текущее поведение
  `bonds-v2.ts`). При этом **всегда** дополнительно считается `xirrPercent` (закрывает `TD-16`).
- **`"buffer"`** (рекомендуемый защитный режим для длинных ОФЗ-ПД):
  - Купоны (после удержания НДФЛ при `noTax === false`, или 100% при `noTax === true`) уходят
    в отдельный короткий контур (ФДМ / короткие ОФЗ / вклад) и капитализируются по годовой
    ставке `reinvestRatePercent` до `sellDate`.
  - При просадке цены длинной ОФЗ дюрация позиции не растёт, а купонный поток формирует
    защитную подушку.
- **`"same_bond"`** (докупка той же ОФЗ-ПД по сценарной доходности — честное усреднение):
  - На дату покупки решается базовый `baseYtmPercent = solveImpliedYtm(...)` по полному графику
    купонов `params.coupons` до погашения (`matDate = max(lastCouponDate, sellDate)`).
  - На каждой купонной дате `t_i < sellDate` (в день выплаты купона НКД = 0) справедливая
    чистая цена 1 бумаги пересчитывается через дисконтирование всех оставшихся купонов
    (`date > t_i`) и номинала по сценарной ставке
    `scenarioYtm = max(0, baseYtmPercent + yieldShiftPp)` (например, +2 п.п. или +3 п.п.
    для сценария просадки цены).
  - На доступный нетто-купон + нераспределённый остаток `cashBuffer` покупается целое число
    бумаг (`floor(cash / (fairPrice * (1 + commission)))`), с учётом комиссии брокера.
  - Новые бумаги начинают приносить купоны со следующей выплаты, а в `sellDate` вся
    увеличенная позиция (`baseQty + extraQty`) продаётся/гасится по `sellPricePercent` +
    `sellNkd` за вычетом комиссии продажи.

### Blast Radius (файлы и бюджеты строк)

| Файл | Действие | Бюджет строк | Назначение |
|---|---|---|---|
| `src/shared/bond-xirr.ts` | новый | < 140 | `calculateXirr`, `priceBondByYield`, `solveImpliedYtm` — переиспользуется в Этапе 1 и Этапе 2 |
| `src/shared/bond-reinvest.ts` | новый | < 230 | Типы `BondReinvestMode`, `BondReinvestConfig`, `BondReinvestResult` + `simulateBondReinvest` (`buffer` / `same_bond`) |
| `src/shared/bonds-v2.ts` | изменить | < 270 | Опциональный `reinvest?: BondReinvestConfig` в `BondParamsV2`; `xirrPercent: number \| null` и `reinvest?: BondReinvestResult` в `BondResultV2` |
| `src/app/components/useBondReinvestForm.ts` | новый | < 110 | Реактивные поля реинвестирования (`mode`, `reinvestRatePercent`, `yieldShiftPp`), валидация, сброс, пресеты сдвига ставки |
| `src/app/components/BondReinvestPanel.vue` | новый | < 160 | Переиспользуемый блок формы для Калькулятора ОФЗ (`variant="bond"`) и Лестницы (`variant="ladder"` в Этапе 2) |
| `src/app/components/useBondCalculator.ts` | изменить | < 295 | Подключить `useBondReinvestForm("bond")`, пробросить `reinvest` в `calculateBondV2` |
| `src/app/components/BondCalculator.vue` | изменить | < 298 | Смонтировать `<BondReinvestPanel>` в форме + отображать события реинвестирования в модалке «Детали вычислений» |
| `src/app/components/BondResultPanel.vue` | изменить | < 125 | Показать XIRR всегда + блок сравнения «С реинвестированием» (+₽, +п.п., докуплено шт., остаток буфера, ИТОГО) |
| `src/shared/__tests__/bond-xirr.test.ts` | новый | < 140 | 8+ unit-тестов на XIRR, `priceBondByYield` и `solveImpliedYtm` |
| `src/shared/__tests__/bond-reinvest.test.ts` | новый | < 210 | 10+ unit-тестов на `buffer`, `same_bond`, просадку цены +3 п.п., досрочную продажу и разницу ИИС-3 vs брокер |

**Anti-Scope (строго НЕ трогать в Этапе 1):**

- `server/*`, `package.json`, `src/shared/types.ts`, `src/shared/bonds.ts`.
- `src/shared/bond-ladder.ts`, `BondLadder.vue` (это Этап 2).

---

## 📋 Детальное ТЗ (алгоритмы псевдокодом и контракты)

### 1. `src/shared/bond-xirr.ts` (новый чистый модуль, < 140 строк)

Константы:

```
DAYS_PER_YEAR = 365, DAY_MS = 86_400_000
XIRR_MIN_RATE = -0.99, XIRR_MAX_RATE = 10.0   // от −99% до +1000% годовых
MAX_NEWTON_ITER = 50, MAX_BISECT_ITER = 100, EPSILON = 1e-7
YTM_MIN_PERCENT = 0, YTM_MAX_PERCENT = 200
```

Типы и функции:

```
interface CashflowPoint:
  date: string      // YYYY-MM-DD
  amount: number    // ₽: отрицательный = отток (покупка/налог), положительный = приток

function calculateXirr(cashflows: CashflowPoint[]): number | null:
  // Возвращает годовую доходность в процентах (например 16.64), либо null если решение не определено.
  1. Отфильтровать потоки с валидной parseIsoDate(date) и конечной amount !== 0.
  2. Сгруппировать суммы с одинаковой датой (сохранить порядок по дате).
  3. Гарды: нужно >= 2 уникальные даты, хотя бы один amount < 0 и хотя бы один amount > 0.
     Если spanDays = (maxMs - minMs) / DAY_MS <= 0 → вернуть null.
  4. npv(r)  = sum(amount_i / (1 + r) ^ (days_i / DAYS_PER_YEAR))
     dnpv(r) = sum(-t_i * amount_i / (1 + r) ^ (t_i + 1))
  5. Сначала Ньютон-Рафсон от r = 0.15 (до MAX_NEWTON_ITER, с проверкой r > XIRR_MIN_RATE
     и |dnpv| > 1e-12). Если сошёлся (|npv(r)| < EPSILON) → вернуть r * 100.
  6. Fallback — бисекция на сетке подинтервалов в [XIRR_MIN_RATE, XIRR_MAX_RATE]
     (например, опорные точки [-0.99, -0.5, -0.2, 0, 0.1, 0.25, 0.5, 1, 2, 5, 10]),
     найти первый отрезок со сменой знака npv(a) * npv(b) <= 0,
     выполнить до MAX_BISECT_ITER шагов → вернуть mid * 100.
  7. Если смены знака нет → вернуть null.

function priceBondByYield(
  coupons: BondCouponItem[],
  faceValue: number,
  valuationDate: string,
  annualYieldPercent: number,
  maturityDate: string,
): number:
  // Справедливая грязная (= чистая на дату выплаты купона) цена 1 бумаги, ₽.
  1. t0 = parseIsoDate(valuationDate), matMs = parseIsoDate(maturityDate).
  2. Если t0 === null || matMs === null || faceValue <= 0 || matMs <= t0 → вернуть faceValue.
  3. y = max(0, annualYieldPercent) / 100.
  4. pv = 0
  5. Для каждого купона c из coupons, где parseIsoDate(c.date) > t0
     и c.date <= maturityDate и c.valueRub > 0:
       t = (parseIsoDate(c.date) - t0) / DAY_MS / DAYS_PER_YEAR
       pv += c.valueRub / (1 + y)^t
  6. tMat = (matMs - t0) / DAY_MS / DAYS_PER_YEAR
     pv += faceValue / (1 + y)^tMat
  7. Вернуть pv.

function solveImpliedYtm(
  coupons: BondCouponItem[],
  faceValue: number,
  buyDate: string,
  buyDirtyPricePerBond: number,
  maturityDate: string,
): number | null:
  // Находит годовой YTM (%) по грязной цене покупки (чистая цена + buyNkd) бисекцией на [0, 200].
  1. Если buyDirtyPricePerBond <= 0 || faceValue <= 0 || buyDate >= maturityDate → вернуть null.
  2. Проверить границы:
     pvLow  = priceBondByYield(..., YTM_MIN_PERCENT),
     pvHigh = priceBondByYield(..., YTM_MAX_PERCENT).
     Если buyDirtyPricePerBond >= pvLow  → вернуть 0.
     Если buyDirtyPricePerBond <= pvHigh → вернуть YTM_MAX_PERCENT.
  3. Бисекция 80 итераций (монотонное убывание pv(y)) → вернуть mid (%).
```

### 2. `src/shared/bond-reinvest.ts` (новый чистый модуль, < 230 строк)

Константы:

```
PERCENT_DIVISOR = 100, DAY_MS = 86_400_000, DAYS_PER_YEAR = 365
MIN_REINVEST_PRICE_RUB = 1   // защита от деления на 0
```

Контракты:

```
export type BondReinvestMode = "none" | "buffer" | "same_bond";

export interface BondReinvestConfig {
  mode: BondReinvestMode;
  /** Годовая ставка денежного буфера (ФДМ / короткие ОФЗ), % — для mode === "buffer". */
  reinvestRatePercent: number;
  /** Сдвиг рыночной доходности (п.п.) при докупке той же ОФЗ — для mode === "same_bond".
   *  Положительное значение = рост ставок / просадка цены длинной ОФЗ (напр. +2 или +3). */
  yieldShiftPp: number;
}

export interface BondReinvestResult {
  mode: Exclude<BondReinvestMode, "none">;
  /** Исходный YTM позиции при покупке (%), для отображения в UI и аудита. */
  baseYtmPercent: number | null;
  /** Применённая ставка реинвестирования (буфера или scenarioYtm = baseYtm + yieldShiftPp), %. */
  appliedRatePercent: number;
  /** Количество докупленных облигаций (0 в режиме buffer). */
  extraQuantity: number;
  /** Доп. купоны, полученные на докупленные облигации (до налога), ₽. */
  extraCouponsGross: number;
  /** Доход буфера (до налога), ₽ (0 в режиме same_bond). */
  bufferInterestGross: number;
  /** Доп. комиссии на докупку и продажу докупленных лотов, ₽. */
  extraCommissions: number;
  /** Доп. НДФЛ, возникший из-за реинвестирования (на доход буфера или на доп. купоны/разницу), ₽. */
  extraTaxAmount: number;
  /** Нераспределённый денежный остаток к дате продажи, ₽. */
  endingCashBuffer: number;
  /** Итого на руках с учётом реинвестирования (после всех налогов и комиссий), ₽. */
  finalAmount: number;
  /** Чистая прибыль с реинвестированием: finalAmount - totalInvested, ₽. */
  netProfit: number;
  /** Чистый денежный эффект реинвестирования: finalAmount - baseFinalAmount, ₽
   *  (может быть < 0 при досрочной продаже на просадке!). */
  effectRub: number;
  /** Эффективная годовая доходность (CAGR от totalInvested до finalAmount за holdingDays), %. */
  effectiveAnnualYieldPercent: number;
  /** Разница в п.п. между effectiveAnnualYieldPercent и базовой annualYieldPercent (или базовым CAGR). */
  effectYieldPp: number;
  /** Детальные события реинвестирования для модалки (пусто, если showDetails === false). */
  events: BondEventV2[];
}
```

#### Алгоритм `simulateBondReinvest`

Общий принцип налогообложения купонов до реинвестирования: для календарного года `Y`
считаем маржинальный НДФЛ на купон:

```
marginalTax(prevYearBase, delta) =
  noTax ? 0 : applyProgressiveTax(prevYearBase + delta) - applyProgressiveTax(prevYearBase)
```

Это строго согласовано с прогрессивной шкалой 13%/15% (`src/shared/tax.ts`,
`applyProgressiveTax`) и гарантирует, что на брокерском счёте в реинвест попадает именно
нетто-купон (а на ИИС-3 при `noTax: true` — 100% купона).

**Ветка А: `mode === "buffer"`**

```
1. Инициализировать:
   yearCouponBase = Map<number, number>()
   bufferPrincipal = 0
   bufferInterestGross = 0
   bufferInterestTax = 0
   rGross = max(0, config.reinvestRatePercent) / 100
   // shortcut: TD-34 — налог на доход буфера при noTax = false аппроксимируется
   // эффективной ставкой 13% через нетто-ставку капитализации rGross * 0.87.

   Для каждого активного купона c (в хронологическом порядке):
     grossCoupon = baseQty * c.valueRub
     year = Number(c.date.slice(0, 4))
     couponTax = marginalTax(yearCouponBase[year], grossCoupon)
     yearCouponBase[year] += grossCoupon
     netCoupon = grossCoupon - couponTax
     daysLeft = (sellMs - parseIsoDate(c.date)) / DAY_MS
     если noTax:
       grown = netCoupon * (1 + rGross)^(daysLeft / 365)
       interestGross = grown - netCoupon
       interestTax = 0
     иначе:
       grownGross = netCoupon * (1 + rGross)^(daysLeft / 365)
       grownNet   = netCoupon * (1 + rGross * 0.87)^(daysLeft / 365)
       interestGross = grownGross - netCoupon
       interestTax   = grownGross - grownNet
     bufferPrincipal += netCoupon
     bufferInterestGross += interestGross
     bufferInterestTax += interestTax

2. netBufferGain = bufferInterestGross - bufferInterestTax
   finalAmount = baseFinalAmount + netBufferGain
   effectRub = netBufferGain
   extraTaxAmount = bufferInterestTax
   endingCashBuffer = bufferPrincipal + netBufferGain

3. effectiveAnnualYieldPercent =
   totalInvested > 0 && holdingDays > 0 && finalAmount > 0
     ? ((finalAmount / totalInvested)^(365 / holdingDays) - 1) * 100
     : 0
```

Проверка инварианта: при `reinvestRatePercent = 0` → `bufferInterestGross = 0`, `effectRub = 0`,
`finalAmount === baseFinalAmount`.

**Ветка Б: `mode === "same_bond"`**

```
1. Определить дату погашения выпуска для дисконтирования:
   validCoupons = все валидные купоны из params.coupons (включая ПОСЛЕ sellDate,
                  если бумага продаётся досрочно!)
   lastCouponDate = max(validCoupons.date) или sellDate
   maturityDate = lastCouponDate > sellDate ? lastCouponDate : sellDate

2. Вычислить
   baseYtmPercent = solveImpliedYtm(validCoupons, faceValue, buyDate,
                                    buyCleanPrice + buyNkd, maturityDate).
   Если baseYtmPercent === null → fallback 0.
   scenarioYtm = max(0, baseYtmPercent + config.yieldShiftPp)

3. Симуляция по активным купонам activeCoupons (buyDate < c.date <= sellDate):
   extraQty = 0, extraBuyCostClean = 0, extraBuyCommission = 0
   extraCouponsGross = 0, cashBuffer = 0, sumTaxC = 0
   yearBase = Map<number, number>()

   Для каждого купона c из activeCoupons:
     year = Number(c.date.slice(0, 4))
     prevBase = yearBase.get(year) ?? 0
     grossC = (baseQty + extraQty) * c.valueRub
     taxC = marginalTax(prevBase, grossC)
     yearBase.set(year, prevBase + grossC)
     extraCouponsGross += extraQty * c.valueRub
     sumTaxC += taxC
     cashBuffer += grossC - taxC

     если c.date < sellDate:
       fairPrice = max(MIN_REINVEST_PRICE_RUB,
                       priceBondByYield(validCoupons, faceValue, c.date,
                                        scenarioYtm, maturityDate))
       unitCost = fairPrice * (1 + commissionPercent / 100)
       bought = Math.floor(cashBuffer / unitCost)
       если bought > 0:
         buyGross = bought * fairPrice
         buyFee = buyGross * (commissionPercent / 100)
         cashBuffer -= buyGross + buyFee
         extraQty += bought
         extraBuyCostClean += buyGross
         extraBuyCommission += buyFee
         (если showDetails → событие "reinvest":
          `Докупка ${bought} шт. по ${(fairPrice / faceValue * 100).toFixed(2)}%`)

4. Продажа / погашение на sellDate:
   baseSellNet = baseQty * (sellCleanPrice + sellNkd) - baseSellCommission
   extraSellGross = extraQty * (sellCleanPrice + sellNkd)
   extraSellCommission = extraSellGross * (commissionPercent / 100)
   extraSellNet = extraSellGross - extraSellCommission

5. Пересчёт годового НДФЛ целиком (с учётом докупленных лотов) по единому правилу bonds-v2.ts:
   Для каждого года Y (из yearBase ∪ {sellYear}):
     couponIncome = yearBase.get(Y) ?? 0
     если Y === sellYear:
       totalPriceDiff = basePriceDiff + (extraQty * sellCleanPrice - extraBuyCostClean)
       totalNkdDiff   = baseNkdDiff + extraQty * sellNkd
       totalComm      = baseTotalCommission + extraBuyCommission + extraSellCommission
     иначе:
       totalPriceDiff = 0, totalNkdDiff = 0, totalComm = 0
     taxableBase = max(0, couponIncome + totalPriceDiff + totalNkdDiff - totalComm)
     yearTaxTotal += noTax || taxableBase <= 0 ? 0 : applyProgressiveTax(taxableBase)

   finalAmount = cashBuffer + baseSellNet + extraSellNet - (yearTaxTotal - sumTaxC)
   netProfit = finalAmount - totalInvested
   effectRub = finalAmount - baseFinalAmount
   extraTaxAmount = yearTaxTotal - baseTaxAmount
   extraCommissions = extraBuyCommission + extraSellCommission
```

Проверка инварианта (критично для теста):

```
finalAmount === totalInvested + baseCoupons + extraCouponsGross
             + totalPriceDiff + totalNkdDiff - totalAllCommissions - yearTaxTotal
```

### 3. Изменения в `src/shared/bonds-v2.ts` (< 270 строк)

- В `BondParamsV2` добавить опциональное поле `reinvest?: BondReinvestConfig;`.
- В `BondEventV2["type"]` расширить union: `"coupon" | "sell" | "tax" | "reinvest"`.
- В `BondResultV2` добавить поля:
  - `xirrPercent: number | null;` (считается всегда по базовым денежным потокам через
    `calculateXirr`);
  - `reinvest?: BondReinvestResult;` (заполняется только когда `params.reinvest &&
    params.reinvest.mode !== "none"`).

### 4. UI-слой

#### 4.1. `src/app/components/useBondReinvestForm.ts` (новый, < 110 строк)

- Параметр: `variant: "bond" | "ladder"`.
- Константы: `DEFAULT_BUFFER_RATE = "14"`, `DEFAULT_YIELD_SHIFT = "0"`,
  `MIN_SHIFT_PP = -20`, `MAX_SHIFT_PP = 30`, `MAX_BUFFER_RATE = 100`.
- Refs: `reinvestMode`, `reinvestRatePercent` (с опциональной подгрузкой КС ЦБ через
  `fetchCbrRateValue()` при монтировании без перезаписи ручного ввода), `yieldShiftPp`
  (разрешает знак `-`).
- `validateReinvest()`, `setYieldShiftPreset(shift: number)`, `resetReinvest()`.

#### 4.2. `src/app/components/BondReinvestPanel.vue` (новый, < 160 строк)

**Никаких пропов `onXxx`!** Пропы: `variant`, `mode`, `ratePercent`, `yieldShiftPp`, `noTax`;
события: `update:mode`, `update:ratePercent`, `update:yieldShiftPp`.

- Селект «Реинвестирование купонов»:
  - `none` → «Без реинвестирования»
  - `buffer` → «В денежный буфер (ФДМ / короткие ОФЗ)»
  - для `variant === "bond"`: `same_bond` → «Докупка этой же ОФЗ (по справедливой цене)»
  - для `variant === "ladder"`: `nearest_rung` → «В ближайшую открытую ступень лестницы»
- При `mode === "buffer"`: поле «Ставка буфера, % годовых» + подсказка про защиту
  от роста дюрации.
- При `mode === "same_bond"` или `"nearest_rung"`: поле «Сдвиг рыночной доходности, п.п.» +
  пресеты −2 п.п., 0 п.п., +2 п.п. (просадка), +4 п.п. + пояснение эффекта до погашения
  vs досрочной продажи.
- Налоговая подсказка (при `mode !== "none"`): брокерский счёт (нетто-купон) vs ИИС-3
  (100% купона).

#### 4.3. `useBondCalculator.ts` (< 295 строк) и `BondCalculator.vue` (< 298 строк)

- Подключить `useBondReinvestForm("bond")`, пробросить `reinvest` в `calculateBondV2`.
- В `BondCalculator.vue` смонтировать `<BondReinvestPanel variant="bond" ... />`; в модалке
  «Детали вычислений» отображать
  `result.reinvest?.events.length ? result.reinvest.events : result.events`.

#### 4.4. `BondResultPanel.vue` (< 125 строк)

- Всегда выводить «Эффективная годовая (XIRR)».
- При `result.reinvest`: показать блок «С реинвестированием» (применённая ставка,
  докуплено шт. / доход буфера, остаток кэша, эффект +₽ / +п.п., эффективная годовая CAGR,
  ИТОГО с реинвестированием).

---

## 🛡 Граничные случаи и защита архитектуры

| Кейс | Ожидаемое поведение |
|---|---|
| `coupons = []` (дисконтная ОФЗ) | `extraQuantity = 0`, `bufferInterestGross = 0`, `effectRub = 0`, `finalAmount === baseFinalAmount`, XIRR считается по `[-totalInvested, +sellNet]` |
| `reinvestRatePercent = 0` (buffer) | `effectRub = 0`, `finalAmount === baseFinalAmount` |
| Купон меньше цены 1 бумаги (`same_bond`) | Копится в `cashBuffer` до накопления на 1 бумагу с комиссией |
| `baseYtm + yieldShiftPp < 0` | Клэмпится к 0%, без `Infinity`/`NaN` |
| Невалидный ввод (`yieldShiftPp = "abc"`, `rate = "-5"`) | Inline `.form-error`, без `alert()` |
| Убыток (`finalAmount <= 0`) | `effectiveAnnualYieldPercent = 0`, без `NaN` |
| Vue 3 и безопасность | 0 `v-html`/`innerHTML`, 0 `as any`, 0 `onXxx`-пропов |

---

## 🧪 Проверочные кейсы (для TDD-тестов и ручной проверки)

### Кейс 1 — Базовый XIRR и Денежный буфер (ИИС-3 vs Брокер)

**Вход:** `quantity = 10`, `faceValue = 1000`, `buyPricePercent = 100`, `sellPricePercent = 100`,
`buyDate = "2026-01-01"`, `sellDate = "2028-01-01"` (730 дн.), 4 купона по 80 ₽
(2026-07-02, 2027-01-01, 2027-07-02, 2028-01-01), `buyNkd = 0`, `sellNkd = 0`,
`brokerCommissionPercent = 0`.

**Ожидаемо (`noTax: true`):**

- База: `totalInvested = 10 000 ₽`, `totalCoupons = 3 200 ₽`, `finalAmount = 13 200 ₽`,
  `annualYieldPercent = 16,00 %`, `xirrPercent ≈ 16,64 %` (±0,05 п.п.).
- Режим `buffer` (14 %): `bufferInterestGross ≈ 340,24 ₽`, `finalAmount ≈ 13 540,24 ₽`,
  `effectRub ≈ +340,24 ₽`, `effectiveAnnualYieldPercent ≈ 16,36 %`.

**Ожидаемо (`noTax: false`, брокер 13%):**

- База: налог на купоны 416 ₽, `finalAmount = 12 784 ₽`.
- Режим `buffer` (14 %): чистый доход буфера ≈ 257,14 ₽, `finalAmount ≈ 13 041,14 ₽`.

### Кейс 2 — Длинная ОФЗ-ПД: просадка цены +3 п.п. до погашения (`same_bond`)

**Вход:** `quantity = 100`, `faceValue = 1000`, `buyPricePercent = 80`
(`totalInvested = 80 000 ₽`), `sellPricePercent = 100`, `buyDate = "2026-01-01"`,
`sellDate = "2031-01-01"` (5 лет), 10 полугодовых купонов по 50 ₽
(2026-07-01 … 2031-01-01), `commission = 0`, `noTax = true`.

**Ожидаемо:**

- `baseYtmPercent ≈ 16,59 %`.
- Без реинвестирования: `finalAmount = 150 000 ₽`.
- `same_bond`, `yieldShiftPp = 0`: `extraQuantity = 63`, `endingCashBuffer ≈ 9 044,50 ₽`,
  `finalAmount ≈ 172 044,50 ₽` (`effectRub ≈ +22 044,50 ₽`).
- `same_bond`, `yieldShiftPp = +3`: `extraQuantity = 68` (+5 шт. дешевле!),
  `endingCashBuffer ≈ 8 591,34 ₽`, `finalAmount ≈ 176 591,34 ₽`
  (`finalAmount(+3) > finalAmount(0)`).

### Кейс 3 — Длинная ОФЗ-ПД: досрочная продажа на просадке (`sellDate < matDate`)

**Вход:** та же ОФЗ 2031, `sellDate = "2028-01-01"`, `sellPricePercent = 72`, полный график
из 10 купонов до 2031 года сохранён в `params.coupons`, `noTax = true`.

**Ожидаемо:** `effectRub(buffer 14%) > 0` и `finalAmount(buffer 14%) > finalAmount(same_bond +3 п.п.)`
при глубокой просадке цены выхода.

### Кейс 4 — Денежная сверка и комиссии

Любой кейс `same_bond` с `brokerCommissionPercent = 0.3` и `noTax = false`:

```
reinvest.finalAmount === totalInvested + baseCoupons + extraCouponsGross
                       + totalPriceDiff + totalNkdDiff - totalAllCommissions - totalTax
```

(допуск `1e-6`).

---

## ✅ Definition of Done (`AGENTS.md §9`)

- [ ] Выполнен Шаг 0 (`git log -10`, `wc -l`, проверка токенов и `src/cbr.ts` на HEAD).
- [ ] `npm run typecheck` и `npm run typecheck:node` — exit 0.
- [ ] `npm test` — все существующие тесты + новые `bond-xirr.test.ts` и `bond-reinvest.test.ts`
      зелёные (кейсы 1–4 закреплены числами).
- [ ] `npm run build` — `dist/` и `dist/server/server.js` собраны без ошибок.
- [ ] Все изменённые и новые файлы < 300 строк, функции < 80 строк.
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → 0.
- [ ] `grep -rn "v-html\|innerHTML\|alert(" src/app/components/BondReinvestPanel.vue
      src/app/components/useBondReinvestForm.ts` → 0.
- [ ] В `BondReinvestPanel.vue` нет пропов `onXxx`.
- [ ] Ручная проверка в браузере: загрузка реальной длинной ОФЗ (SU26238RMFS4 / SU26239RMFS2)
      из MOEX ISS, переключение всех 3 режимов, сравнение «Без налога» vs брокер, модалка
      «Показать вычисление».
- [ ] Диф минимален (§6.7), все `shortcut:`-комментарии (`TD-34`) занесены в
      `docs/tech-debt.md` (§6.8).
- [ ] В финальной реплике кодера указан список пропущенного и оставшихся рисков.
