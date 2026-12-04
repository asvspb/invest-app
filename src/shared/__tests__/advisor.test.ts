import { describe, expect, it } from "vitest";
import { ASSET_ORDER, PLAN_V2_SHARES, calcPortfolioSummary, auditAllocation } from "@shared/advisor-portfolio";
import { evaluateStopBinding } from "@shared/advisor-stress";
import { analyzeYieldCeiling } from "@shared/advisor-yield";
import { calcAdvisorTax, compareDepositsVsBonds } from "@shared/advisor-tax";
import {
  DEFAULT_MU_INPUTS,
  buildExpectedReturns,
  muInputsFor,
  muNetVector,
} from "@shared/portfolio-mu";
import { runGates } from "@shared/portfolio-gates-run";
import type { RiskProfileInput, Weights } from "@shared/portfolio-types";
import type {
  Allocation,
  AssetClassId,
  StressScenario,
  StressScenarioResult,
} from "@shared/advisor-types";

/** Профиль по умолчанию совпадает с DEFAULT_MU_INPUTS: H=4, π=6 %, КС=14 %. */
const mu = buildExpectedReturns(muInputsFor({
  horizonYears: DEFAULT_MU_INPUTS.horizonYears,
  piRub: DEFAULT_MU_INPUTS.piRub,
  keyRatePercent: DEFAULT_MU_INPUTS.spotKeyRate * 100,
}));

const impacts = (equities: number, ofz: number): Record<AssetClassId, number> => ({
  money_market: 0,
  ofz_pd_ladder: ofz,
  corporate_bonds: 0,
  replacement_bonds: 0,
  gold: 0,
  index_equities: equities,
  bank_deposits: 0,
});

function scenario(titleRu: string, equities: number, ofz: number): StressScenario {
  return { id: titleRu, titleRu, descRu: "", impacts: impacts(equities, ofz) };
}

function result(
  sc: StressScenario,
  drawdownPercent: number,
): StressScenarioResult {
  return {
    scenario: sc,
    drawdownPercent,
    drawdownRub: 0,
    postCrisisCapitalRub: 0,
    violatesStop: drawdownPercent < -12.5,
  };
}

const allocation: Allocation = {
  money_market: 20,
  ofz_pd_ladder: 30,
  corporate_bonds: 10,
  replacement_bonds: 0,
  gold: 10,
  index_equities: 50,
  bank_deposits: 0,
};

describe("evaluateStopBinding — порог |стоп| − буфер 2 п.п.", () => {
  it("стоп −12.5 → порог −10.5, превышение 3.5 п.п., обрезка акций", () => {
    const worst = result(scenario("Кризис", -30, 0), -14);
    const mild = result(scenario("Мягкий", -10, 0), -8);
    const binding = evaluateStopBinding([mild, worst], allocation, -12.5);

    expect(binding.effectiveThresholdPercent).toBe(-10.5);
    expect(binding.excessPercent).toBe(3.5);
    expect(binding.passes).toBe(false);
    // чувствительность |−30 − 0| = 30 п.п./% → ceil(3.5 / 30) = 1 п.п.
    expect(binding.recommendedEquityShare).toBe(49);
  });

  it("просадка −9% при стопе −12.5 → связка выполняется, обрезки нет", () => {
    const binding = evaluateStopBinding(
      [result(scenario("Кризис", -30, 0), -9)],
      allocation,
      -12.5,
    );
    expect(binding.excessPercent).toBe(0);
    expect(binding.passes).toBe(true);
    expect(binding.recommendedEquityShare).toBe(allocation.index_equities);
  });
});

describe("analyzeYieldCeiling — плечо ×1.4", () => {
  it("потолок и плечо считаются на μ(H), а не на спотах", () => {
    const ceiling = analyzeYieldCeiling(-15, 20, -14, mu);
    expect(ceiling.honestCeilingGrossPercent).toBeCloseTo(13.60, 2);
    expect(ceiling.leverageGrossPercent).toBeCloseTo(13.6, 1);
    expect(ceiling.leverageWorstStressPercent).toBeCloseTo(-19.6, 1);
    expect(ceiling.isContradictingStop).toBe(true);
  });
});

const ofzOnly: Allocation = {
  money_market: 0,
  ofz_pd_ladder: 100,
  corporate_bonds: 0,
  replacement_bonds: 0,
  gold: 0,
  index_equities: 0,
  bank_deposits: 0,
};

describe("calcAdvisorTax — шкала 2027 (363-ФЗ)", () => {
  it("50 млн в ОФЗ (15,605%): база 7,8025 млн, НДФЛ 1 206 450 (18% свыше 5 млн)", () => {
    const tax = calcAdvisorTax(ofzOnly, 50_000_000, 16, mu);
    expect(tax.grossIncomeRub).toBe(7_802_500);
    expect(tax.taxableBaseRub).toBe(7_802_500);
    expect(tax.taxAmountRub).toBe(1_206_450);
    expect(tax.effectiveRatePercent).toBe(15.46);
    expect(tax.netYieldPercent).toBe(13.19);
  });

  it("10 млн в ОФЗ: база ниже 2,4 млн — ставка 13%", () => {
    const tax = calcAdvisorTax(ofzOnly, 10_000_000, 16, mu);
    expect(tax.taxableBaseRub).toBe(1_560_500);
    expect(tax.taxAmountRub).toBe(202_865);
  });

  it("версия правил фиксирует переход на 2027", () => {
    const tax = calcAdvisorTax(ofzOnly, 10_000_000, 16, mu);
    expect(tax.taxRulesVersionRu).toContain("2027");
    expect(tax.taxRulesVersionRu).toContain("363-ФЗ");
  });
});

const weightsOf = (shares: Allocation): Weights => {
  const result = {} as Weights;
  for (const id of ASSET_ORDER) result[id] = (shares[id] ?? 0) / 100;
  return result;
};

const only = (id: AssetClassId, value: number): Allocation => {
  const result = {} as Allocation;
  for (const key of ASSET_ORDER) result[key] = key === id ? value : 0;
  return result;
};

// Профиль по умолчанию владельца (04.12.2026): 20 млн на ИИС-3, изъятий нет, подушка 6 млн.
const profile: RiskProfileInput = {
  capitalRub: 20_000_000,
  externalCushionRub: 6_000_000,
  horizonYears: DEFAULT_MU_INPUTS.horizonYears,
  annualNetWithdrawalRub: 0,
  preserveMode: "real",
  expectedInflation: DEFAULT_MU_INPUTS.piRub,
  effectiveTaxRate: DEFAULT_MU_INPUTS.taxRate,
  feeDrag: 0.003,
  dTolerance: 0.15,
  dBuffer: 0.02,
  asOfDate: "2026-12-04",
  maxDurationYears: 4,
  maxFxShare: 0.3,
  maxSingleFactorCvarShare: 0.45,
  maxEquityCvarShare: 0.35,
};

describe("инвариант «витрина = движок» (TD-28)", () => {
  it("weightedYieldNet плана равен μ_net^T w и G2 из runGates", () => {
    const summary = calcPortfolioSummary(PLAN_V2_SHARES, 25_000_000, mu);
    const w = weightsOf(PLAN_V2_SHARES);
    const muVector = muNetVector(mu);
    const expected = ASSET_ORDER.reduce(
      (sum, id, i) => sum + (w[id] ?? 0) * (muVector[i] ?? 0),
      0,
    );
    expect(Math.abs(summary.weightedYieldNet / 100 - expected)).toBeLessThan(1e-12);

    const gates = runGates({ mode: "express", weights: w, profile, keyRatePercent: 14 });
    const g2 = gates.report.gates.find((gate) => gate.id === "G2");
    expect(g2?.actualRu).toBe(`μ_net = ${summary.weightedYieldNet.toFixed(2)} %`);
  });

  it("аудит коридора: план v2 внутри [8; 17.5] %, 100 % золота — вне", () => {
    const plan = calcPortfolioSummary(PLAN_V2_SHARES, 25_000_000, mu);
    expect(plan.weightedYieldGross).toBeGreaterThanOrEqual(8);
    expect(plan.weightedYieldGross).toBeLessThanOrEqual(17.5);
    expect(auditAllocation(plan, 25_000_000).isYieldWithinBounds).toBe(true);

    const goldOnly = calcPortfolioSummary(only("gold", 100), 25_000_000, mu);
    expect(auditAllocation(goldOnly, 25_000_000).isYieldWithinBounds).toBe(false);
  });

  it("смена ключевой ставки двигает ФДМ и акции, а не только спот-подпись", () => {
    const high = buildExpectedReturns(muInputsFor({ horizonYears: 4, piRub: 0.06, keyRatePercent: 21 }));
    const low = buildExpectedReturns(muInputsFor({ horizonYears: 4, piRub: 0.06, keyRatePercent: 10 }));
    expect(high.money_market.muGross).toBeGreaterThan(low.money_market.muGross);
    expect(high.index_equities.muGross).toBeGreaterThan(low.index_equities.muGross);
  });
});

describe("TD-28: вклады и сравнение с ОФЗ на μ(H)", () => {
  const depositsOnly = (): Allocation => {
    const result = {} as Allocation;
    for (const id of ASSET_ORDER) result[id] = id === "bank_deposits" ? 100 : 0;
    return result;
  };

  it("grossIncome по μ вкладов (11,31 %), а не по споту 14,1 %", () => {
    expect(mu.bank_deposits.muGross).toBeCloseTo(0.11310, 4);
    const tax = calcAdvisorTax(depositsOnly(), 25_000_000, 16, mu);
    expect(tax.grossIncomeRub).toBe(Math.round(25_000_000 * mu.bank_deposits.muGross));
    expect(tax.grossIncomeRub).toBeLessThan(Math.round(25_000_000 * 0.141));
    expect(tax.depositExemptionRub).toBe(160_000);
    expect(tax.taxableBaseRub).toBe(tax.grossIncomeRub - 160_000);
  });

  it("compareDepositsVsBonds на μ: 9,92 % против 13,58 % чистыми", () => {
    const cmp = compareDepositsVsBonds(depositsOnly(), 25_000_000, 16, mu);
    expect(cmp.netDepositYieldPercent).toBeCloseTo(9.92, 2);
    expect(cmp.netBondYieldPercent).toBeCloseTo(13.58, 2);
    expect(cmp.bondAdvantageBps).toBe(365);
  });
});

describe("TD-28: инвариант «витрина = движок» при КС ≠ 14 %", () => {
  it("КС 21 %: weightedYieldNet = G2 и выше, чем при 14 %", () => {
    const mu21 = buildExpectedReturns(muInputsFor({
      horizonYears: DEFAULT_MU_INPUTS.horizonYears,
      piRub: DEFAULT_MU_INPUTS.piRub,
      keyRatePercent: 21,
    }));
    const summary21 = calcPortfolioSummary(PLAN_V2_SHARES, 25_000_000, mu21);
    const gates21 = runGates({ mode: "express", weights: weightsOf(PLAN_V2_SHARES), profile, keyRatePercent: 21 });
    const g2 = gates21.report.gates.find((gate) => gate.id === "G2");
    expect(g2?.actualRu).toBe(`μ_net = ${summary21.weightedYieldNet.toFixed(2)} %`);

    const summary14 = calcPortfolioSummary(PLAN_V2_SHARES, 25_000_000, mu);
    expect(summary21.weightedYieldNet).toBeGreaterThan(summary14.weightedYieldNet);
    expect(summary21.weightedYieldNet).toBeCloseTo(12.3253, 3);
  });
});
