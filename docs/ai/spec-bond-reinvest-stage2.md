# ТЗ (Этап 2): Реинвестирование купонов и XIRR в Лестнице облигаций (закрытие TD-16 и TD-20)

- **Дата:** 2026-12-09
- **Родмап:** `docs/plan-bond-reinvest.md` (Этап 2 из 2)
- **Пререквизит:** Этап 1 (`docs/ai/spec-bond-reinvest-stage1.md`) реализован и влит в `HEAD`
  (доступны `src/shared/bond-xirr.ts`, `src/app/components/useBondReinvestForm.ts`,
  `src/app/components/BondReinvestPanel.vue`).
- **Роль:** Architect & TechLead (`docs/ai/architect.md`, `AGENTS.md`)
- **Закрываемый техдолг:** `TD-20` (купоны не реинвестируются в лестнице) + финальное закрытие
  `TD-16` и `TD-20` в `docs/tech-debt.md`.
- **Ограничения (hard):**
  - `server/*`, `package.json`, `src/shared/types.ts`, `src/shared/bonds-v2.ts` — **0 правок**.
  - Все существующие тесты (`bond-ladder.test.ts` и др.) проходят **без правок**
    (`reinvest` в `LadderCalcParams` — опциональный).
  - Каждый новый и изменённый файл `< 300` строк, каждая функция `< 80` строк
    (`AGENTS.md §6.1`).
  - `as any` / `@ts-ignore` = 0; `alert()` / `v-html` / `innerHTML` = 0 (`AGENTS.md §7`).
  - В SFC **нет пропов `onXxx`** (`7421b7e`).
  - TDD для расчётного ядра: сначала `bond-ladder-reinvest.test.ts`, затем код (`AGENTS.md §5`).

---

## Шаг 0 (обязательный, до первой правки кода)

После влития Этапа 1 кодер обязан выполнить:

```bash
git log --oneline -10
wc -l src/shared/bond-ladder.ts src/shared/bond-xirr.ts \
      src/app/components/useBondLadderForm.ts \
      src/app/components/useBondLadder.ts \
      src/app/components/BondLadder.vue \
      src/app/components/BondLadderSummary.vue \
      src/app/components/BondReinvestPanel.vue
```

**Сверка на срезе `102e860` (до Этапа 1, 2026-12-09):**

| Файл | Строк | Бюджет ТЗ |
|---|---|---|
| `src/shared/bond-ladder.ts` | 242 | < 275 |
| `src/app/components/useBondLadderForm.ts` | 162 | < 200 |
| `src/app/components/useBondLadder.ts` | 254 | < 275 |
| `src/app/components/BondLadder.vue` | 283 | < 280 |
| `src/app/components/BondLadderSummary.vue` | 69 | < 145 |

⚠️ `BondLadder.vue` уже 283 строки при бюджете `< 280`: кодер обязан **сначала вычесть**
монтируемый блок реинвестирования (или вынести мелкий хелпер в существующий модуль), а не
дописывать поверх. Если не получается без правки `src/shared/*` — сообщить блокером, а не
расширять файл.

Ещё проверить на актуальном HEAD:

- Точные экспорты `src/shared/bond-xirr.ts` (`calculateXirr`, `priceBondByYield`).
- Что `BondReinvestPanel.vue` и `useBondReinvestForm.ts` из Этапа 1 уже поддерживают
  `variant="ladder"` (в т.ч. опцию `nearest_rung`).
- Что после правок `bond-ladder.ts`, `useBondLadder.ts` и `BondLadder.vue` остаются
  строго < 300 строк.

---

## 🏗 Архитектурный разбор и Blast Radius

### Модель реинвестирования для лестницы ОФЗ-ПД

В лестнице купоны приходят от всех ступеней в разные даты. Чтобы длинные ступени при росте
ставок не раздували дюрацию портфеля, реализуются 3 прозрачных режима:

- **`"none"` (по умолчанию):** текущее поведение `calculateLadder`, плюс **всегда** вычисляется
  портфельный `xirrPercent` по всем денежным потокам лестницы (`-cost` в `buyDate`, `+coupons`
  в даты купонов, `+redemption` в `matDate`, `-yearTaxes` в конце каждого года / последней
  дате погашения).
- **`"buffer"`** (защитный денежный буфер ФДМ / короткие ОФЗ):
  - Все нетто-купоны всех ступеней капитализируются в денежном буфере по годовой ставке
    `reinvestRatePercent` до горизонта лестницы `horizonDate = max(rung.bond.matDate)`.
  - Начальный `leftoverCash` не включается в эффект реинвестирования купонов (фиксируется
    в подсказке UI).
- **`"nearest_rung"`** (перелив купонов в ближайшую открытую ступень лестницы):
  - Все нетто-купоны лестницы стекаются в общий `cashBuffer` по хронологическому графику дат.
  - На каждой купонной дате `t`:
    - Выбирается ближайшая открытая ступень — ступень `r` с минимальной `r.bond.matDate`,
      для которой `daysBetween(t, r.bond.matDate) >= MIN_TARGET_RUNG_DAYS` (30 дней). Выбор
      ближайшей ступени защищает от раздувания дюрации при просадке длинных ОФЗ.
    - Справедливая грязная цена целевой ступени на дату `t`:
      `dirtyPrice = priceBondByYield(r.bond.coupons, r.bond.faceValue, t,
      max(0, r.ytmPercent + yieldShiftPp), r.bond.matDate)`.
    - Линейный НКД `nkd = estimateAccruedInt(r.bond.coupons, t)` (`shortcut: TD-35`).
    - Покупается целое число лотов
      `lots = floor(cashBuffer / (lotSize * dirtyPrice * (1 + commission / 100)))`.
    - Новые лоты (`extraQty = lots * lotSize`) получают все последующие купоны этой ступени
      и погашение по номиналу.
  - Погашения самих ступеней (`redemption`) не роллируются в вымышленные будущие выпуски
    (указывается в подсказке UI).

### Blast Radius (файлы и бюджеты строк)

| Файл | Действие | Бюджет строк | Назначение |
|---|---|---|---|
| `src/shared/bond-ladder-reinvest.ts` | новый | < 220 | `LadderReinvestMode`, `LadderReinvestConfig`, `LadderReinvestResult`, `estimateAccruedInt`, `simulateLadderReinvest` |
| `src/shared/bond-ladder.ts` | изменить | < 275 | Опциональный `reinvest?: LadderReinvestConfig` в `LadderCalcParams`; `xirrPercent: number \| null` и `reinvest?: LadderReinvestResult` в `LadderResult`; удалить `shortcut: TD-20` |
| `src/app/components/useBondLadderForm.ts` | изменить | < 200 | Подключить `useBondReinvestForm("ladder")`, пробросить валидацию и сброс |
| `src/app/components/useBondLadder.ts` | изменить | < 275 | Передать `reinvest` в `calculateLadder(...)`, мгновенный `rebuild()` при смене режима/параметров |
| `src/app/components/BondLadder.vue` | изменить | < 280 | Смонтировать `<BondReinvestPanel variant="ladder" ... />` (переиспользование из Этапа 1) |
| `src/app/components/BondLadderSummary.vue` | изменить | < 145 | Вывести портфельный XIRR и секцию «С реинвестированием» |
| `src/shared/__tests__/bond-ladder-reinvest.test.ts` | новый | < 190 | 8+ unit-тестов на портфельный XIRR, `buffer`, `nearest_rung`, просадку +3 п.п. и налоговый инвариант |
| `docs/tech-debt.md` | изменить | — | Закрыть `TD-16` и `TD-20`, добавить `TD-34` / `TD-35` |

---

## 📋 Детальное ТЗ (алгоритмы псевдокодом и контракты)

### 1. `src/shared/bond-ladder-reinvest.ts` (новый чистый модуль, < 220 строк)

Константы:

```
PERCENT_DIVISOR = 100, DAY_MS = 86_400_000, DAYS_PER_YEAR = 365
MIN_TARGET_RUNG_DAYS = 30, MIN_REINVEST_PRICE_RUB = 1, DEFAULT_COUPON_PERIOD_DAYS = 182
```

Контракты:

```
export type LadderReinvestMode = "none" | "buffer" | "nearest_rung";

export interface LadderReinvestConfig {
  mode: LadderReinvestMode;
  reinvestRatePercent: number;   // для "buffer"
  yieldShiftPp: number;          // для "nearest_rung"
}

export interface LadderReinvestPurchase {
  secid: string;
  shortName: string;
  extraLots: number;
  extraQuantity: number;
  spentRub: number;
}

export interface LadderReinvestResult {
  mode: Exclude<LadderReinvestMode, "none">;
  horizonDate: string;
  appliedRatePercent: number | null;
  extraCouponsGross: number;
  bufferInterestGross: number;
  extraCommissions: number;
  extraTaxAmount: number;
  endingCashBuffer: number;
  purchasesByRung: LadderReinvestPurchase[];
  totalExtraLots: number;
  finalAmount: number;
  netProfit: number;
  effectRub: number;
  xirrPercent: number | null;
  effectXirrPp: number | null;
}
```

#### Вспомогательная функция `estimateAccruedInt(coupons, dateIso): number`

```
// shortcut: TD-35 — линейный НКД по соседним датам из графика купонов
1. Отсортировать валидные купоны по дате.
2. Найти первый купон next с next.date > dateIso.
   Если нет или есть купон ровно на dateIso → вернуть 0.
3. Найти предыдущий купон prev (< dateIso):
   - Если prev есть: periodDays = daysBetween(prev.date, next.date),
     elapsed = daysBetween(prev.date, dateIso).
   - Иначе: periodDays = DEFAULT_COUPON_PERIOD_DAYS,
     elapsed = max(0, periodDays - daysBetween(dateIso, next.date)).
4. Вернуть periodDays > 0 ? next.valueRub * clamp(elapsed / periodDays, 0, 1) : 0.
```

#### Алгоритм `simulateLadderReinvest`

1. `horizonDate = max(r.rung.bond.matDate)`. Если ступеней нет → вернуть `null`.
2. **Ветка `mode === "buffer"`:**
   - Отсортировать все купонные события `(date, grossAmount)` по всем ступеням; удержать
     маржинальный годовой НДФЛ (если `!noTax`); нарастить каждый нетто-купон от `date` до
     `horizonDate` по формуле Этапа 1 (`shortcut: TD-34`).
   - Посчитать `finalAmount`, `effectRub` и портфельный `xirrPercent`.
3. **Ветка `mode === "nearest_rung"`:**
   - По каждой уникальной дате купона `d`:
     - Начислить купоны `(baseQty[i] + extraQty[i]) * valueRub` всех ступеней с выплатой в `d`,
       удержать маржинальный НДФЛ года, прибавить нетто в `cashBuffer`.
     - Выбрать ближайшую открытую ступень `target`
       (`daysBetween(d, matDate) >= MIN_TARGET_RUNG_DAYS`).
     - Вычислить
       `dirtyPrice = max(MIN_REINVEST_PRICE_RUB,
       priceBondByYield(target.bond.coupons, target.bond.faceValue, d,
       max(0, target.ytmPercent + yieldShiftPp), target.bond.matDate))`,
       `nkd = estimateAccruedInt(...)`, `cleanPrice = max(0, dirtyPrice - nkd)`.
     - Купить `lots = Math.floor(cashBuffer / (lotSize * dirtyPrice * (1 + commission / 100)))`
       лотов, обновить `extraQty`, `extraLots`, `extraBuyCostClean`, `extraBuyNkd`,
       `extraBuyComm`, `spentRub`, `cashBuffer`.
   - Пересчитать годовой НДФЛ по всем годам (`byYear`), включая доп. купоны,
     `extraPriceDiff = extraQty * faceValue - extraBuyCostClean`,
     `extraNkdDiff = -extraBuyNkd` и `extraBuyComm` в год погашения каждой ступени.
   - Денежная сверка:
     `finalAmount = cashBuffer + sum((baseQty + extraQty) * faceValue) - (totalYearTax - withheldCouponTax)`.

### 2. Изменения в `src/shared/bond-ladder.ts` (< 275 строк)

- Добавить `reinvest?: LadderReinvestConfig` в `LadderCalcParams`, `xirrPercent: number | null`
  и `reinvest?: LadderReinvestResult` в `LadderResult`.
- Считать базовый `xirrPercent` через `calculateXirr`; вызывать `simulateLadderReinvest`
  при `mode !== "none"`.
- Удалить маркер `// shortcut: TD-20`.

### 3. UI-слой Лестницы (переиспользование Этапа 1)

- `useBondLadderForm.ts` (< 200 строк): подключить `useBondReinvestForm("ladder")`.
- `useBondLadder.ts` (< 275 строк): передать `reinvest` в `calculateLadder(...)` +
  `watch([reinvestMode, reinvestRatePercent, yieldShiftPp])` → мгновенный `rebuild()`
  **без повторных запросов к MOEX ISS**.
- `BondLadder.vue` (< 280 строк): смонтировать `<BondReinvestPanel variant="ladder" ... />`.
- `BondLadderSummary.vue` (< 145 строк): показать XIRR + секцию «С реинвестированием»
  (эффект +₽ / +п.п. XIRR, докупки по ступеням, остаток кэша, примечание о нероллировании
  тела погашенных ступеней, ИТОГО к `horizonDate`).

---

## 🛡 Граничные случаи и 🧪 Проверочные кейсы (`bond-ladder-reinvest.test.ts`)

1. **Портфельный XIRR базовой лестницы (`none`):** 2 ступени (1 г. и 2 г., купон 14% 2×/год,
   цена 100%, `noTax: true`) → `xirrPercent ≈ 14,49%` (±0,1 п.п.), при `noTax: false` строго ниже.
2. **Нулевой буфер (`buffer`, 0%):** `effectRub === 0`, `finalAmount === baseFinalAmount`.
3. **Буфер (`buffer`, 14%, ИИС-3 vs брокер):** `effectRub > 0`, `noTax: true` строго выше
   брокерского.
4. **Перелив в ближайшую открытую ступень (`nearest_rung`):** 2 ступени (2027-06-01 и
   2029-06-01) — купоны сначала докупают Ступень 1, а когда до её погашения < 30 дней,
   автоматически переключаются на Ступень 2.
5. **Сценарий просадки (`nearest_rung`, `yieldShiftPp = +3` vs 0):** при удержании до погашения
   `finalAmount(+3) >= finalAmount(0)` и `totalExtraLots(+3) >= totalExtraLots(0)`.
6. **Точная денежная сверка (`noTax: false`, `commission = 0.3%`):**
   `reinvest.finalAmount === totalInvested + allCoupons + allPriceDiffs + allNkdDiffs
   - allCommissions - totalTax` (допуск `1e-6`).
7. **Регрессия:** без `reinvest` или при `mode: "none"` базовый `LadderResult` не меняется.

---

## ✅ Definition of Done (`AGENTS.md §9`)

- [ ] Выполнен Шаг 0 (`git log -10`, `wc -l`, проверка экспортов Этапа 1 на HEAD).
- [ ] `npm run typecheck` и `npm run typecheck:node` — exit 0.
- [ ] `npm test` — все тесты зелёные, включая новый `bond-ladder-reinvest.test.ts`.
- [ ] `npm run build` — `dist/` и `dist/server/server.js` собраны без ошибок.
- [ ] Все изменённые и новые файлы < 300 строк, функции < 80 строк.
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → 0;
      `grep -rn "TD-20" src/ server/` → 0.
- [ ] В `docs/tech-debt.md` закрыты `TD-16` и `TD-20`, занесены `TD-34` и `TD-35`.
- [ ] Ручная проверка в браузере: подбор лестницы ОФЗ на 3–5 лет → мгновенное переключение
      режимов без лишних запросов к MOEX → кнопка «В портфель» не сломана.
- [ ] Диф минимален (§6.7), финальная реплика кодера содержит список пропущенного и
      оставшихся рисков.
