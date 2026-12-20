# ТЗ: Адаптивный алгоритм поэтапного входа по произвольной кривой КС (`auto_adaptive`)

> **Статус:** утверждено владельцем (3 вопроса решены, 4 уточнения внесены) — готово к запуску реализации
> **Роль:** `invest-architect` (продакшен-код не изменён)
> **База анализа:** текущее рабочее дерево (`src/shared/sandbox-entry-plan.ts`, `sandbox-staged-flows.ts`, `sandbox-bond-exit.ts`, `sandbox-sim.ts`, `sandbox-types.ts`, `key-rate-curve.ts`, `sandbox-draft-sanitize.ts`, `SandboxMacroBar.vue`, `SandboxEntrySchedulePanel.vue`).

---

## 🏗 1. Архитектурный разбор & Blast Radius

### 1.1. Почему текущий алгоритм ошибается на произвольных кастомных кривых

Текущая реализация в `src/shared/sandbox-entry-plan.ts` (151 строка):
- `findKeyRatePeak(curve, horizonYears)` ищет **один** глобальный максимум `r(t) > r(0) + 0.5 п.п.` на отрезке `[0, min(36, floor(H*12) - 3)]`.
- `resolveEntryTranches` возвращает жёсткие эвристические доли:
  - `auto_balanced`: `[0, peak/2, peak]` по `1/3`;
  - `auto_peak`: `[0, peak/2, peak]` с весами `25% / 35% / 40%`.
- При этом **полная экономика бумаги не оценивается вообще**:
  - не учитываются **купонный кэрри** и реинвест купонов;
  - не учитывается **дюрация/модифицированная чувствительность цены** к сдвигу YTM (`priceFixedRubBondAtDate`);
  - не учитывается **доходность буфера ФДМ** `rBuf = max(0, avgKeyRate(0..t) - 0.0029)`;
  - не учитывается **срок до погашения** `matDate` (ближе к погашению выигрыш от падения цены схлопывается);
  - не учитывается **налоговый режим** `iis3` vs `bs` (на `bs` прибыль буфера облагается НДФЛ каждый год/на выходе).

**Как это ломается на разных формах кривых КС:**

| Форма кривой КС | Поведение старого `auto_balanced` / `auto_peak` | Почему возможен убыток vs `lump_sum` |
|---|---|---|
| Падающая (`r(t) <= r(0)`) | Возвращает `lump_sum` | Ок, но если `YTM < avgKeyRate - TER`, буфер мог бы быть выгоднее |
| Медленный рост (`+1 п.п.` за 30 мес.) | Держит 67–75% в буфере 15–30 мес. | Потерянный высокий купон + налоговый драг на `bs` > слабый прирост цены от `+1 п.п.` |
| Плато + снижение (`r: 14→18 за 6 мес., 18 до 24 мес., 12 к 36 мес.`) | `findKeyRatePeak` может выбрать позднюю точку плато (`24 мес.`) | Ждёт 24 мес. вместо 6 мес., теряя купон и налог |
| Двугорбая (два пика, например 12 и 30 мес.) | Берёт только один `peak` без сравнения полной доходности | Второй пик может быть короче/выгоднее по дюрации или проигрывать первому из-за приближения `matDate` |
| V-образная (сначала падение, затем резкий рост) | Видит только пик в конце | Не сравнивает мгновенный вход на `t = 0` с ожиданием через «яму» низкой ставки буфера |
| Плоская (`r(t) = const`) | Всегда `lump_sum` | Корректно, если `YTM >= rBuf`, но при дорогой бумаге не видит перекос |

### 1.2. Фактические размеры файлов (watch-list)

| Файл | Строк | Статус |
|---|---|---|
| `src/shared/sandbox-entry-plan.ts` | 151 | ок |
| `src/shared/sandbox-staged-flows.ts` | 251 | ок |
| `src/shared/sandbox-bond-exit.ts` | 70 | ок |
| `src/shared/sandbox-sim.ts` | 179 | ок |
| `src/shared/sandbox-types.ts` | 246 | ок |
| `src/shared/key-rate-curve.ts` | 199 | ок |
| `src/shared/sandbox-draft-sanitize.ts` | 164 | ок |
| `src/shared/sandbox-instrument-flows.ts` | **295 / 300** | ⚠️ не раздувать — правка минимальна |
| `src/shared/sandbox-report-ops.ts` | **288 / 300** | ⚠️ не трогать |
| `src/shared/__tests__/sandbox-entry-plan.test.ts` | **299 / 300** | ⚠️ новые тесты — в отдельный `sandbox-adaptive-entry.test.ts` |
| `src/app/components/SandboxMacroBar.vue` | 187 | ок |
| `src/app/components/SandboxEntrySchedulePanel.vue` | 107 | ок |

### 1.3. Потребители `SandboxEntryMode` / `resolveEntryTranches` (по `grep`)

- `src/shared/sandbox-types.ts` — тип `SandboxEntryMode`, `SandboxEntryPlanSummary`
- `src/shared/sandbox-draft-sanitize.ts` — `ENTRY_MODE_IDS`
- `src/shared/sandbox-entry-plan.ts` — `resolveEntryTranches`
- `src/shared/sandbox-instrument-flows.ts` — вызов `resolveEntryTranches` (строка 269–270)
- `src/shared/sandbox-sim.ts` — сборка `entryPlan: SandboxEntryPlanSummary` (строки 105–116)
- `src/app/components/SandboxMacroBar.vue` — `ENTRY_MODE_OPTIONS`
- `src/app/components/SandboxEntrySchedulePanel.vue` — `UI_TEXT.modeLabels`
- `src/app/components/useSandboxPortfolio.ts` — сравнение с `entryMode: "lump_sum"`
- `src/shared/sandbox-report-export.ts`, `src/shared/sandbox-report.ts` — сериализация `entryMode` (работают с любым значением `SandboxEntryMode` автоматически)
- Тесты: `sandbox-entry-plan.test.ts`, `sandbox-presets.test.ts`, `sandbox-report.test.ts`, `sandbox-report-export.test.ts`

### 1.4. Свободный ID техдолга

Максимальный ID в `docs/tech-debt.md` на момент анализа: **`TD-70`**. Новый свободный ID — **`TD-71`**.

---

## 📋 2. Детальное ТЗ

### 2.1. Математическая модель адаптивного входа

Создаётся **новый чистый модуль** `src/shared/sandbox-adaptive-entry.ts` (< 250 строк, каждая функция < 80 строк). Без DOM, Vue и `Date.now()`.

#### Постановка задачи (для одной фиксированной рублёвой облигации `spec`)

Дано:
- `spec: SandboxSecuritySpec` (кандидат по `isStagedEntryCandidate(spec, asOfDate)`),
- `account: SandboxAccount` (`"iis3" | "bs"`),
- `asOfDate: string`, `horizonYears: number` (`endDate = addDaysIso(asOfDate, horizonYears * 365)`),
- `macro: SandboxMacroConfig`, `curve = resolveSandboxKeyRateCurve(macro)`,
- `reinvestMode: SandboxReinvestMode` (`"fdm_curve" | "target_roll" | "none"`).

Для каждого месяца входа `m` из кандидатной сетки `M`:
- `m = 0` обязательно входит в `M` (база `lump_sum`).
- Верхняя граница: `mMax = min(MAX_ENTRY_MONTHS, max(0, floor(horizonYears * 12) - MIN_TRANCHE_HOLD_MONTHS))`.
- Сетка `M`:
  - `0..min(12, mMax)` с шагом `1` мес.;
  - `14..mMax` с шагом `2` мес.;
  - все уникальные узлы `curve.points[i].months`, лежащие в `(0, mMax]` (если `curve.kind === "points"`);
  - при `account === "bs" && spec.ldvEligible && horizonYears >= 3` добавлять граничный месяц ЛДВ `mLdv = Math.floor((horizonYears - 3) * 12)`, если `0 < mLdv <= mMax`;
  - сам `mMax`, если `mMax >= MIN_TRANCHE_HOLD_MONTHS`.
- Любой `m > 0`, для которого `entryDate(m) >= spec.matDate` или `entryDate(m) >= endDate`, исключается.

#### Целевая функция `V(m)` — терминальная стоимость 1 ₽ стартового бюджета

Вычисляется в **непрерывной нормировке** (без округления до целых лотов, чтобы шум лотности не сбивал оптимум; реальные лоты считает затем `computeStagedBondFlow`):

```text
function evaluateEntryMonthValue(m, ctx):
  tEntry = m / 12
  entryDate = addDaysIso(asOfDate, round(tEntry * 365))

  // 1. Рост парковочного буфера ФДМ на [0, tEntry]
  // Паритет цены m = 0 vs m > 0: при оценке V(0) использовать ту же базу
  // priceFixedRubBondAtDate (при t = 0), чтобы на абсолютно плоской кривой
  // расхождение между живой dirtyLotCostRub и MOEX YTM (0.2–0.4%) не давало ложный m* > 0.
  if m == 0:
    bufGross = 1.0
    bufProfit = 0.0
    entryRemainingFace = max(0, spec.faceValueNative)
    dirtyPrice = priceStagedEntryBond(spec, entryRemainingFace, asOfDate, 0, macro).dirtyPriceNative
  else:
    rBuf = max(0, keyRateAverageFraction(curve, 0, tEntry) - DEFAULT_BUFFER_TER)
    bufGross = pow(1 + rBuf, tEntry)
    bufProfit = bufGross - 1.0
    entryRemainingFace = max(0, spec.faceValueNative - sum(amort in (asOfDate, entryDate]))
    dirtyPrice = priceStagedEntryBond(spec, entryRemainingFace, entryDate, tEntry, macro).dirtyPriceNative

  if dirtyPrice <= 0 or !isFinite(dirtyPrice): return 0
  qtyPerRub = bufGross / dirtyPrice

  // 2. Купоны и амортизации после входа, с реинвестом до H
  couponsEnd = 0
  amortEnd = 0
  amortizedDuring = 0
  for coupon in spec.couponsNative where coupon.date > entryDate and coupon.date <= endDate and coupon.value > 0:
    tC = daysBetweenIso(asOfDate, coupon.date) / 365
    couponsEnd += qtyPerRub * coupon.value * reinvestFactor(tC, horizonYears, curve, reinvestMode)

  for amort in spec.amortizationsNative where amort.date > entryDate and amort.date <= endDate and amort.value > 0:
    tA = daysBetweenIso(asOfDate, amort.date) / 365
    amortizedDuring += amort.value
    amortEnd += qtyPerRub * amort.value * reinvestFactor(tA, horizonYears, curve, reinvestMode)

  // 3. Погашение или продажа на горизонте H
  remainingFaceEnd = max(0, entryRemainingFace - amortizedDuring)
  if spec.matDate != null and spec.matDate <= endDate:
    hasFinalAmort = any(amort.date == spec.matDate)
    if remainingFaceEnd > 0 and !hasFinalAmort:
      tM = daysBetweenIso(asOfDate, spec.matDate) / 365
      amortEnd += qtyPerRub * remainingFaceEnd * reinvestFactor(tM, horizonYears, curve, reinvestMode)
    exitValue = 0
  else:
    exitValue = qtyPerRub * priceLongBondAtEnd(spec, remainingFaceEnd, endDate, horizonYears, macro)

  grossEnd = couponsEnd + amortEnd + exitValue

  // 4. Упрощённый налоговый драг для БС (ИИС-3 → 0) с учётом обрыва ЛДВ (3 года)
  // shortcut: TD-71 — фиксированная базовая ставка НДФЛ 13% в эвристике оптимизатора
  //   без прогрессии 15–22%; точный налог считает runTaxLedger → docs/tech-debt.md
  taxDrag = 0
  if account == "bs":
    taxRate = 0.13
    heldYears = (spec.matDate != null and spec.matDate <= endDate)
      ? daysBetweenIso(entryDate, spec.matDate) / 365
      : max(0, horizonYears - tEntry)
    reinvestProfit = (couponsEnd + amortEnd) - rawCashflowsAtPar
    // буфер + купоны + реинвест + положительная переоценка тела (с учётом ЛДВ >= 3 лет)
    capitalGain = (exitValue + rawAmortAtPar - bufGross)
    ldvExempt = spec.ldvEligible and heldYears >= 3 and capitalGain > 0
    taxableCapGain = ldvExempt ? 0 : max(0, capitalGain)
    taxDrag = taxRate * (max(0, bufProfit) + max(0, rawCoupons) + max(0, reinvestProfit) + taxableCapGain)

  return grossEnd - taxDrag
```

Где `reinvestFactor(tEvent, H, curve, reinvestMode)`:
- `none`: `1.0`
- `fdm_curve`: `pow(1 + max(0, keyRateAverageFraction(curve, tEvent, H) - DEFAULT_BUFFER_TER), max(0, H - tEvent))`
- `target_roll`: `pow(1 + max(0, keyRateAverageFraction(curve, tEvent, H) + 0.01), max(0, H - tEvent))` (константа `TARGET_ROLL_SPREAD = 0.01`, согласовать с `sandbox-tax-ledger.ts`).

#### Выбор оптимального расписания и гарантия неубыточности vs `lump_sum`

```text
function resolveAdaptiveEntryPlan(params):
  // 1. Оценить V(m) для всех m in M
  baseValue = evaluateEntryMonthValue(0, params)   // V(0) = lump_sum
  bestMonth = 0
  bestValue = baseValue
  for m in M where m > 0:
    v = evaluateEntryMonthValue(m, params)
    if v > bestValue:
      bestValue = v
      bestMonth = m

  // 2. Порог значимости: не парковать деньги ради шума < 0.25% (~0.05 п.п. CAGR / 5 лет)
  ADAPTIVE_MIN_ADVANTAGE_RATIO = 0.0025
  advantageRatio = baseValue > 0 ? (bestValue - baseValue) / baseValue : 0

  if bestMonth == 0 or advantageRatio < ADAPTIVE_MIN_ADVANTAGE_RATIO:
    return {
      tranches: [{ offsetMonths: 0, share: 1 }],
      reasonCode: "lump_sum_optimal",
      advantagePercent: 0,
      chosenMonths: [0],
    }

  // 3. Оптимальный вход (чистый argmax)
  return {
    tranches: [{ offsetMonths: bestMonth, share: 1 }],
    reasonCode: "wait_for_optimal_entry",
    advantagePercent: advantageRatio * 100,
    chosenMonths: [bestMonth],
  }
```

**Математическая гарантия:**
Поскольку `0 ∈ M`, всегда выполнено `V(bestMonth) >= V(0)`. Кроме того, для **любой** выпуклой комбинации траншей `Σ w_i = 1, w_i >= 0`:
`Σ w_i · V(m_i) <= max_{m ∈ M} V(m) = V(bestMonth)`.
Следовательно, в модели без лотности никакой план по заданной кривой КС не может быть лучше `bestMonth`, а `bestMonth` **никогда не проигрывает `lump_sum`**.

---

### 2.2. Контракты и обратная совместимость

1. **`src/shared/sandbox-types.ts`**:
   - Расширить `SandboxEntryMode` новым значением `"auto_adaptive"`.
   - Существующие значения `"lump_sum" | "auto_balanced" | "auto_peak" | "split_50_50" | "dca_4q"` **сохраняются** для полной обратной совместимости черновиков, эталонов и тестов.
   - Добавить опциональное поле `reasonRu?: string` и `adaptiveAdvantagePercent?: number` в `SandboxEntryPlanSummary` (опциональные — старые потребители не ломаются).
2. **`src/shared/sandbox-draft-sanitize.ts`**:
   - Добавить `"auto_adaptive"` в `ENTRY_MODE_IDS`.
3. **`src/shared/sandbox-instrument-flows.ts`** (`296/300` на `4684838` — не раздувать!):
   - Вынести единый диспетчер `resolveRowEntryTranches(...)` в `sandbox-adaptive-entry.ts` (вне `sandbox-instrument-flows.ts`).
   - В `sandbox-instrument-flows.ts:271` заменить `if (tranches.length > 1)` на `if (tranches.some((t) => t.offsetMonths > 0))` — иначе один оптимальный транш `[{ offsetMonths: m*, share: 1 }]` (`length === 1`) молча сбросится в `lump_sum`!
   - Итоговый прирост `sandbox-instrument-flows.ts`: 0–1 строка (`<= 297/300`).
4. **`src/shared/sandbox-sim.ts`**:
   - В `entryPlan` для `entryMode === "auto_adaptive"` прокидывать `reasonRu` (человекочитаемое объяснение: почему выбран `lump_sum` или ожидание до месяца `m*` с оценкой выигрыша `+X,XX%`).
5. **`src/app/components/SandboxMacroBar.vue`**:
   - Добавить опцию `{ id: "auto_adaptive", label: "Авто (адаптивный): оптимум по кривой КС" }` первой после `lump_sum`.
6. **`src/app/components/SandboxEntrySchedulePanel.vue`** (`108/300`):
   - Добавить `auto_adaptive` в `UI_TEXT.modeLabels`.
   - Поправить подзаголовок (`peakText`) и текст пустого состояния (`:69`), чтобы при `m* = 0` для всех бумаг не писать «Нет длинных фиксированных облигаций...» там, где они есть и оптимум равен `t = 0`.
   - Если `props.plan.reasonRu` задан — показать короткую строку объяснения под заголовком.

---

### 2.3. Производительность

- Размер сетки `M`: не более `~28` точек на облигацию (`0..12` + `14..36` + до 3 узлов кривой).
- Число купонов на одну ОФЗ/корп-бонд: обычно `<= 30`.
- Итого на одну бумагу: `< 1 000` элементарных операций (`< 0.2 мс`).
- На портфель из 5 длинных облигаций: **`< 1 мс`**, существенно ниже лимита `5 мс` для живого ползунка.

---

## 🛡 3. Граничные случаи & Защита архитектуры

- **Пустой/невалидный `matDate` или `couponsNative`**: бумага не проходит `isStagedEntryCandidate` → `lump_sum`.
- **`horizonYears <= 0.25`** или `mMax < MIN_TRANCHE_HOLD_MONTHS`: `M = [0]` → `lump_sum`.
- **`dirtyPriceNative <= 0` / `NaN`**: кандидатный месяц пропускается, fallback `m = 0`.
- **Амортизация до `entryDate`**: учитывается через `entryRemainingFace` точно так же, как в `sandbox-staged-flows.ts`.
- **Округление лотов**: из-за дискретности `lotSize` реальный `netFinalRub` в `sandbox-sim.ts` может отличаться от непрерывного `V(m)` на 0–1 лот. В `entryPlan` показывать фактическую дельту `vs «всё сразу»` из `useSandboxPortfolio.ts` (она уже считается полным прогоном симулятора!).
- **`.vue` не проверяется `typecheck` (TS 7)**: вся логика — только в `src/shared/sandbox-adaptive-entry.ts`; после правки `.vue` обязателен ручной смок.
- **Нет новых зависимостей, таблиц SQLite и серверных маршрутов.**

---

## 🧪 4. Проверочные кейсы (`src/shared/__tests__/sandbox-adaptive-entry.test.ts`)

1. **Падающая кривая (`16 → 12 → 9 → 8%`)**: `auto_adaptive` выбирает `lump_sum` (`offsetMonths: 0, share: 1`).
2. **Медленный рост (`14 → 14.8 → 15.2 → 14%`) на длинной ОФЗ**: старый `auto_balanced`/`auto_peak` проигрывает `lump_sum` на горизонте 5 лет (регрессия!); новый `auto_adaptive` либо выбирает `lump_sum`, либо точку с `netFinalRub >= lump_sum`.
3. **Резкий горб (`14 → 22% за 6 мес. → 10% к 24 мес.`)**: `auto_adaptive` выбирает вход около пика (`~6 мес.`) и выигрывает у `lump_sum`.
4. **Плато + снижение (`14 → 20% за 6 мес. → 20% до 24 мес. → 12% к 36 мес.`)**: `auto_adaptive` не ждёт до конца плато, если купон/буфер уже оптимальны раньше; `netFinalRub(auto_adaptive) >= netFinalRub(lump_sum)`.
5. **Двугорбая кривая (`14 → 20% к 6 мес. → 16% к 15 мес. → 22% к 27 мес. → 12% к 36 мес.`)**: `auto_adaptive` сравнивает оба пика и выбирает глобальный оптимум `>= lump_sum`.
6. **V-образная кривая (`16 → 10% к 9 мес. → 22% к 24 мес. → 14% к 36 мес.`)**: корректно выбирает лучший из `{0, провал, пик}`, не хуже `lump_sum`.
7. **Плоская кривая (`16%` везде)**: для бумаги с `YTM > 16%` → `lump_sum`.
8. **Короткая бумага (погашение < 2 лет)**: не кандидат → `lump_sum`.
9. **БС vs ИИС-3**: на `bs` налоговый драг буфера уменьшает выгоду ожидания по сравнению с `iis3`.
10. **Инвариант неубыточности (property-style loop)**: на наборе из 20+ произвольных кривых и `H ∈ {2, 3, 5, 7}` всегда `evaluateEntryMonthValue(chosen) >= evaluateEntryMonthValue(0)`.
11. **Паритет на плоской кривой с расхождением цены:** при небольшой разнице между живой `dirtyLotCostRub` и `priceBondByYield` на абсолютно плоской кривой `auto_adaptive` возвращает `m* === 0`.
12. **Интеграция с `buildSandboxOperationsReport`:** для `auto_adaptive` с `m* > 0` (`initialLots === 0`) проверить `isExactMatch === true`, наличие цепочки `buffer_park → buffer_release → buy` в журнале.

---

## 📦 5. Этапы реализации (раздельно коммитимые)

1. **Этап 1 (ядро + тесты):** добавить `src/shared/sandbox-adaptive-entry.ts` + `src/shared/__tests__/sandbox-adaptive-entry.test.ts` + запись `TD-71` в `docs/tech-debt.md`.
2. **Этап 2 (интеграция в симулятор):** обновить `sandbox-types.ts`, `sandbox-draft-sanitize.ts`, `sandbox-instrument-flows.ts` (минимальный диф ≤ 5 строк), `sandbox-sim.ts`, обновить `sandbox-presets.test.ts`.
3. **Этап 3 (UI):** добавить опцию `auto_adaptive` и вывод `reasonRu` в `SandboxMacroBar.vue` и `SandboxEntrySchedulePanel.vue` + ручной смок.

---

## ✅ 6. Решения владельца (утверждено)

1. **В v1 — только чистый `argmax` (`auto_adaptive`), без робастного бленда** (выпуклая комбинация всегда `≤ V(m*)`, а для дробления уже есть `auto_balanced` / `auto_peak` / `split_50_50` / `dca_4q`).
2. **Старые `auto_balanced` / `auto_peak` оставить** для обратной совместимости; `auto_adaptive` поставить первым (или сразу после `lump_sum`), дефолт в `sandbox-draft-sanitize.ts` оставить `"lump_sum"`.
3. **Порог незначимости `ADAPTIVE_MIN_ADVANTAGE_RATIO = 0.0025` (`0.25%`)** — отсекает шум округления/спреда/упрощённого налога.

---

## ✅ 7. Definition of Done (`AGENTS.md` §9)

- [ ] `pnpm typecheck` **и** `pnpm typecheck:node` — exit 0
- [ ] `pnpm test` — все зелёные; добавлен `sandbox-adaptive-entry.test.ts`
- [ ] `pnpm build` succeeds → `dist/` + `dist/server/server.js`
- [ ] dev-smoke: `pnpm dev` поднимает `:5173` и `:7777`; `GET /` = 200
- [ ] изменённые экраны пересчитывают; `SandboxEntrySchedulePanel.vue` открывается и корректно отображает `auto_adaptive` и `reasonRu`
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → 0
- [ ] диф минимален; все `shortcut:`-маркеры (`TD-71`) имеют записи в `docs/tech-debt.md`
- [ ] `pnpm docs:check` зелёный (после добавления нового модуля/теста — `pnpm docs:sync`)
- [ ] отчёт исполнителя заканчивается списком пропущенного и оставшихся рисков
