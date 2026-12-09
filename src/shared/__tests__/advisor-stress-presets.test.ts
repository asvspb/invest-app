import { describe, expect, it } from "vitest";
import {
  ASSET_ORDER,
  PLAN_CAUTIOUS_SHARES,
  PLAN_V2_SHARES,
  calcPortfolioSummary,
  optimizeMaxYield,
  optimizeMinRisk,
} from "@shared/advisor-portfolio";
import { evaluateStopBinding, runStressTests } from "@shared/advisor-stress";
import { analyzeYieldCeiling, unleveredWorstStress } from "@shared/advisor-yield";
import { calcAdvisorTax, calcRealYieldPercent } from "@shared/advisor-tax";
import { buildAdvisorReport } from "@shared/advisor-report";
import { DEFAULT_MU_INPUTS, buildExpectedReturns, muInputsFor } from "@shared/portfolio-mu";
import type { AdvisorInputs, Allocation } from "@shared/advisor-types";

/** Профиль по умолчанию: H=4, π=4.4 %, КС=14 % (как DEFAULT_MU_INPUTS). */
const mu = buildExpectedReturns(muInputsFor({
  horizonYears: DEFAULT_MU_INPUTS.horizonYears,
  piRub: DEFAULT_MU_INPUTS.piRub,
  keyRatePercent: DEFAULT_MU_INPUTS.spotKeyRate * 100,
}));

const ofzOnly: Allocation = {
  money_market: 0,
  ofz_pd_ladder: 100,
  corporate_bonds: 0,
  replacement_bonds: 0,
  gold: 0,
  index_equities: 0,
  bank_deposits: 0,
};

const sumShares = (allocation: Allocation): number =>
  ASSET_ORDER.reduce((sum, id) => sum + (allocation[id] ?? 0), 0);

describe("§2.1: 7-я карточка «Девальвация рубля + инфляция»", () => {
  it("PLAN_V2: −1.86 % против −6.00 % у 100 % ОФЗ", () => {
    const results = runStressTests(PLAN_V2_SHARES, 10_000_000, -15);
    const devaluation = results.find((r) => r.scenario.id === "rub_devaluation");
    expect(devaluation).toBeDefined();
    expect(devaluation?.drawdownPercent).toBeCloseTo(-1.86, 2);

    const ofzOnlyDevaluation = runStressTests(ofzOnly, 10_000_000, -15)
      .find((r) => r.scenario.id === "rub_devaluation");
    expect(ofzOnlyDevaluation?.drawdownPercent).toBeCloseTo(-6.0, 2);
    expect(ofzOnlyDevaluation?.drawdownPercent ?? 0)
      .toBeLessThan(devaluation?.drawdownPercent ?? 0);
  });
});

describe("§2.2: реальная нетто-доходность по Фишеру", () => {
  it("реальная считается от постналоговой нетто", () => {
    const tax = calcAdvisorTax(PLAN_V2_SHARES, 10_000_000, 16, mu, 0);
    expect(tax.inflationAssumptionPercent).toBeCloseTo(4.4, 4);
    expect(tax.realNetYieldPercent)
      .toBe(calcRealYieldPercent(tax.netYieldPercent, DEFAULT_MU_INPUTS.piRub));
    expect(calcRealYieldPercent(11.69, 0.044)).toBeCloseTo(6.98, 2);
  });

  it("отрицательная реальная доходность не клэмпится к нулю", () => {
    expect(calcRealYieldPercent(3.0, 0.044)).toBeCloseTo(-1.34, 2);
    expect(calcRealYieldPercent(3.0, 0.044)).toBeLessThan(0);
  });

  it("краевые входы дают безопасный 0 без NaN", () => {
    expect(calcRealYieldPercent(Number.NaN, 0.044)).toBe(0);
    expect(calcRealYieldPercent(10, Number.POSITIVE_INFINITY)).toBe(0);
    expect(calcRealYieldPercent(10, -1)).toBe(0);
    expect(calcRealYieldPercent(7, 0)).toBeCloseTo(7, 2);
  });
});

describe("§2.3: optimizeMaxYield без акций по умолчанию", () => {
  it("стоп −15 %: 0 % акций, корп 30, ОФЗ 43, ФДМ 5, брутто выше старого 13.60", () => {
    const allocation = optimizeMaxYield(-15, mu);
    expect(allocation.index_equities).toBe(0);
    expect(sumShares(allocation)).toBe(100);
    expect(allocation.corporate_bonds).toBe(30);
    expect(allocation.ofz_pd_ladder).toBe(43);
    expect(allocation.money_market).toBe(5);
    expect(allocation.replacement_bonds).toBe(15);
    expect(allocation.gold).toBe(7);
    const binding = evaluateStopBinding(
      runStressTests(allocation, 10_000_000, -15), allocation, -15,
    );
    expect(binding.passes).toBe(true);
  });

  it("жёсткий стоп −5 %: перекладывает часть в ФДМ и всё равно проходит", () => {
    const allocation = optimizeMaxYield(-5, mu);
    expect(allocation.index_equities).toBe(0);
    expect(sumShares(allocation)).toBe(100);
    expect(allocation.money_market).toBeGreaterThan(5);
    const binding = evaluateStopBinding(
      runStressTests(allocation, 10_000_000, -5), allocation, -5,
    );
    expect(binding.passes).toBe(true);
  });

  it("недостижимый стоп −1 % откатывается в optimizeMinRisk без падения", () => {
    const allocation = optimizeMaxYield(-1, mu);
    expect(sumShares(allocation)).toBe(100);
    expect(allocation.money_market).toBe(optimizeMinRisk().money_market);
  });

  it("maxEquityShare — потолок, а не пол: при КС 14 % акции не выигрывают у ОФЗ/корпоратов", () => {
    // μ_equity 15.25 % < μ_ОФЗ 15.60 % < μ_корп 15.66 % → 0 % акций даже с разрешением 30 %.
    const allocation = optimizeMaxYield(-30, mu, 30);
    expect(sumShares(allocation)).toBe(100);
    expect(allocation.index_equities).toBeLessThanOrEqual(30);
    expect(allocation.index_equities).toBe(0);
  });
});

describe("§2.3: честная стоп-связка при 0 % акций", () => {
  it("пробой стопа: canCutEquities = false, в вердикте нет «0 % → 0 %»", () => {
    const binding = evaluateStopBinding(
      runStressTests(PLAN_V2_SHARES, 10_000_000, -5), PLAN_V2_SHARES, -5,
    );
    expect(binding.passes).toBe(false);
    expect(PLAN_V2_SHARES.index_equities).toBe(0);
    expect(binding.canCutEquities).toBe(false);
    expect(binding.recommendedEquityShare).toBe(0);
    expect(binding.verdictRu).not.toContain("0% → 0%");
    expect(binding.verdictRu).toContain("сократите дюрацию");
  });

  it("акции есть и есть что резать: canCutEquities = true", () => {
    const withEquities: Allocation = { ...PLAN_V2_SHARES, index_equities: 30, ofz_pd_ladder: 10 };
    const binding = evaluateStopBinding(
      runStressTests(withEquities, 10_000_000, -10), withEquities, -10,
    );
    expect(binding.passes).toBe(false);
    expect(binding.canCutEquities).toBe(true);
    expect(binding.recommendedEquityShare).toBeLessThan(30);
  });
});

describe("§2.4: пресет «Осторожный» монотонен", () => {
  const minRisk = optimizeMinRisk();
  const grossOf = (allocation: Allocation): number =>
    calcPortfolioSummary(allocation, 10_000_000, mu).weightedYieldGross;
  const durationOf = (allocation: Allocation): number =>
    calcPortfolioSummary(allocation, 10_000_000, mu).weightedDuration;
  const stressOf = (allocation: Allocation, id: string): number =>
    runStressTests(allocation, 10_000_000, -15)
      .find((r) => r.scenario.id === id)?.drawdownPercent ?? Number.NaN;

  it("доли, дюрация и доходность — между «Мин. риском» и «Планом v2»", () => {
    expect(sumShares(PLAN_CAUTIOUS_SHARES)).toBe(100);
    expect(PLAN_CAUTIOUS_SHARES.index_equities).toBe(0);
    expect(durationOf(minRisk)).toBeLessThan(durationOf(PLAN_CAUTIOUS_SHARES));
    expect(durationOf(PLAN_CAUTIOUS_SHARES)).toBeLessThan(durationOf(PLAN_V2_SHARES));
    expect(grossOf(minRisk)).toBeLessThan(grossOf(PLAN_CAUTIOUS_SHARES));
    expect(grossOf(PLAN_CAUTIOUS_SHARES)).toBeLessThan(grossOf(PLAN_V2_SHARES));
  });

  it("риски (ставка, корреляция, девальвация) у «Осторожного» мягче, чем у Плана v2", () => {
    for (const scenarioId of ["rate_plus_200", "correlation_crisis", "rub_devaluation"]) {
      expect(stressOf(PLAN_CAUTIOUS_SHARES, scenarioId))
        .toBeGreaterThan(stressOf(PLAN_V2_SHARES, scenarioId));
    }
    // Хедж ЗО + золото: 25 % против 24 % у Плана v2 → девальвация мягче.
    expect(PLAN_CAUTIOUS_SHARES.replacement_bonds + PLAN_CAUTIOUS_SHARES.gold)
      .toBeGreaterThan(PLAN_V2_SHARES.replacement_bonds + PLAN_V2_SHARES.gold);
  });
});

describe("§6: плечо — «пробой стопа» только когда он реально есть", () => {
  const worst = (stop: number): number => unleveredWorstStress(PLAN_V2_SHARES, stop);

  it("стоп −15 % (порог −13): плечо −8.1 % остаётся в стопе", () => {
    const ceiling = analyzeYieldCeiling(-15, 15, worst(-15), mu);
    expect(ceiling.leverageWorstStressPercent).toBeCloseTo(-8.1, 1);
    expect(ceiling.leverageBreachesStop).toBe(false);
  });

  it("стоп −5 % (порог −3): то же плечо пробивает стоп", () => {
    const ceiling = analyzeYieldCeiling(-5, 15, worst(-5), mu);
    expect(ceiling.leverageBreachesStop).toBe(true);
  });
});

describe("§2.2/§2.3: отчёт", () => {
  const inputs: AdvisorInputs = {
    capitalRub: 10_000_000,
    horizonYears: 4,
    annualNetWithdrawalRub: 0,
    preserveMode: "real",
    externalCushionRub: 0,
    stopPercent: -5,
    keyRatePercent: 14,
    maxKeyRateOfYearPercent: 16,
    requestedYieldPercent: 20,
    targetCapitalRub: 40_000_000,
  };
  const summary = calcPortfolioSummary(PLAN_V2_SHARES, inputs.capitalRub, mu);
  const tax = calcAdvisorTax(PLAN_V2_SHARES, inputs.capitalRub, 16, mu, 0);
  const binding = evaluateStopBinding(
    runStressTests(PLAN_V2_SHARES, inputs.capitalRub, inputs.stopPercent),
    PLAN_V2_SHARES,
    inputs.stopPercent,
  );
  const ceiling = analyzeYieldCeiling(
    inputs.stopPercent, inputs.requestedYieldPercent, -14, mu,
  );

  it("содержит реальную доходность с ИПЦ модели", () => {
    const report = buildAdvisorReport(inputs, PLAN_V2_SHARES, summary, binding, tax, ceiling);
    expect(report).toContain("Реальная чистая доходность:");
    expect(report).toContain(`${tax.realNetYieldPercent}%`);
    expect(report).toContain(`ИПЦ ${tax.inflationAssumptionPercent}%`);
  });

  it("при 0 % акций не советует «резать акции»", () => {
    expect(binding.passes).toBe(false);
    expect(binding.canCutEquities).toBe(false);
    const report = buildAdvisorReport(inputs, PLAN_V2_SHARES, summary, binding, tax, ceiling);
    expect(report).not.toContain("резать акции");
    expect(report).toContain("сократите дюрацию");
  });
});
