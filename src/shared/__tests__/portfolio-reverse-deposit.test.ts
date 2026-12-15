import { expect, it, describe } from "vitest";
import { ASSET_ORDER, PLAN_V2_SHARES } from "@shared/advisor-portfolio";
import { covarianceFromCorrelation } from "@shared/portfolio-matrix";
import { CLASS_CORRELATIONS, ASSET_PARAMS } from "@shared/portfolio-presets";
import { computeReverseStress } from "@shared/portfolio-stress";
import type { Weights } from "@shared/portfolio-types";

const plan: Weights = Object.fromEntries(
  ASSET_ORDER.map((id) => [id, (PLAN_V2_SHARES[id] ?? 0) / 100]),
) as Weights;
const muVector = ASSET_ORDER.map((id) => ASSET_PARAMS[id].muNet);
const vols = ASSET_ORDER.map((id) => ASSET_PARAMS[id].annualVol);
const sigma = covarianceFromCorrelation(CLASS_CORRELATIONS, vols);
const dStop = 0.125;

describe("portfolio-stress: reverse stress with deposits (FIX#3)", () => {
  it("детерминированный доход вкладов входит в числитель (deposit µ·w поднимает d_M)", () => {
    const depIndex = ASSET_ORDER.indexOf("bank_deposits");
    const withDeposit: Weights = { ...plan, bank_deposits: 0.3, money_market: (plan.money_market ?? 0) - 0.3 };
    const depMu = muVector.slice();
    depMu[depIndex] = 0.11;
    const without = computeReverseStress(plan, muVector.map((v, i) => (i === depIndex ? 0 : v)), sigma, dStop);
    const withD = computeReverseStress(withDeposit, depMu, sigma, dStop);
    // w_dep·µ_dep > 0, σ-строка вкладов нулевая → числитель больше, расстояние строго больше.
    expect(withD.mahalanobisDistance).toBeGreaterThan(without.mahalanobisDistance);
    expect(withD.shockVector.bank_deposits).toBe(0);
  });
});
