# ТЗ: Модельный конструктор портфеля («Песочница») — Этап 1 (Макро-модель рубля и золота 10/15/20 лет, расчётно-налоговое ядро и серверный резолвер тикеров)

- **Дата:** 2026-12-10
- **Роль:** Architect & TechLead (`docs/ai/architect.md`, `AGENTS.md`)
- **Родмап:** `docs/plan-sandbox-portfolio.md`
- **Базовый срез:** `origin/master` `a734869` (51 тест-файл / 501 тест).
- **Цель Этапа 1:** реализовать детерминированное расчётное и налоговое ядро Модельного конструктора (`src/shared/sandbox-*.ts`) с двухфакторной динамикой рубля и золота (`10 / 15 / 20 лет` ЦБ РФ, макро-паритет, ручной режим), поштучно-лотовым расчётом реальных купонов/погашений/переоценки `T_mat > H`, единым погодовым налоговым регистром РФ (`ИИС-3` + `БС` + прогрессия НДФЛ + ЛДВ + п. 17.1 ст. 217 НК РФ + ежегодный НДФЛ на дивиденды акций внутри ИИС-3), а также серверные GET-маршруты `/api/sandbox/search` и `/api/sandbox/resolve`.

---

## Шаг 0 (обязательный, до первой правки кода)

Перед первой правкой кодер обязан проверить локальный `HEAD` и бюджеты плотных файлов:

```bash
git log --oneline -5
wc -l server/server.ts server/bonds.ts server/portfolio-prices.ts \
      src/shared/bond-xirr.ts src/shared/bond-moex.ts \
      src/shared/portfolio-mu.ts src/shared/advisor-tax.ts src/shared/tax.ts
```

**Жёсткие запреты (`0` правок на Этапе 1):**
- `index.html` (`291` стр.), `src/shared/advisor-portfolio.ts` (`297` стр.), `src/shared/advisor-tax.ts` (`296` стр.), `src/shared/bond-moex.ts` (`288` стр.), `src/shared/types.ts` (`288` стр.), `package.json`, `src/app/*`, `src/styles/*`.
- Каждый новый и изменённый файл строго **`< 300` строк**, каждая функция — **`< 80` строк** (`AGENTS.md §6.1`).
- `as any` / `@ts-ignore` = `0`.

---

## 🏗 Архитектурный разбор и Blast Radius

### Ациклический граф модулей ядра (`src/shared/`)

```text
sandbox-types.ts (чистые контракты типов, 0 runtime-зависимостей)
       ↑
sandbox-macro.ts (пресеты 10/15/20 лет ЦБ РФ, макро-паритет, траектории FX(t) и Au(t), implied цены на конце H)
       ↑
sandbox-instrument-flows.ts (целые лоты, реальные купоны/амортизации, priceBondByYield при T_mat > H, БПИФы, спот-золото, акции)
       ↑
sandbox-tax-ledger.ts (единый погодовой налоговый пул Year 1..H: БС прогрессия + ЛДВ + ст. 217 п. 17.1, ИИС-3 срок 5..10 лет + 30 млн + налог на дивы)
       ↑
sandbox-sim.ts (оркестратор simulateSandboxPortfolio: сводка портфеля, чистый XIRR, реальный CAGR, предупреждения)
```

### Карта новых и изменяемых файлов (все строго `< 300` строк)

| Файл | Действие | Бюджет строк | Ответственность |
|---|---|---:|---|
| `src/shared/sandbox-types.ts` | новый | `< 190` | Типы инструментов, пресетов макро, паспорта `SandboxSecuritySpec`, входной корзины `SandboxSimInput`, погодового регистра и результата `SandboxSimResult` |
| `src/shared/sandbox-macro.ts` | новый | `< 140` | Пресеты `hist_10y`, `hist_15y`, `hist_20y`, `ppp_parity`, `custom`; расчёт `fxFactorAt`, `goldRubFactorAt` и подразумеваемых уровней `USD/RUB`, `Au ₽/г`, `$/oz` на горизонте `H` (`// shortcut: TD-46`) |
| `src/shared/sandbox-instrument-flows.ts` | новый | `< 240` | Расчёт целых лотов и погодовых денежных потоков / выходной стоимости каждого тикера на `[asOfDate, endDate]` |
| `src/shared/sandbox-tax-ledger.ts` | новый | `< 230` | Единый погодовой налоговый регистр корзины (`БС` + `ИИС-3`), пул ЛДВ, п. 17.1 ст. 217 НК РФ, лимит 30 млн ₽ ИИС-3 и досрочное закрытие (`// shortcut: TD-47`) |
| `src/shared/sandbox-sim.ts` | новый | `< 160` | Чистый оркестратор `simulateSandboxPortfolio(input)` → `SandboxSimResult` (`calculateXirr`, реальный `CAGR` по Фишеру, предупреждения UI) |
| `server/sandbox-iss.ts` | новый | `< 245` | Сборка `SandboxSecuritySpec` по списку `secid` (MOEX ISS `TQOB/TQCB/TQOY/TQTF/TQBR/CETS` + `bondization` + курсы/золото ЦБ + `FUND_PASSPORTS` / `EQUITY_PASSPORTS`), TTL-кеш `15/60 мин`, поиск тикеров |
| `server/sandbox-routes.ts` | новый | `< 115` | `GET /api/sandbox/search?q=...` и `GET /api/sandbox/resolve?secids=...&refresh=0\|1` |
| `server/server.ts` | изменить | `< 255` | Импорт и регистрация `registerSandboxRoutes(app)` рядом с `registerScreenerRoutes(app)` (`+2` строки) |
| `src/shared/__tests__/sandbox-sim.test.ts` | новый | `< 280` | TDD unit-тесты макро-модели, лотов, длинных/замещающих бондов, золота `GLDRUB_TOM` vs `GOLD` и налогового регистра (`14+` кейсов) |
| `server/__tests__/sandbox-routes.test.ts` | новый | `< 190` | Тесты `GET /api/sandbox/search` и `GET /api/sandbox/resolve` на моках `fetch` |
| `docs/tech-debt.md` | изменить | — | Записи `TD-46` (калибровка макро-пресетов на срезе CSV) и `TD-47` (годовые окна `365 дн.` от `asOfDate` в регистре) |

---

## 📋 Детальные контракты и формулы

### 1. Контракты типов (`src/shared/sandbox-types.ts`)

```ts
import type { AssetClassId, Iis3TermStatus } from "./advisor-types";

export type SandboxInstrumentKind =
  | "ofz"
  | "corp_bond"
  | "replacement_bond"
  | "fund_mm"
  | "fund_gold"
  | "fund_other"
  | "spot_gold"
  | "equity";

export type SandboxAccount = "iis3" | "bs";
export type MacroPresetId = "hist_10y" | "hist_15y" | "hist_20y" | "ppp_parity" | "custom";
export type SandboxReinvestMode = "fdm_curve" | "none";
export type SandboxTaxScaleMode = "2026_13_15" | "2027_363fz";

export interface SandboxMacroConfig {
  preset: MacroPresetId;
  /** Используются напрямую только при preset === "custom"; иначе берутся из пресета. */
  customFxCagrPercent?: number;
  customXauUsdCagrPercent?: number;
  spotUsdRub: number;
  spotGoldRubPerGram: number;
  spotKeyRatePercent: number;
  terminalKeyRatePercent: number; // дефолт 8.0
  rateHalfLifeYears: number;      // дефолт 2.0
  inflationRubPercent: number;    // дефолт 4.4
}

export interface SandboxMacroSummary {
  preset: MacroPresetId;
  labelRu: string;
  fxCagrPercent: number;
  xauUsdCagrPercent: number;
  goldRubCagrPercent: number;
  endUsdRub: number;
  endGoldRubPerGram: number;
  spotXauUsdPerOz: number;
  endXauUsdPerOz: number;
}

export interface SandboxDatedFlowNative {
  date: string;  // YYYY-MM-DD
  value: number; // на 1 бумагу в валюте номинала (currency)
}

export interface SandboxSecuritySpec {
  secid: string;
  isin: string | null;
  shortName: string;
  kind: SandboxInstrumentKind;
  assetClass: AssetClassId;
  boardId: string;
  lotSize: number;                // бумаг/граммов в 1 лоте (>= 1)
  currency: "RUB" | "USD" | "EUR" | "CNY";
  fxToRub: number;                // курс валюты номинала к ₽ на asOfDate (для RUB = 1)
  cleanPriceRub: number;          // чистая цена 1 бумаги/пая/грамма в ₽
  accruedIntRub: number;          // НКД на 1 бумагу в ₽ (для не-бондов = 0)
  dirtyLotCostRub: number;        // lotSize * (cleanPriceRub + accruedIntRub)
  faceValueNative: number;        // номинал 1 облигации в currency (для не-бондов = 0)
  matDate: string | null;         // YYYY-MM-DD
  offerDate: string | null;
  ytmPercent: number | null;      // текущая рыночная YTM, % годовых
  couponsNative: SandboxDatedFlowNative[];
  amortizationsNative: SandboxDatedFlowNative[];
  terPercent: number;             // комиссия БПИФ, %/год (для остальных = 0)
  dividendYieldPercent: number;   // ожидаемая див. доходность акций, %/год (для остальных = 0)
  expectedTotalReturnPercent: number | null; // для акций и прочих фондов
  ldvEligible: boolean;           // true для ЦБ Мосбиржи (не для spot_gold GLDRUB_TOM!)
  spotGoldArt217Exempt: boolean;  // true только для spot_gold (п. 17.1 ст. 217 НК РФ > 3 лет без лимита 3 млн)
  iis3BrokerWarningRu: string | null; // предупреждение для CETS GLDRUB_TOM на ИИС-3
}
```

Также экспортировать `SandboxDraftRow`, `SandboxSimInput`, `SandboxRowResult`, `SandboxYearLedgerRow`, `SandboxSearchItem`, `SandboxResolveResponse` и `SandboxSimResult`:
- `SandboxDraftRow`: `{ secid: string; weightPercent: number; account: SandboxAccount }`.
- `SandboxRowResult`: `{ secid, shortName, kind, account, targetWeightPercent, actualWeightPercent, lots, quantity, dirtyLotCostRub, investedRub, uninvestedCashRub, couponsAndDivsGrossRub, terminalProceedsGrossRub, reinvestGainGrossRub, grossTotalEndRub, grossProfitRub }`.
- `SandboxYearLedgerRow`: `{ yearIndex: number; couponsBsRub: number; couponsIisRub: number; dividendsBsRub: number; dividendsIisRub: number; redemptionsAndSalesGainBsRub: number; ldvDeductionUsedRub: number; art217ExemptGainRub: number; iisExemptGainRub: number; taxableBaseRub: number; taxPaidRub: number; reinvestBalanceEndRub: number }`.
- `SandboxSimResult`: `{ asOfDate, endDate, horizonYears, capitalRub, totalWeightPercent, investedRub, uninvestedCashRub, grossFinalRub, totalTaxRub, taxSavedByExemptionsRub, netFinalRub, netProfitRub, xirrNetPercent: number | null, nominalCagrNetPercent: number, realCagrNetPercent: number, macroSummary: SandboxMacroSummary, iisTermStatus: Iis3TermStatus, rows: SandboxRowResult[], yearlyLedger: SandboxYearLedgerRow[], warningsRu: string[] }`.

---

### 2. Двухфакторная макро-модель (`src/shared/sandbox-macro.ts`)

1. Константа `TROY_OUNCE_GRAMS = 31.1034768`.
2. Таблица пресетов `SANDBOX_MACRO_PRESETS` (откалибрована по `docs/consensus/data/backtest-monthly-raw.csv`, `2005-12..2026-10`, пометить `// shortcut: TD-46`):
   - `hist_10y`: `{ labelRu: "История 10 лет ЦБ (2016–2026)", fxCagrPercent: 2.52, xauUsdCagrPercent: 12.31 }` → `goldRubCagrPercent ≈ 15.1402 %`;
   - `hist_15y`: `{ labelRu: "История 15 лет ЦБ (2011–2026)", fxCagrPercent: 6.84, xauUsdCagrPercent: 5.80 }` → `goldRubCagrPercent ≈ 13.0367 %`;
   - `hist_20y`: `{ labelRu: "История 20 лет ЦБ (2006–2026)", fxCagrPercent: 5.68, xauUsdCagrPercent: 10.02 }` → `goldRubCagrPercent ≈ 16.2691 %`;
   - `ppp_parity`: `{ labelRu: "Макро-паритет инфляций (§6.1)", fxCagrPercent: 1.85, xauUsdCagrPercent: 3.94 }` → `goldRubCagrPercent ≈ 5.8629 %`;
   - `custom`: берёт `clamp(customFxCagrPercent ?? 2.52, -20, 40)` и `clamp(customXauUsdCagrPercent ?? 5.0, -20, 40)`.
3. Формулы:
   - `goldRubRate = (1 + fxRate) * (1 + xauUsdRate) - 1`;
   - `fxMultiplierAt(config, years) = Math.pow(1 + fxRate, Math.max(0, years))` (применяется ко всем не-рублёвым валютам `USD/EUR/CNY` относительно их спотового `fxToRub`);
   - `goldRubMultiplierAt(config, years) = Math.pow(1 + goldRubRate, Math.max(0, years))`;
   - `spotXauUsdPerOz = (spotGoldRubPerGram / spotUsdRub) * TROY_OUNCE_GRAMS`;
   - `endXauUsdPerOz = spotXauUsdPerOz * Math.pow(1 + xauUsdRate, horizonYears)`.

---

### 3. Поштучно-лотовые потоки бумаг (`src/shared/sandbox-instrument-flows.ts`)

Горизонт `H` переводится в `endDate = addDaysIso(asOfDate, Math.round(horizonYears * 365))`, а номер расчётного года события `tDays = daysBetween(asOfDate, flowDate)` определяется как `yearIndex = Math.min(totalYears, Math.max(1, Math.ceil(tDays / 365)))`, где `totalYears = Math.max(1, Math.ceil(horizonYears))`.

Для каждой строки корзины (`weightPercent > 0`, `dirtyLotCostRub > 0`):
1. **Целые лоты:**
   - `targetRub = Math.max(0, capitalRub) * (Math.max(0, weightPercent) / 100)`;
   - `lots = Math.floor((targetRub + 1e-6) / spec.dirtyLotCostRub)`;
   - `quantity = lots * spec.lotSize`;
   - `investedRub = lots * spec.dirtyLotCostRub`;
   - `uninvestedCashRub = Math.max(0, targetRub - investedRub)`.
2. **Облигации (`ofz`, `corp_bond`, `replacement_bond`):**
   - Для каждого купона `c` с `asOfDate < c.date <= endDate`: время `t = daysBetween(asOfDate, c.date) / 365`, курс `fxAtT = spec.currency === "RUB" ? 1 : spec.fxToRub * fxMultiplierAt(macro, t)`, сумма `amountRub = quantity * c.value * fxAtT`. Записывается в купонный поток соответствующего `yearIndex` и контура (`account`).
   - Для амортизаций `a` внутри `(asOfDate, endDate]`: аналогично `principalRub = quantity * a.value * fxAtT`, уменьшает остаток номинала `remainingFaceNative`.
   - **Погашение внутри горизонта (`matDate !== null && matDate <= endDate`):** остаток номинала гасится в `matDate` по курсу `fxAtMat`. Курсовая/дисконтная прибыль погашения = `(sumPrincipalRub - investedRub)` (с учётом того, что покупка с премией/НКД даёт отрицательный курсовой результат, сальдируемый внутри ценных бумаг на `БС`).
   - **Длинная бумага (`matDate === null || matDate > endDate`, `T_mat > H`):**
     - Если есть расписание купонов и `matDate > endDate`, выходная цена 1 бумаги в валюте номинала на `endDate` считается через `priceBondByYield(futureCouponsAsRubItems, remainingFaceNative, endDate, exitYtmPercent, matDate)` из `src/shared/bond-xirr.ts`:
       - для рублёвых бондов (`currency === "RUB"`): `spotKey = macro.spotKeyRatePercent / 100`, `termKey = macro.terminalKeyRatePercent / 100`, `shiftPct = (forwardRateAt(spotKey, termKey, macro.rateHalfLifeYears, horizonYears) - spotKey) * 100`, `exitYtmPercent = Math.max(0.5, (spec.ytmPercent ?? 14) + shiftPct)`;
       - для валютных бондов (`currency !== "RUB"`): `exitYtmPercent = Math.max(0.5, spec.ytmPercent ?? 7)`, после чего цена умножается на `spec.fxToRub * fxMultiplierAt(macro, horizonYears)`.
     - Если расписание купонов пустое (фоллбэк): `cleanPriceNative * fxAtEnd`.
3. **Фонды (`fund_mm`, `fund_gold`, `fund_other`):**
   - Купонов/дивидендов внутри горизонта `0 ₽` (БПИФы РФ реинвестируют внутри фонда без налога).
   - Выходная стоимость на `endDate`:
     - `fund_mm` (`LQDT`, `SBMM` и др.): средняя ставка кривой `avgRf = forwardAverage(spotKey, termKey, halfLife, 0, horizonYears)`, чистая ставка фонда `rMm = Math.max(0, avgRf - spec.terPercent / 100)`, `terminalRub = investedRub * Math.pow(1 + rMm, horizonYears)`;
     - `fund_gold` (`GOLD`, `SBGD`, `TGLD`): `gAuNet = (1 + fxRate) * (1 + xauUsdRate) * (1 - spec.terPercent / 100) - 1`, `terminalRub = investedRub * Math.pow(1 + gAuNet, horizonYears)`;
     - `fund_other`: `rFund = ((spec.expectedTotalReturnPercent ?? 12) - spec.terPercent) / 100`, `terminalRub = investedRub * Math.pow(1 + rFund, horizonYears)`.
4. **Спот-золото (`spot_gold`, `GLDRUB_TOM`):**
   - `terminalRub = investedRub * goldRubMultiplierAt(macro, horizonYears)` (`TER = 0 %`, `spotGoldArt217Exempt = true`, `ldvEligible = false`).
5. **Акции (`equity`, `TQBR`):**
   - Полная модельная ставка `rTot = (spec.expectedTotalReturnPercent ?? 15) / 100`, дивидендная ставка `divRate = Math.min(Math.max(0, spec.dividendYieldPercent / 100), Math.max(0, rTot))`, курсовой рост `priceRate = rTot - divRate`.
   - В каждый год `y = 1..totalYears` начисляется дивиденд `divRub = investedRub * Math.pow(1 + priceRate, y - 1) * divRate * yearFraction(y)` и выходная стоимость акций в конце `H`: `terminalRub = investedRub * Math.pow(1 + priceRate, horizonYears)`.

---

### 4. Единый погодовой налоговый регистр и реинвест (`src/shared/sandbox-tax-ledger.ts`)

1. Выбрать функцию шкалы НДФЛ из `src/shared/tax.ts`:
   - `"2026_13_15"` → `applyProgressiveTax` (`13 %` до `2,4 млн ₽/год`, `15 %` свыше);
   - `"2027_363fz"` → `applyProgressiveTax2027` (`13 / 15 / 18 / 20 / 22 %`).
2. Проверить статус срока ИИС-3 через `calcIis3TermStatus(iisOpenYear, Number(asOfDate.slice(0, 4)), horizonYears)` из `src/shared/advisor-tax.ts`.
3. По каждому году `y = 1..totalYears`:
   - **Дивиденды акций:** облагаются НДФЛ **в год выплаты как на `БС`, так и на `ИИС-3`** (`dividendsBsRub + dividendsIisRub` входят в годовую налоговую базу `y`, т.к. вычет ИИС-3 по ст. 214.9 НК РФ не освобождает дивиденды акций). При `dividendsIisRub > 0` добавлять понятное информационное примечание в `warningsRu`.
   - **Купоны облигаций на `БС`:** входят в годовую налоговую базу года `y`.
   - **Купоны облигаций на `ИИС-3`:** внутри горизонта налог не удерживается (`100 %` суммы уходит в реинвест-пул ИИС-3).
   - **Реинвестирование денежных выплат (`reinvestMode === "fdm_curve"`):**
     - Чистый денежный поток года `y` (после удержания текущего годового НДФЛ с купонов БС и дивидендов) + погашенные номиналы реинвестируются от середины/даты поступления до `H` в ФДМ по `forwardAverage(spotKey, termKey, halfLife, t, horizonYears)`. Доход от прироста паёв этого ФДМ-пула реализуется в конце `H` (на БС при сроке владения реинвест-транша `< 3` лет ЛДВ к реинвест-прибыли не применяется — консервативно и честно).
     - При `reinvestMode === "none"` выплаченные чистые купоны/дивиденды и погашенные до `H` номиналы лежат в кэше под `0 %` до конца горизонта.
4. **Финальный расчёт закрытия/оценки в год `totalYears` (`t = H`):**
   - **`БС` — спот-золото (`spotGoldArt217Exempt`):** если `horizonYears >= 3`, вся курсовая прибыль освобождается по **п. 17.1 ст. 217 НК РФ без потолка суммы** (`art217ExemptGainRub`); если `horizonYears < 3` — включается в базу `БС`.
   - **`БС` — ценные бумаги (`ldvEligible`):**
     - Бумаги, продержанные до `endDate` при `horizonYears >= 3` (не погашенные раньше 3 лет), формируют пул положительной курсовой прибыли `ldvCandidateGainRub`.
     - Общий вычет ЛДВ по ст. 219.1 НК РФ: `ldvCapRub = 3_000_000 * Math.floor(horizonYears)`, `ldvDeductionUsedRub = Math.min(ldvCandidateGainRub, ldvCapRub)`.
     - Остаток прибыли бумаг `БС` (после сальдирования с курсовыми убытками погашений/продаж внутри категории ЦБ и вычета `ldvDeductionUsedRub`) + реинвест-прибыль БС добавляются в налоговую базу последнего года.
   - **`ИИС-3`:**
     - Совокупный финансовый результат ИИС-3 (кроме уже обложенных ежегодно дивидендов акций) = `couponsIisTotal + capitalGainIisTotal + reinvestGainIisTotal`.
     - Если `iisTermStatus.iisExempt === true` (`H >= minYears`): освобождается до `IIS3_PROFIT_CAP_RUB = 30_000_000 ₽`, налог начисляется только на `Math.max(0, iisEligibleProfit - 30_000_000)`.
     - Если `iisTermStatus.iisExempt === false` (досрочное закрытие до `iisUnlockYear`): освобождение `0 %` теряется (`taxSaved = 0`), вся прибыль ИИС-3 включается в налоговую базу по шкале НДФЛ + выводится предупреждение из `iisTermStatus.iisEarlyClosureWarningRu`.
5. **Итоговые метрики портфеля (`src/shared/sandbox-sim.ts`):**
   - `uninvestedCashRub` (не вложенный на старте остаток от округления лотов и от `Σ weight < 100 %`) сохраняется без доходности (`0 %`) и прибавляется к `grossFinalRub` и `netFinalRub`.
   - `xirrNetPercent`: при `reinvestMode === "fdm_curve"` все промежуточные выплаты остаются внутри портфеля до `endDate`, поэтому поток для `calculateXirr` состоит из `[{ date: asOfDate, amount: -investedRub }, { date: endDate, amount: netFinalRub - uninvestedCashRub }]` (или от всего `capitalRub` — зафиксировать `nominalCagrNetPercent` от всего `capitalRub`, включая кэш-остаток, и `xirrInvestedNetPercent` / `xirrNetPercent` с датами промежуточных выводов при `reinvestMode === "none"`).
   - `realCagrNetPercent`: по формуле Фишера `((1 + nominalCagrNet) / (1 + inflationRub) - 1) * 100`.

---

### 5. Серверные маршруты (`server/sandbox-iss.ts`, `server/sandbox-routes.ts`)

1. **`GET /api/sandbox/search?q=<строка>`:**
   - Валидация `q.trim().length >= 2 && <= 60`.
   - Если `q` совпадает с `GLD` / `ЗОЛОТО` / `GLDRUB`, включать в выдачу `GLDRUB_TOM` (`Спот-золото MOEX, 1 г`).
   - Запрос к MOEX ISS `http://iss.moex.com/iss/securities.json?q=...&iss.meta=off&limit=25`: оставлять торгуемые (`is_traded === 1`) инструменты групп `stock_bonds`, `stock_shares`, `stock_etf_ppif` (до `12` результатов), возвращать `{ items: SandboxSearchItem[], stale: boolean }` с TTL-кешем `10 мин`.
2. **`GET /api/sandbox/resolve?secids=LQDT,SU26242RMFS6,GLDRUB_TOM&refresh=0|1`:**
   - Принимает `1..25` тикеров через запятую, проверяет каждый по `/^[A-Z0-9_-]{1,20}$/i` (дедупликация с сохранением регистра `.toUpperCase()`). При невалидном списке — `400 JSON`.
   - Сборка `SandboxSecuritySpec`:
     - **Курсы валют и спот-золото ЦБ** (`USD`, `EUR`, `CNY`, `Au` ₽/г) — кеш `60 мин` (переиспользовать парсеры `server/cbr-parse.ts`).
     - **`GLDRUB_TOM`:** загрузка с `engines/currency/markets/selt/boards/CETS/securities/GLDRUB_TOM.json` (фоллбэк на учётную цену `Au` ЦБ), `kind: "spot_gold"`, `assetClass: "gold"`, `lotSize` из `LOTSIZE` (`1`), `ldvEligible: false`, `spotGoldArt217Exempt: true`, `iis3BrokerWarningRu: "Секция CETS (GLDRUB_TOM) технически недоступна на ИИС-3 у большинства брокеров РФ — рекомендуется БС (0 % НДФЛ после 3 лет по п. 17.1 ст. 217 НК РФ)"`.
     - **Фонды БПИФ (`TQTF`) и Акции (`TQBR`):** котировка + `LOTSIZE` с `engines/stock/markets/shares/securities/<SECID>.json`. Для БПИФов подтягивать `terPercent` и `category` из `FUND_PASSPORTS` (`src/shared/screener-registry.ts`; если тикера нет в паспорте — консервативный фоллбэк `terPercent = 1.0`). Для акций вычислять ожидаемый `Total Return` из `buildExpectedReturns` (`portfolio-mu.ts`, `index_equities.muGross * 100`), а `dividendYieldPercent` оценивать по сумме дивидендов ISS `/dividends.json` за последние 365 дней к текущей цене (зажав в `[0, 18] %`, фоллбэк `6 %`).
     - **Облигации (`TQOB`, `TQCB`, `TQOY`):** котировка (`PREVPRICE` / `LAST`, `ACCRUEDINT`, `FACEVALUE`, `FACEUNIT`, `MATDATE`, `OFFERDATE`, `LOTSIZE`, `YIELD`) + расписание `coupons` и `amortizations` из `bondization.json` (постранично по `100` строк, TTL-кеш `60 мин`, по образцу `server/bonds.ts`). Классификация: `secid.startsWith("SU2")` → `"ofz"` (`ofz_pd_ladder`), `FACEUNIT !== "SUR" && FACEUNIT !== "RUB"` → `"replacement_bond"` (`replacement_bonds`), иначе `"corp_bond"` (`corporate_bonds`).
   - Ответ: `{ asOfDate, spotUsdRub, spotGoldRubPerGram, keyRatePercent, specs: Record<string, SandboxSecuritySpec>, missingSecids: string[], stale: boolean }`.

---

## 🧪 Проверочные кейсы (TDD — сначала тесты, затем код!)

В `src/shared/__tests__/sandbox-sim.test.ts` проверить точные числа:
1. **Макро-пресет `hist_10y` (`H = 5`, `spotUsd = 80 ₽`, `spotGold = 10 000 ₽/г`):**
   - `goldRubCagrPercent ≈ 15.1402 %`;
   - `endUsdRub ≈ 90.60 ₽`, `endGoldRubPerGram ≈ 20 236.49 ₽`, `endXauUsdPerOz ≈ $6 947.22/oz`.
2. **Пресеты `hist_15y`, `hist_20y`, `ppp_parity` и `custom`:** точное соответствие формуле `(1 + fx) * (1 + xau) - 1`, зажатие границ `[-20, 40] %`.
3. **Округление до целых лотов и кэш-остаток:** при капитале `100 000 ₽`, доле `50 %` (`50 000 ₽`) и грязной цене лота `1 035 ₽` → `lots = 48`, `investedRub = 49 680 ₽`, `uninvestedCashRub = 320 ₽`.
4. **Золото `GLDRUB_TOM` vs БПИФ `GOLD` на крупном капитале (`30 000 000 ₽`, `БС`, `H = 4` года, `hist_10y`, шкала `2026_13_15`):**
   - `GLDRUB_TOM` (`TER = 0 %`, п. 17.1 ст. 217 НК РФ): `totalTaxRub = 0 ₽`, `netFinalRub = 52 726 550 ₽` (`±5 ₽`).
   - БПИФ `GOLD` (`TER = 0.66 %`, ЛДВ потолок `4 × 3 млн = 12 000 000 ₽`): `grossFinalRub = 51 348 289 ₽`, прибыль `21 348 289 ₽`, сверх ЛДВ облагается `9 348 289 ₽`, `totalTaxRub = 1 354 243 ₽` (`±5 ₽`), `netFinalRub = 49 994 046 ₽`.
5. **Предупреждение по `GLDRUB_TOM` на `ИИС-3` и отсутствие льготы ст. 217 при `H = 2 < 3` лет на `БС`.**
6. **Длинная ОФЗ (`T_mat > H`, например погашение через 10 лет при `H = 4`):** при снижении КС с `14 %` до терминальной `8 %` выходная цена через `priceBondByYield` строго выше номинала/входа (учтена положительная переоценка тела по дюрации).
7. **Замещающая USD-облигация (`FACEVALUE = 1000 USD`, купон `35 USD` 2 раза в год):** рублёвые купоны растут по траектории `USD/RUB(t)`, а на `БС` при погашении учитывается валютная переоценка тела в рублях.
8. **Акция на `ИИС-3` (`H = 5`, `iisOpenYear = 2026`, `iisExempt = true`):** курсовой прирост освобождён (`0 ₽`), но **дивиденды облагаются НДФЛ ежегодно** (`totalTaxRub > 0`) и присутствует пояснение в `warningsRu`.
9. **Досрочное закрытие `ИИС-3` (`iisOpenYear = 2026`, `H = 4` → `2030 < 2031`):** `iisTermStatus.isEarlyClosure === true`, льгота `0 %` снята, налог удержан в полном объёме.
10. **Общий пул прогрессии НДФЛ (`2,4 млн ₽`):** две разные облигации на `БС` с купонным доходом по `1,5 млн ₽/год` каждая дают совокупную базу `3,0 млн ₽/год` → превышение `600 000 ₽` облагается по `15 %` (`312 000 + 90 000 = 402 000 ₽`), а не по `13 %` раздельно (`390 000 ₽`).

В `server/__tests__/sandbox-routes.test.ts`:
- тест `GET /api/sandbox/resolve?secids=LQDT,SU26242RMFS6,GLDRUB_TOM` на моках `fetch` (проверка сборки всех 3 видов паспортов и кеширования);
- тест валидации `400` на пустой/некорректный `secids` и фоллбэка `stale: true` при сбое сети после прогрева кеша.

---

## ✅ Критерии приёмки Этапа 1 (DoD)

1. `npm run typecheck` и `npm run typecheck:node` — `0` ошибок.
2. `npm test` — все существующие + новые тесты (`sandbox-sim.test.ts`, `sandbox-routes.test.ts`) зелёные.
3. `npm run build` — чистая сборка.
4. Все затронутые и новые файлы строго `< 300` строк (`wc -l`), все функции `< 80` строк.
5. `grep` на `as any`, `@ts-ignore` по `src/` и `server/` = `0`; `TD-46` и `TD-47` оформлены в `docs/tech-debt.md`.
