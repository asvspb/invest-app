import { describe, expect, it } from "vitest";
import { evaluateStopBinding } from "@shared/advisor-stress";
import { analyzeYieldCeiling } from "@shared/advisor-yield";
import { calcAdvisorTax } from "@shared/advisor-tax";
import type {
  Allocation,
  AssetClassId,
  StressScenario,
  StressScenarioResult,
} from "@shared/advisor-types";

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
  it("усиливает худшую просадку в 1.4 раза", () => {
    const ceiling = analyzeYieldCeiling(-12.5, 20, -14);
    expect(ceiling.leverageWorstStressPercent).toBeCloseTo(-19.6, 1);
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
  it("50 млн в ОФЗ (15,5%): база 7,75 млн, НДФЛ 1 197 000 (18% свыше 5 млн)", () => {
    const tax = calcAdvisorTax(ofzOnly, 50_000_000, 16);
    expect(tax.grossIncomeRub).toBe(7_750_000);
    expect(tax.taxableBaseRub).toBe(7_750_000);
    expect(tax.taxAmountRub).toBe(1_197_000);
    expect(tax.effectiveRatePercent).toBe(15.45);
    expect(tax.netYieldPercent).toBe(13.11);
  });

  it("10 млн в ОФЗ: база ниже 2,4 млн — ставка 13%", () => {
    const tax = calcAdvisorTax(ofzOnly, 10_000_000, 16);
    expect(tax.taxableBaseRub).toBe(1_550_000);
    expect(tax.taxAmountRub).toBe(201_500);
  });

  it("версия правил фиксирует переход на 2027", () => {
    const tax = calcAdvisorTax(ofzOnly, 10_000_000, 16);
    expect(tax.taxRulesVersionRu).toContain("2027");
    expect(tax.taxRulesVersionRu).toContain("363-ФЗ");
  });
});
