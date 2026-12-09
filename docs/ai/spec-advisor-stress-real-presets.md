# ТЗ кодеру: Девальвационный стресс, реальная доходность и пресеты советника (§2.1–§2.4)

> **Статус:** утверждено Архитектором по результатам независимой проверки отчёта
> `docs/ai/spec-youtube-derived-app-changes.md` (`2c65c52`).
> **Исполнитель:** Coder (`docs/ai/coder.md`), правила `AGENTS.md` §6–§9.
> **Стек:** Vite 8 + TypeScript 7 (strict) + Vue 3 SFC + Vitest. Сервер и БД не затрагиваются.
> **Структура сдачи:** 2 последовательных коммита в `origin/master`:
> 1. `feat(advisor): девальвационный хедж, реальная нетто-доходность и пресеты без акций`
>    (`src/shared/*` + TDD-тесты).
> 2. `feat(ui): реальная доходность в сводке, скрытие пустого реза акций и отчёт`
>    (`src/app/components/*` + `src/shared/advisor-report.ts`).

---

## Шаг 0 (ОБЯЗАТЕЛЬНО перед правками)

ТЗ составлено с учётом среза `9501120` и отчёта `2c65c52`. Перед началом работы на локальном
`HEAD` выполни:

```bash
git log --oneline -10
wc -l src/shared/portfolio-presets.ts src/shared/portfolio-stress.ts \
      src/shared/advisor-stress.ts src/shared/advisor-portfolio.ts \
      src/shared/advisor-tax.ts src/shared/advisor-types.ts \
      src/shared/advisor-yield.ts src/shared/advisor-report.ts \
      src/app/components/useAdvisor.ts src/app/components/AdvisorSummary.vue \
      src/app/components/AdvisorStopBinding.vue src/app/components/AdvisorGatesPanel.vue
npm test
```

### Сверка на `HEAD = 2c65c52` (выполнена принимающей стороной 09.12.2026)

| Файл | Строк на HEAD | Бюджет | Примечание |
|---|---|---|---|
| `src/shared/portfolio-presets.ts` | 272 | < 300 | запас 28 строк |
| `src/shared/portfolio-stress.ts` | 229 | < 300 | |
| `src/shared/advisor-stress.ts` | 191 | < 300 | 6 сценариев, 7-й добавляется сюда |
| `src/shared/advisor-portfolio.ts` | 261 | < 300 | `optimizeMaxYield` переписывается целиком |
| `src/shared/advisor-tax.ts` | 219 | < 300 | |
| `src/shared/advisor-types.ts` | 168 | < 300 | |
| `src/shared/advisor-yield.ts` | 98 | < 300 | |
| `src/shared/advisor-report.ts` | 112 | < 300 | |
| `src/app/components/useAdvisor.ts` | **279** | < 300 | запас 21 строка, правки точечные |
| `src/app/components/AdvisorSummary.vue` | 46 | < 300 | санитизация `1c63039` на месте |
| `src/app/components/AdvisorStopBinding.vue` | 16 | < 300 | |
| `src/app/components/AdvisorGatesPanel.vue` | 117 | < 300 | |

### Проверенные ссылки на код (не искать заново)

- `src/shared/portfolio-stress.ts:193` — `const total = Math.max(0, fixed + classRateLoss(params[id], rateShock));`
  (per-class кламп, который снимаем).
- `src/shared/portfolio-stress.ts:198` — `worstLoss: Math.max(0, ...result.map((r) => r.loss))` (портфельный
  кламп остаётся).
- `src/shared/portfolio-stress.ts:175–180` — `classRateLoss` уже возвращает `0` при `rateShock <= 0`.
- `src/shared/portfolio-presets.ts:258` — `inflation_devaluation`: `{ money_market: 0.06, bank_deposits: 0.06,
  ofz_pd_ladder: 0.06, corporate_bonds: 0.05, replacement_bonds: 0.03 }`; `gold` отсутствует (= 0).
- `src/shared/advisor-yield.ts:37` — `const ceilingAllocation = optimizeMaxYield(stopPercent);` (mu уже в
  аргументах `analyzeYieldCeiling`).
- `src/shared/advisor-report.ts:83` — жёсткая строка `"НЕ ВЫПОЛНЯЕТСЯ — резать акции"`.
- `src/shared/advisor-report.ts:65` — `- Чистая доходность: ${tax.netYieldPercent}% годовых` (после неё
  добавляется реальная).
- `src/app/components/useAdvisor.ts:185` — `else if (kind === "maxyield") allocation.value = optimizeMaxYield(stopPercent);`
- `src/app/components/useAdvisor.ts:188–197` — `applyCut()` без guard на `canCutEquities`.
- `src/app/components/AdvisorStopBinding.vue` — кнопка под `v-if="!props.binding.passes"`.
- `src/app/components/AdvisorGatesPanel.vue:85` — `<span class="gates-metric">μ_net {{ pct1(option.expectedNetReturn) }}</span>`.
- `src/shared/portfolio-mu.ts:86,101` — `DEFAULT_MU_INPUTS` с `piRub: 0.044`.

### Три расхождения со срезом `9501120` (учесть, не искать)

1. **`CALIBRATED_SCENARIOS` в репозитории НЕТ.** Есть только `SHOCK_SCENARIOS`
   (`portfolio-presets.ts:252`), и именно он подставляется по умолчанию в `runCalibratedStress`
   (`portfolio-stress.ts:186`). Ничего с именем `CALIBRATED_SCENARIOS` создавать не нужно.
2. **Номера строк в `useAdvisor.ts` сместились:** ветка `maxyield` на строке **185** (в ТЗ
   архитектора указана 194), файл — 279 строк. Остальные ссылки (193/198, 37, 83, 65, 85)
   совпали точно.
3. **Импорт `DEFAULT_MU_INPUTS` в `advisor-tax.ts` безопасен:** `advisor-tax.ts` уже берёт
   `ASSET_ORDER` из `advisor-portfolio` и тип `MuByClass` из `portfolio-mu`; `portfolio-mu` из
   `advisor-tax` ничего не импортирует → цикла не возникает (комментарий о циклах —
   `portfolio-mu.ts:11`).

---

## Архитектурные решения и контракты

### Блок A (§2.1) — Девальвационный стресс и корректный знак валютного хеджа

**Единая экономическая база («реальные рубли»):** в `SHOCK_SCENARIOS`
(`src/shared/portfolio-presets.ts`) сценарий `inflation_devaluation` уже задаёт для рублёвого
кэша (`money_market`, `bank_deposits`) и ОФЗ (`ofz_pd_ladder`) потерю `0.06` (−6% покупательной
способности при девальвации USD/RUB ~+20% (83.80 → ~100.5 ₽) и инфляционном всплеске +6 п.п.
с pass-through ~0.30).

Чтобы не смешивать реальные потери рублёвых активов с номинальной переоценкой валютных,
хеджирующие классы задаются в той же реальной базе:

- `replacement_bonds`: `(1.20 / 1.06 − 1) − 0.03` (спред/ликвидность) ≈ **+10%** →
  `fixedLoss: -0.10` (отрицательная потеря = прибыль хеджа +10% в реальном выражении);
- `gold` (GLDRUB_TOM, 9% плана — также привязан к XAU/USD × USD/RUB): `fixedLoss: -0.10`
  (реальная прибыль +10% с учётом ИПЦ и локального базиса);
- `money_market: 0.06`, `bank_deposits: 0.06`, `ofz_pd_ladder: 0.06`, `corporate_bonds: 0.05` —
  без изменений; `index_equities` остаётся `0` (экспортёры компенсируют внутренний сектор).

**Снятие per-class `Math.max(0, ...)` в `src/shared/portfolio-stress.ts`:**
в `runCalibratedStress` убрать `Math.max(0, ...)` из расчёта потерь отдельного класса:

```ts
const total = fixed + classRateLoss(params[id], rateShock);
loss += (weights[id] ?? 0) * total;
```

`classRateLoss` уже возвращает `0` при `rateShock <= 0` (`reinvestment_minus_400` не затрагивается).
На выходе функции **сохраняется** `worstLoss: Math.max(0, ...result.map((r) => r.loss))` — итоговый
`worstLoss` для G5 всегда `>= 0`, а отдельный сценарий в `scenarios[]` может иметь отрицательный
`loss` (чистый выигрыш портфеля при девальвации, напр. `-0.10` для 100% ЗО).

Обновить JSDoc у `ShockScenario.fixedLoss` в `src/shared/portfolio-presets.ts`: явно указать,
что положительное значение = потеря, отрицательное = прибыль хеджа в сценарии.

**Новый 7-й сценарий в витрине советника (`src/shared/advisor-stress.ts`):** добавить
в `STRESS_SCENARIOS` сценарий `id: "rub_devaluation"`:

- `titleRu: "Девальвация рубля + инфляция"`
- `descRu: "USD/RUB +20% и всплеск ИПЦ +6 п.п. (в реальном выражении): рублёвый долг теряет
  покупательную способность, ЗО и золото хеджируют [модель]"`
- `impacts` (знаковые проценты, согласованы с `inflation_devaluation`):
  `money_market: -6.0`, `bank_deposits: -6.0`, `ofz_pd_ladder: -6.0`, `corporate_bonds: -5.0`,
  `replacement_bonds: 10.0`, `gold: 10.0`, `index_equities: 0.0`.

Проверить `AdvisorStressGrid.vue`: положительные значения уже рендерятся с префиксом `+`
(`r.drawdownPercent > 0 ? "+" : ""`) и классом `stress-ok`. Никаких новых пропов не требуется.

### Блок B (§2.2) — Реальная нетто-доходность по формуле Фишера

**Расчёт в `src/shared/advisor-tax.ts` и контракт в `src/shared/advisor-types.ts`:**

Вынести чистую константу/хелпер:

```ts
export function calcRealYieldPercent(nominalPercent: number, inflationFraction: number): number {
  if (!Number.isFinite(nominalPercent) || !Number.isFinite(inflationFraction) || inflationFraction <= -1) return 0;
  const realFraction = (1 + nominalPercent / 100) / (1 + inflationFraction) - 1;
  return Number((realFraction * 100).toFixed(2));
}
```

Расширить `AdvisorTaxResult` в `src/shared/advisor-types.ts`:

- `realNetYieldPercent: number` — реальная постналоговая доходность (учитывает ИИС-3 и прогрессию
  363-ФЗ, т.е. считается от `netYieldPercent`);
- `inflationAssumptionPercent: number` — использованная инфляция в процентах (напр. `4.4`), чтобы
  UI и отчёт не хардкодили число.

Расширить сигнатуру `calcAdvisorTax(..., iisRub = 0, piRub = DEFAULT_MU_INPUTS.piRub): AdvisorTaxResult` —
обратная совместимость со всеми вызовами сохранена (дефолт `DEFAULT_MU_INPUTS.piRub = 0.044`).

**Отображение в UI и отчёте:**

- `src/app/components/AdvisorSummary.vue`: в первой KPI-карточке «Доходность нетто» показать
  реальную доходность рядом с брутто (две компактные подстроки или чёткая строка):
  - значение: `{{ props.tax.netYieldPercent }} %`
  - подстрока 1 (подчёркнуто читаемо): `реальная {{ props.tax.realNetYieldPercent }} % (π = {{ props.tax.inflationAssumptionPercent }} % [модель])`
  - подстрока 2: `брутто {{ pct(props.summary.weightedYieldGross) }} %`
  - (не ломать 4-колоночную сетку `.adv-kpi-grid`).
- `src/app/components/AdvisorGatesPanel.vue`: в заголовке карточки кандидата оптимизатора (строка 85)
  рядом с `μ_net {{ pct1(option.expectedNetReturn) }}` добавить компактную метрику реальной
  доходности `реал. {{ pct1(realNetOf(option.expectedNetReturn)) }}` через
  `calcRealYieldPercent(option.expectedNetReturn * 100, DEFAULT_MU_INPUTS.piRub) / 100`
  (без изменения `OptimizerResult` и worker-контракта).
- `src/shared/advisor-report.ts`: в разделе «4. НАЛОГОВЫЙ СЛОЙ» после строки
  `- Чистая доходность: ...` добавить:
  `- Реальная чистая доходность: ${tax.realNetYieldPercent}% годовых (при ИПЦ ${tax.inflationAssumptionPercent}% [модель]).`
  Также в разделе «5. СТРЕСС-ТЕСТИРОВАНИЕ» (`advisor-report.ts:83`) заменить жёсткую строку
  `"НЕ ВЫПОЛНЯЕТСЯ — резать акции"` на
  `binding.passes ? "стресс-связка ВЫПОЛНЯЕТСЯ" : \`НЕ ВЫПОЛНЯЕТСЯ — ${binding.verdictRu}\``
  (чтобы при 0% акций отчёт тоже не советовал резать акции).

### Блок C (§2.3) — `optimizeMaxYield` без акций по умолчанию и честная стоп-связка

**Переработка `optimizeMaxYield` в `src/shared/advisor-portfolio.ts`.** Новая
обратно-совместимая сигнатура:

```ts
optimizeMaxYield(
  stopPercent: number,
  mu?: MuByClass,
  maxEquityShare = 0,
): Allocation
```

Именованные константы вверху `advisor-portfolio.ts`:

```ts
const MAX_YIELD_MM_MIN = 5;
const MAX_YIELD_REPL_FLOOR = 15;
const MAX_YIELD_GOLD_FLOOR = 7;
const MAX_YIELD_CORP_CAP = 30;
const MAX_YIELD_OFZ_CAP = 60;
const MAX_YIELD_STEP = 5;
```

Псевдокод алгоритма:

```text
maxEq = clamp(roundToStep(maxEquityShare, 5), 0, 30)
budgetTotal = 100 - MAX_YIELD_MM_MIN - MAX_YIELD_REPL_FLOOR - MAX_YIELD_GOLD_FLOOR  // = 73
best = null  // tracking allocation, grossYield, worstDrawdown

for eq from 0 to maxEq step MAX_YIELD_STEP:
  for mmExtra from 0 to (budgetTotal - eq) step MAX_YIELD_STEP:
    bondPool = budgetTotal - eq - mmExtra
    for corp from 0 to min(MAX_YIELD_CORP_CAP, bondPool) step MAX_YIELD_STEP:
      ofz = bondPool - corp
      if ofz > MAX_YIELD_OFZ_CAP: continue
      candidate = {
        money_market: MAX_YIELD_MM_MIN + mmExtra,
        bank_deposits: 0,
        ofz_pd_ladder: ofz,
        corporate_bonds: corp,
        replacement_bonds: MAX_YIELD_REPL_FLOOR,
        gold: MAX_YIELD_GOLD_FLOOR,
        index_equities: eq,
      }
      stress = runStressTests(candidate, 10_000_000, stopPercent)
      binding = evaluateStopBinding(stress, candidate, stopPercent)
      if !binding.passes: continue
      score = mu
        ? weightedGross(candidate, mu)
        : (corp * 1.01 + ofz * 1.0 + eq * 1.02)   // детерминированный fallback без mu
      если best === null ИЛИ score > best.score + 1e-9
           ИЛИ (|score - best.score| <= 1e-9 И binding.worstDrawdownPercent > best.worstDrawdownPercent):
        best = { candidate, score, worstDrawdownPercent: binding.worstDrawdownPercent }

return best ? best.candidate : optimizeMinRisk()
```

**Важное следствие:** при `stopPercent = -15`, `maxEquityShare = 0` и `mu` (КС=14%, H=4, π=4.4%)
возвращается `{ money_market: 5, bank_deposits: 0, ofz_pd_ladder: 43, corporate_bonds: 30,
replacement_bonds: 15, gold: 7, index_equities: 0 }` — 0% акций, брутто **13.71%** (выше старого
13.60% с 30% акций), худший стресс −5.88%.

При жёстком стопе (напр. `stopPercent = -5%`, порог −3%) алгоритм сам перекладывает часть
ОФЗ/корпоратов в ФДМ, пока не пройдёт `evaluateStopBinding`, либо при невозможности (напр. −1%)
откатывается в `optimizeMinRisk()`.

**Проброс `mu`:**

- `src/shared/advisor-yield.ts:37`: `const ceilingAllocation = optimizeMaxYield(stopPercent, mu);`
  (вместо `optimizeMaxYield(stopPercent)` — `mu` уже есть в аргументах `analyzeYieldCeiling`).
- `src/app/components/useAdvisor.ts:185`: `else if (kind === "maxyield") allocation.value = optimizeMaxYield(stopPercent, mu.value);`
  (1 строка, размер файла не растёт).

**Честная стоп-связка и кнопка «Резать акции»** (`advisor-types.ts`, `advisor-stress.ts`,
`AdvisorStopBinding.vue`):

- Добавить поле `canCutEquities: boolean` в `StopBinding` (`src/shared/advisor-types.ts`).
- В `evaluateStopBinding` (`src/shared/advisor-stress.ts`):
  `const canCutEquities = !passes && equityNow > recommendedEquityShare;`
  - Если `!passes && !canCutEquities`: `verdictRu = "Худший стресс (${worst.scenario.titleRu}:
    ${worst.drawdownPercent}%) пробивает порог ${effectiveThreshold}%. Акций уже ${equityNow}% —
    сократите дюрацию ОФЗ/корпоратов или долю ЗО в пользу ФДМ"` (никакого «Резать акции: 0% → 0%»).
  - Если `!passes && canCutEquities`: прежнее сообщение с рекомендацией среза акций.
  - Если `passes`: `canCutEquities = false`, прежнее сообщение.
- В `src/app/components/AdvisorStopBinding.vue`: условие показа кнопки заменить на
  `v-if="props.binding.canCutEquities"` (вместо `v-if="!props.binding.passes"`).
- В `useAdvisor.ts` (`applyCut`): сохранить guard `if (!binding.value?.canCutEquities) return;` —
  защита от пустой мутации даже при программном вызове.
- Проверка правила Vue 3 (`7421b7e`): никаких пропов вида `onXxx` в `AdvisorStopBinding.vue`
  (уже используется `defineEmits<{ cut: [] }>()` — сохраняем).

### Блок D (§2.4) — Монотонный пресет «Осторожный» (`PLAN_CAUTIOUS_SHARES`)

Заменить `PLAN_CAUTIOUS_SHARES` в `src/shared/advisor-portfolio.ts` с текущего
`{ 6/0/45/25/15/9/0 }` (спред от `PLAN_V2_SHARES`: ОФЗ 45 / корп 25) на:

```ts
money_market: 20,
bank_deposits: 0,
ofz_pd_ladder: 35,
corporate_bonds: 20,
replacement_bonds: 15,
gold: 10,
index_equities: 0,
```

Проверенная монотонность относительно `PLAN_V2_SHARES` и `optimizeMinRisk()`:

- Сумма долей = 100%, `index_equities = 0%`, все веса внутри `WEIGHT_BOUNDS`.
- Дюрация: 1.14 (Мин. риск) < 1.99 (Осторожный) < 2.36 (План v2) < 2.45 (Макс. доходность).
- Гос-экспозиция: 74.5% < 74.8% (План v2).
- Кредитный риск (корпораты): 20% < 30% (План v2).
- Девальвационный хедж (ЗО + золото): 25% > 24% (План v2) → реальная просадка при девальвации
  −1.80% лучше −1.86%.
- Худший стресс витрины (`correlation_crisis`): −4.90% лучше −5.82%; калиброванный G5: 9.35%
  лучше 10.60%.
- Доходность брутто / нетто / реальная нетто (КС=14%, БС): 12.70% / 11.05% / 6.37% — строго между
  Мин. риском (11.75 / 10.30 / 5.65) и Планом v2 (13.43 / 11.69 / 6.98).

---

## Граничные случаи и защита архитектуры

- `runCalibratedStress` со 100% валютных активов (`replacement_bonds: 1`):
  `inflation_devaluation.loss === -0.10` (прибыль хеджа +10%); `worstLoss >= 0` (за счёт
  `Math.max(0, ...)` на уровне портфеля, не класса).
- `runCalibratedStress` для `reinvestment_minus_400` (`rateShockBp: -400`): `classRateLoss`
  возвращает `0` при `rateShock <= 0` → поведение сценария не меняется.
- `calcRealYieldPercent` с краевыми значениями:
  - `inflationFraction = 0` → возвращает `nominalPercent` с округлением до 2 знаков;
  - `nominalPercent < inflationFraction * 100` → корректная отрицательная реальная доходность
    (**не клэмпить к 0**);
  - `NaN` / `Infinity` / `inflationFraction <= -1` → безопасный `0` без `NaN`.
- `optimizeMaxYield` с экстремальным стопом:
  - при `-5%` (порог −3%): возвращает портфель с увеличенной долей `money_market`, проходящий
    `evaluateStopBinding` (`passes === true`, `index_equities === 0`, сумма 100%);
  - при `-1%` (недостижимо даже на MIN_RISK): не падает, возвращает `optimizeMinRisk()` с суммой 100%.
- `evaluateStopBinding` при `index_equities === 0` и пробое стопа (напр. `stopPercent = -5%`
  на `PLAN_V2`): `passes === false`, `canCutEquities === false`, `recommendedEquityShare === 0`;
  `verdictRu` **не содержит** «Резать акции: 0% → 0%», а даёт честную рекомендацию сократить
  дюрацию/ЗО в пользу ФДМ; кнопка «Резать акции до нормы» не рендерится.
- Лимиты строк (`AGENTS.md` §6.1): каждый изменённый файл строго < 300 строк (особое внимание
  `portfolio-presets.ts` и `useAdvisor.ts`); каждая функция < 80 строк.
- Никаких `as any` / `@ts-ignore`, никаких `onXxx`-пропов, никаких `alert()`/`v-html`.

---

## Проверочные кейсы (TDD — сначала тесты, затем код)

Все эталонные числа проверены на модели (КС = 14%, H = 4, π = 4.4%, капитал = 10 000 000 ₽,
maxKR = 16%):

| # | Тест-файл | Вход | Ожидаемый результат |
|---|---|---|---|
| 1 | `portfolio-stress.test.ts` | `runCalibratedStress(PLAN_V2)` | `inflation_devaluation.loss ≈ 0.0186` (1.86%, было 4.71%), `worstLoss ≈ 0.1060` (> 0.105 остаётся зелёным) |
| 2 | `portfolio-stress.test.ts` | `runCalibratedStress(ALL_OFZ)` vs `runCalibratedStress(PLAN_V2)` | `inflation_devaluation.loss`: 0.0600 (6.00%) > 0.0186 (1.86%) — валютный + золотой хедж снижает девальвационную потерю на 4.14 п.п. |
| 3 | `portfolio-stress.test.ts` | `runCalibratedStress({ replacement_bonds: 1 })` | `inflation_devaluation.loss === -0.10`, `worstLoss >= 0` |
| 4 | `advisor.test.ts` | `runStressTests(PLAN_V2, 10_000_000, -15)` | содержит `id === "rub_devaluation"`, `drawdownPercent ≈ -1.86` (vs ALL_OFZ: −6.00) |
| 5 | `advisor.test.ts` | `calcRealYieldPercent(11.69, 0.044)` и `calcAdvisorTax(PLAN_V2, 10_000_000, 16, TEST_MU, 0)` | `tax.netYieldPercent === 11.69`, `tax.realNetYieldPercent === 6.98`, `tax.inflationAssumptionPercent === 4.4`; при `iisRub = 3_000_000`: `net = 12.21`, `realNet = 7.48` |
| 6 | `advisor.test.ts` | `calcRealYieldPercent(3.0, 0.044)` | `-1.34` (отрицательная реальная доходность не клэмпится) |
| 7 | `advisor.test.ts` | `optimizeMaxYield(-15, TEST_MU)` | `index_equities === 0`, сумма 100, `corporate_bonds === 30`, `ofz_pd_ladder === 43`, `money_market === 5`, `replacement_bonds === 15`, `gold === 7`; `evaluateStopBinding(...).passes === true` |
| 8 | `advisor.test.ts` | `optimizeMaxYield(-5, TEST_MU)` | `index_equities === 0`, сумма 100, `money_market > 5`, `evaluateStopBinding(...).passes === true` |
| 9 | `advisor.test.ts` | `analyzeYieldCeiling(-15, 20, -14, TEST_MU)` | `honestCeilingGrossPercent ≈ 13.71` (обновление старого 13.60), `isContradictingStop === true`, `leverageWorstStressPercent ≈ -19.6` |
| 10 | `advisor.test.ts` | `evaluateStopBinding(runStressTests(PLAN_V2, 10M, -5), PLAN_V2, -5)` | `passes === false`, `canCutEquities === false`, `verdictRu` не содержит «0% → 0%» |
| 11 | `advisor.test.ts` | `evaluateStopBinding(stress, { ...PLAN_V2, index_equities: 30, ofz_pd_ladder: 10 }, -10)` | `passes === false`, `canCutEquities === true`, `recommendedEquityShare < 30` |
| 12 | `advisor.test.ts` | `PLAN_CAUTIOUS_SHARES` vs `PLAN_V2_SHARES` и `optimizeMinRisk()` | сумма 100, `index_equities === 0`; дюрация, `rate_plus_200`, `correlation_crisis`, `rub_devaluation` и калиброванный `worstLoss` строго лучше (меньше по риску), чем у `PLAN_V2_SHARES`, и доходность строго между MIN_RISK и PLAN_V2 |
| 13 | `advisor.test.ts` | `buildAdvisorReport(...)` | содержит строку «Реальная чистая доходность:» с `tax.realNetYieldPercent` и не содержит «резать акции» при `passes === false && !canCutEquities` |

---

## Definition of Done (из `AGENTS.md` §9 — выполнить целиком)

- [ ] `npm run typecheck` и `npm run typecheck:node` — exit 0.
- [ ] `npm test` — все тесты зелёные (baseline 422, добавлены все 13 проверочных кейсов).
- [ ] `npm run build` succeeds → `dist/` (фронт) + `dist/server/server.js` созданы.
- [ ] dev-smoke: `pnpm dev` поднимает `:5173` и `:7777`; `GET /` = 200, `/api/*` отвечают.
- [ ] `docker build .` — не требуется (dev-only).
- [ ] все 4 калькулятора и Советник пересчитывают; модалки открываются; в Советнике проверены
      4 пресета («План v2», «Осторожный», «Макс. доходность», «Мин. риск»), карточка реальной
      доходности, 7-я карточка «Девальвация рубля + инфляция», исчезновение кнопки «Резать акции»
      при стоп = −5% и 0% акций.
- [ ] в `index.html` нет новых id, кроме корней монтирования; нет `onXxx`-пропов в Vue SFC.
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → 0.
- [ ] `wc -l` всех изменённых файлов < 300, все функции < 80.
- [ ] секреты и личные суммы профиля владельца не попали в код, `public/` и git (`1c63039` не сломан).
- [ ] диф минимален: переиспользованы существующие хелперы/типы/константы (§6.7).
- [ ] все `shortcut:`-маркеры (если появятся) занесены в `docs/tech-debt.md` (§6.8).
- [ ] реплика исполнителя заканчивается явным списком пропущенного и оставшихся рисков.
