# ТЗ: TD-28 — витрина «Советника» на едином μ(H) + P2 (spotKeyRate из keyRatePercent)

> Статус: черновик на ревью архитектора. Дата: 2026-12-04.
> Основание: TD-28 (`docs/tech-debt.md`), REVIEW 0d12d59 P2, §6.1 методики.
> Приоритет: #1 после закрытого WP «μ(H) по §6.1».

## Проблема (факт, не гипотеза)

После 0d12d59 движок гейтов считает μ по §6.1, а витрина — по споту:

| Что | ФДМ | Акции | Источник |
|---|---|---|---|
| Витрина `ASSET_CLASSES.yieldGrossPercent` | 14,0 % | 11,0 % | `advisor-portfolio.ts:47-115` |
| Движок `buildExpectedReturns` (H=4, π=6 %) | 11,25 % брутто / 9,78 % нетто | 15,25 / 13,26 % | `portfolio-mu.ts` |

Одна и та же строка «ФДМ» показывает 14 %, а G2/CVaR/налог живут на 9,78 %. Владелец видит
два разных портфеля в одном экране.

Второй дефект (P2 из ревью): `muNetForProfile(profile)` берёт `spotKeyRate` из
`DEFAULT_MU_INPUTS` (0,14), хотя в `runGates` рядом уже есть `request.keyRatePercent`.
При смене КС ЦБ ФДМ/акции/вклады не двигаются.

## Цель

Один вектор μ на весь «Советник»: витрина, G2, CVaR, налоговый блок и потолок доходности
читают `buildExpectedReturns` с одинаковым контекстом (горизонт, π, спот КС).

## Часть 1. Адаптер контекста + P2 (`src/shared/portfolio-mu.ts`)

```ts
export interface MuContext {
  horizonYears: number;
  piRub: number;
  /** Спотовая ключевая ставка, % годовых (из request.keyRatePercent / профиля). */
  keyRatePercent: number;
}
export function muInputsFor(ctx: MuContext): MuModelInputs;              // spotKeyRate = keyRatePercent / 100
export function muNetVector(mu: MuByClass): number[];                    // ASSET_ORDER-порядок, без повторного build
```

- `muInputsFor` подменяет только `horizonYears`, `piRub`, `spotKeyRate`; остальные входы —
  `DEFAULT_MU_INPUTS` (срез 2026-11-27).
- `piRub` берётся из `DEFAULT_MU_INPUTS.piRub` в `useAdvisor.ts` **и** `useAdvisorGates.ts`
  (приватная `ADVISOR_INFLATION` удаляется), чтобы инфляция не разъехалась между файлами.
- `depositApr1Y` **не** выводим из КС: это отдельный рыночный вход (топ-APR banki.ru),
  связка «КС → вклады» — предмет отдельной сверки, не этого ТЗ.
- `portfolio-gates-run.ts`: `muNetForProfile(profile)` заменяется на
  `muNetVector(buildExpectedReturns(muInputsFor({ horizonYears, piRub, keyRatePercent })))`.
  Сигнатура `runGates` не меняется — `keyRatePercent` уже в `GatesRunRequest`.

## Часть 2. Справочник классов без доходности (`advisor-types.ts`, `advisor-portfolio.ts`)

- Из `AssetClassDef` **удалить** `yieldGrossPercent`. Доходность больше не хранится в
  справочнике ролей/инструментов — иначе она снова «застынет» и разойдётся с движком.
- `sourceTag` в `AssetClassDef` **оставить**: он про происхождение списка инструментов
  («провайдер»), а не про доходность. Метка доходности берётся из
  `ClassMuBreakdown.provenance` (`fact` → «факт», `model` → «модель»).
- `CALC`-функции получают breakdown явным аргументом (обязательным, без дефолта —
  дефолт маскирует расхождение, это и был TD-28):

```ts
calcPortfolioSummary(allocation, capitalRub, mu: MuByClass): PortfolioSummary
calcAdvisorTax(allocation, capitalRub, maxKeyRateOfYearPercent, mu): AdvisorTaxResult
compareDepositsVsBonds(allocation, capitalRub, maxKeyRateOfYearPercent, mu): DepositComparison
analyzeYieldCeiling(stopPercent, requestedYieldPercent, unleveredWorstStressPercent, mu): YieldCeilingResult
```

- `compareDepositsVsBonds` в `advisor-tax.ts` держит два устаревших хардкода —
  `DEPOSIT_TOP_APR_PERCENT = 14.1` и `OFZ_YTM_PERCENT = 15.2`. Передать `mu` и туда
  (`mu.bank_deposits.muGross * 100`, `mu.ofz_pd_ladder.muGross * 100`), константы удалить:
  иначе карточка «Вклады vs ОФЗ» показывает октябрьские цифры рядом с новой таблицей.
- `PortfolioSummary`: добавить `weightedYieldNet: number` (средневзвешенный `muNet`).
  `futureCapital3y/5y` считать по `weightedYieldNet`. Сейчас `netRate = yieldSum / 100 * 0.87` —
  это **не** двойной налог (`yieldSum` уже брутто в %, множитель применяется один раз), но
  зашитая ставка 0,87 дублирует `taxRate`; заменяем на явный `muNet`.
- Оба взвешенных поля хранить **без** `toFixed(2)` (форматирование — в UI): аудит и
  инвариант «витрина = движок» сравнивают точные значения.
- `auditAllocation(summary, capitalRub)` — контракт не меняется. Коридор `YIELD_MIN = 8`,
  `YIELD_MAX = 17,5` **брутто**: план v2 даёт 13,76 % и проходит, 100 % золота — 5,53 % и нет.

## Часть 3. UI (`useAdvisor.ts`, `AdvisorAllocationTable.vue`)

- В `useAdvisor` один `computed` — `mu = buildExpectedReturns(muInputsFor({ horizonYears,
  piRub: ADVISOR_INFLATION, keyRatePercent }))`; он же уходит в summary/tax/ceiling.
- `AdvisorAllocationTable` получает `mu` пропом; ячейка доходности показывает
  `[{{ provenance }}] {{ muGross }}% ({{ muNet }}% нетто)`; `formulaRu` — в `title` ячейки
  (кнопки «Показать вычисление» у «Советника» нет, отдельного окна не делаем).

## Критерии приёмки

1. **Инвариант «витрина = движок»** (главный): для профиля по умолчанию
   `Math.abs(calcPortfolioSummary(PLAN_V2_SHARES, 25e6, mu).weightedYieldNet / 100 - G2.expectedNetReturn) < 1e-9`.
   Сравнение числовое и без предварительного `toFixed(2)`; дополнительно — строковое
   совпадение `G2.actualRu` с `μ_net = ${weightedYieldNet.toFixed(2)} %`.
2. `muInputsFor({keyRatePercent: 21})` vs `{keyRatePercent: 14}` → ФДМ и акции различаются,
   направление: ниже КС → ниже ФДМ (проверить конкретные числа в тесте).
3. `calcPortfolioSummary` на 100 % золота: `weightedYieldGross ≈ 5,53`, `auditAllocation`
   возвращает `isYieldWithinBounds === false`; на плане v2 (13,76 % брутто) — `true`.
4. `calcAdvisorTax`: `grossIncomeRub` считается по `muGross` (кейс с явным числом, не
   «примерно»); вкладовый блок — по `bank_deposits.muGross`.
5. `analyzeYieldCeiling`: потолок считается на новом μ; фиксируется конкретное число.
6. `grep -rn "yieldGrossPercent" src/` → 0 совпадений.
7. Ячейка витрины и G2 при смене КС в UI двигаются вместе (ручной кейс: КС 21 % → 14 %).

## DoD

- `npm run typecheck`, `npm run typecheck:node`, `npm test`, `npm run build` — зелёные;
  тесты: обновить `advisor.test.ts` (числа считаются заново, не подгоняются под старое
  поведение) + добавить кейсы 1–2.
- `as any`/`@ts-ignore` = 0; файлы < 300 строк; маркер `shortcut: TD-28` в
  `portfolio-presets.ts` удалить вместе с записью TD-28 (перевести в «Закрыто»).
- **Ручной смоук вкладки «Советник» в браузере** (архитектор отметил: визуально
  после 0d12d59 не проверено): таблица классов, карточки кандидатов, «Показать вычисление».
- Профиль по умолчанию в смоуке: нейтральные фолбэки приложения (реальный профиль владельца — GET /api/profile, env `PROFILE_*`), горизонт 4, π 6 %, стоп 12,5 %;
  ФДМ в таблице должен быть 11,25 % брутто, а не 14 %.

## Не входит (non-goals)

- TD-29: walk-forward OOS, Deflated Sharpe, флаг «угловое решение», `BAND_SAMPLES` 200.
- Сверка `piRub` / `ytmCorpAa` / `depositApr1Y` по первоисточникам на 2026-11-27.
- Перенос среза базлайна на 2026-12-04 и любые правки `DEFAULT_MU_INPUTS`.
- Изменение `PLAN_V2_SHARES`, стоп-триггера, контрактов гейтов G1–G8.
- Плечо 1,4× и `DEFAULT_FUNDING_PERCENT = 13,5` — отдельные входы, не трогать.

## Ловушки

- `optimizeMaxYield` ищет долю акций по стоп-связке и **не** использует доходность —
  его не менять; меняется только взвешивание результата в `advisor-yield.ts`.
- `advisor-tax.ts` считает купонный доход по **gross** (не net) — иначе налог посчитается
  дважды, как в п. про `futureCapital`.
- Удаление `yieldGrossPercent` ломает `AdvisorAllocationTable.vue` и `advisor.test.ts` —
  это ожидаемо, но компилятор должен поймать всё; при `satisfies`, а не `as`, ошибки
  не спрячутся.
- `CLASS_CORRELATIONS`, `ASSET_PARAMS`, `WEIGHT_BOUNDS` не трогать: это уже §6.1/риск.
- `useAdvisor.ts` уже 264 строки — после добавления `mu` держать < 300; если не влезает,
  вынести сборку μ в отдельный хелпер, а не резать существующую логику.

## Оценка объёма

6 файлов (`portfolio-mu.ts`, `advisor-types.ts`, `advisor-portfolio.ts`, `advisor-tax.ts`,
`advisor-yield.ts`, `useAdvisor.ts` + `.vue`), ~180–220 строк изменений, 2 файла тестов.
