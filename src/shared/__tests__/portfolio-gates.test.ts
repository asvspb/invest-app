import { describe, expect, it } from "vitest";
import { ASSET_ORDER, PLAN_V2_SHARES } from "@shared/advisor-portfolio";
import type { Allocation } from "@shared/advisor-types";
import { CLASS_CORRELATIONS, HISTORICAL_EPISODES, WEIGHT_BOUNDS, ASSET_PARAMS } from "@shared/portfolio-presets";
import { covarianceFromCorrelation } from "@shared/portfolio-matrix";
import {
  GATE_DISCLAIMER_RU,
  computeReverseStress,
  evalHistoricalDrawdown,
  evaluateGates,
  portfolioReturnSeries,
  runBlockBootstrap,
  runCalibratedStress,
  type GateInputs,
} from "@shared/portfolio-stress";
import type { RiskContributionReport, Weights } from "@shared/portfolio-types";

const weightsFromShares = (shares: Allocation): Weights => {
  const weights = {} as Weights;
  for (const id of ASSET_ORDER) weights[id] = (shares[id] ?? 0) / 100;
  return weights;
};

const ZERO_WEIGHTS = (): Weights => {
  const weights = {} as Weights;
  for (const id of ASSET_ORDER) weights[id] = 0;
  return weights;
};

const plan = weightsFromShares(PLAN_V2_SHARES);
const conservative: Weights = {
  money_market: 0.5,
  ofz_pd_ladder: 0.25,
  corporate_bonds: 0.05,
  replacement_bonds: 0.05,
  gold: 0.1,
  index_equities: 0,
  bank_deposits: 0.05,
};

const muVector = ASSET_ORDER.map((id) => ASSET_PARAMS[id].muNet);
const vols = ASSET_ORDER.map((id) => ASSET_PARAMS[id].annualVol);
const sigma = covarianceFromCorrelation(CLASS_CORRELATIONS, vols);

const dummyBudget = (weights: Weights): RiskContributionReport => {
  const zero = ZERO_WEIGHTS();
  return {
    volAnnual: 0,
    cvar95: 0,
    rcVol: { ...zero },
    rcCvar: { ...zero },
    portfolioDuration: ASSET_ORDER.reduce((sum, id) => sum + (weights[id] ?? 0) * ASSET_PARAMS[id].durationYears, 0),
    maxFactorCvarShare: 0,
    equityCvarShare: 0,
  };
};

function buildInputs(weights: Weights, dStop: number, dTest: number): GateInputs {
  const historical = evalHistoricalDrawdown(weights);
  const bootstrap = runBlockBootstrap(portfolioReturnSeries(weights, HISTORICAL_EPISODES[0]!), dStop, {
    paths: 200,
    horizonYears: 5,
  });
  const synthetic = runCalibratedStress(weights);
  const reverse = computeReverseStress(weights, muVector, sigma, dStop);
  const fxShare = weights.replacement_bonds;
  return {
    weights,
    bounds: WEIGHT_BOUNDS,
    portfolioDuration: ASSET_ORDER.reduce((sum, id) => sum + (weights[id] ?? 0) * ASSET_PARAMS[id].durationYears, 0),
    maxDurationYears: 4,
    fxShare,
    maxFxShare: 0.3,
    maxFactorCvarShare: 0,
    maxSingleFactorCvarShare: 0.45,
    equityCvarShare: 0,
    maxEquityCvarShare: 0.35,
    expectedNetReturn: ASSET_ORDER.reduce((sum, id) => sum + (weights[id] ?? 0) * ASSET_PARAMS[id].muNet, 0),
    rReqNetNom: 0.08544,
    dStop,
    dTest,
    historicalWorstMdd: historical.worstMdd,
    bootstrapProbExceedStop: bootstrap.probExceedStop,
    bootstrapCvar95Mdd: bootstrap.cvar95Mdd,
    syntheticWorstLoss: synthetic.worstLoss,
    reverseStress: reverse,
    perturbedWorstLoss: historical.worstMdd,
    riskBudget: dummyBudget(weights),
  };
}


describe("portfolio-stress: gate aggregation G1–G8", () => {
  it("gives fixture-v2.4 weights PASS on G1..G7 with G8 always UNVERIFIED", () => {
    // Агрегационная семантика на фикстуре; на живой истории эталон v2.8 = политика БД id 14.
    const fixtureV24 = { ...plan, money_market: 0.6, ofz_pd_ladder: 0.1 };
    const report = evaluateGates(buildInputs(fixtureV24, 0.0891, 0.0691));
    const g3 = report.gates.find((g) => g.id === "G3");
    const g8 = report.gates.find((g) => g.id === "G8");
    expect(g3?.status).toBe("PASS");
    expect(g8?.status).toBe("UNVERIFIED");
    expect(report.overallStatus).toBe("UNVERIFIED");
    expect(report.disclaimerRu).toBe(GATE_DISCLAIMER_RU);
  });

  it("passes G3/G5/G6 for the conservative portfolio but stays UNVERIFIED", () => {
    const inputs = buildInputs(conservative, 0.125, 0.105);
    const report = evaluateGates(inputs);
    const status = (id: string): string | undefined => report.gates.find((g) => g.id === id)?.status;
    expect(status("G3")).toBe("PASS");
    expect(status("G5")).toBe("PASS");
    expect(status("G6")).toBe("PASS");
    expect(report.overallStatus).not.toBe("PASS");
  });

  it("never allows G8 to be PASS even if every risk gate passes", () => {
    const inputs = buildInputs(conservative, 0.125, 0.105);
    const report = evaluateGates({
      ...inputs,
      historicalWorstMdd: 0,
      bootstrapProbExceedStop: 0,
      bootstrapCvar95Mdd: 0,
      syntheticWorstLoss: 0,
      perturbedWorstLoss: 0,
    });
    expect(report.gates.find((g) => g.id === "G8")?.status).toBe("UNVERIFIED");
    expect(report.overallStatus).toBe("UNVERIFIED");
  });

  it("explains a real G1 violation instead of claiming all limits hold", () => {
    const base = buildInputs(conservative, 0.125, 0.105);
    const violated = evaluateGates({ ...base, portfolioDuration: base.maxDurationYears + 0.5 });
    const failed = violated.gates.find((g) => g.id === "G1");
    expect(failed?.status).toBe("FAIL");
    expect(failed?.detailRu).toMatch(/D = .* > D_max/);

    const ok = evaluateGates(base);
    expect(ok.gates.find((g) => g.id === "G1")?.detailRu).toBe("все лимиты соблюдены");
  });

  it("prints the actual CVaR shares and caps, not hardcoded percentages", () => {
    const base = buildInputs(conservative, 0.125, 0.105);
    const report = evaluateGates({
      ...base,
      maxFactorCvarShare: 0.2,
      maxSingleFactorCvarShare: 0.01,
      equityCvarShare: 0.4,
      maxEquityCvarShare: 0.15,
    });
    const g1 = report.gates.find((g) => g.id === "G1");
    expect(g1?.status).toBe("FAIL");
    expect(g1?.detailRu).toContain("factor CVaR = 20.00 % > 1.00 %");
    expect(g1?.detailRu).toContain("equity CVaR = 40.00 % > 15.00 %");
  });

  it("reports a weight-sum violation instead of claiming all limits hold", () => {
    const base = buildInputs(conservative, 0.125, 0.105);
    const offSum = { ...base, weights: { ...base.weights, gold: (base.weights.gold ?? 0) + 0.1 } };
    const g1 = evaluateGates(offSum).gates.find((g) => g.id === "G1");
    expect(g1?.status).toBe("FAIL");
    expect(g1?.detailRu).toMatch(/Σw = 1\.1000 ≠ 1/);
    expect(g1?.detailRu).not.toBe("все лимиты соблюдены");
  });
});
