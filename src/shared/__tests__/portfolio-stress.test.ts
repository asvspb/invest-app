import { describe, expect, it } from "vitest";
import { ASSET_ORDER, PLAN_V2_SHARES } from "@shared/advisor-portfolio";
import type { Allocation } from "@shared/advisor-types";
import {
  CLASS_CORRELATIONS,
  HISTORICAL_EPISODES,
  MARKET_INDICES,
  WEIGHT_BOUNDS,
  ASSET_PARAMS,
  extractMarketSigma,
} from "@shared/portfolio-presets";
import { covarianceFromCorrelation, dot } from "@shared/portfolio-matrix";
import {
  BOOTSTRAP_SEED,
  GATE_DISCLAIMER_RU,
  computeReverseStress,
  evalHistoricalDrawdown,
  evaluateGates,
  maxDrawdown,
  portfolioReturnSeries,
  runBlockBootstrap,
  runCalibratedStress,
  type GateInputs,
} from "@shared/portfolio-stress";
import { choleskySolve } from "@shared/portfolio-matrix";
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

describe("portfolio-stress: contour 1 (historical)", () => {
  it("keeps plan v2.4 within D_test on the real 2008/2014/2022 episodes", () => {
    const result = evalHistoricalDrawdown(plan);
    expect(result.worstMdd).toBeLessThan(0.0691);
    expect(result.byEpisode).toHaveLength(3);
  });

  it("keeps the conservative no-equity portfolio inside D_test", () => {
    const result = evalHistoricalDrawdown(conservative);
    expect(result.worstMdd).toBeLessThan(0.105);
  });

  it("applies the one-off proxy haircut to the replacement sleeve at the drawdown peak", () => {
    const series = portfolioReturnSeries(conservative, HISTORICAL_EPISODES[0]!, 0.35);
    const shifted = portfolioReturnSeries(conservative, HISTORICAL_EPISODES[0]!, 0);
    let diffSum = 0;
    for (let i = 0; i < series.length; i += 1) diffSum += (series[i] ?? 0) - (shifted[i] ?? 0);
    expect(diffSum).toBeCloseTo(-0.05 * 0.35, 10);
    expect(maxDrawdown(series)).toBeGreaterThan(maxDrawdown(shifted));
  });

  it("computes peak-hit historical drawdowns for PLAN_V2 (v2.8) across 2022, 2008, 2014", () => {
    const res = evalHistoricalDrawdown(plan, HISTORICAL_EPISODES, [0.35]);
    const mdd = (id: string) => res.byEpisode.find((e) => e.id === id)?.worstMdd ?? 0;
    expect(mdd("2022")).toBeCloseTo(0.0673, 3);
    expect(mdd("2008")).toBeCloseTo(0.0545, 3);
    expect(mdd("2014")).toBeCloseTo(0.0357, 3);
  });
});

describe("portfolio-stress: contour 2 (block bootstrap)", () => {
  it("is bit-for-bit deterministic for a fixed seed", () => {
    const series = portfolioReturnSeries(plan, HISTORICAL_EPISODES[0]!);
    const first = runBlockBootstrap(series, 0.125, { paths: 200, horizonYears: 5, seed: BOOTSTRAP_SEED });
    const second = runBlockBootstrap(series, 0.125, { paths: 200, horizonYears: 5, seed: BOOTSTRAP_SEED });
    expect(first.probExceedStop).toBe(second.probExceedStop);
    expect(first.cvar95Mdd).toBe(second.cvar95Mdd);
    expect(first.seed).toBe(BOOTSTRAP_SEED);
  });

  it("runs 1 000 express paths within the response budget", () => {
    const series = portfolioReturnSeries(plan, HISTORICAL_EPISODES[0]!);
    const startedAt = Date.now();
    const result = runBlockBootstrap(series, 0.125, { mode: "express", paths: 1000 });
    expect(result.mode).toBe("express");
    expect(result.probExceedStop).toBeGreaterThanOrEqual(0);
    expect(result.probExceedStop).toBeLessThanOrEqual(1);
    expect(Date.now() - startedAt).toBeLessThan(4000);
  });
});

describe("portfolio-stress: contour 3 (synthetic shocks)", () => {
  it("prices the +300 bp rate shock with zero deposit duration, convexity in years², and rubRateBeta", () => {
    const allDeposits = ZERO_WEIGHTS();
    allDeposits.bank_deposits = 1;
    expect(runCalibratedStress(allDeposits).scenarios.find((s) => s.id === "rate_plus_300")?.loss).toBe(0);
    expect(ASSET_PARAMS.bank_deposits.durationYears).toBe(0);

    const allOfz = ZERO_WEIGHTS();
    allOfz.ofz_pd_ladder = 1;
    expect(runCalibratedStress(allOfz).scenarios.find((s) => s.id === "rate_plus_300")?.loss).toBeCloseTo(0.0876, 4);

    const allRepl = ZERO_WEIGHTS();
    allRepl.replacement_bonds = 1;
    expect(runCalibratedStress(allRepl).scenarios.find((s) => s.id === "rate_plus_300")?.loss).toBeCloseTo(0.022219, 4);

    const result = runCalibratedStress(plan);
    const rate = result.scenarios.find((s) => s.id === "rate_plus_300");
    expect(rate?.loss).toBeCloseTo(0.0328, 4);
    expect(result.scenarios.find((s) => s.id === "correlation_crisis")?.loss).toBeCloseTo(0.051, 4);
    expect(result.worstLoss).toBeCloseTo(0.051, 4);
  });
});

describe("portfolio-stress: девальвационный хедж в реальной базе (§2.1)", () => {
  const lossOf = (weights: Weights, id: string): number =>
    runCalibratedStress(weights).scenarios.find((s) => s.id === id)?.loss ?? Number.NaN;

  it("PLAN_V2 (v2.8) теряет при девальвации 4.20 %; worst 5.10 % (correlation_crisis)", () => {
    expect(lossOf(plan, "inflation_devaluation")).toBeCloseTo(0.042, 4);
    expect(runCalibratedStress(plan).worstLoss).toBeCloseTo(0.051, 4);
  });

  it("100 % ОФЗ теряет 6.00 %, хедж PLAN_V2 (v2.8) гасит 1.80 п.п.", () => {
    const allOfz = ZERO_WEIGHTS();
    allOfz.ofz_pd_ladder = 1;
    const ofzLoss = lossOf(allOfz, "inflation_devaluation");
    expect(ofzLoss).toBeCloseTo(0.06, 4);
    expect(ofzLoss - lossOf(plan, "inflation_devaluation")).toBeCloseTo(0.018, 4);
  });

  it("100 % ЗО даёт прибыль хеджа −10 %, портфельный worstLoss не отрицателен", () => {
    const allReplacement = ZERO_WEIGHTS();
    allReplacement.replacement_bonds = 1;
    const result = runCalibratedStress(allReplacement);
    expect(lossOf(allReplacement, "inflation_devaluation")).toBeCloseTo(-0.1, 6);
    expect(result.worstLoss).toBeGreaterThanOrEqual(0);
  });

  it("сценарий реинвестирования не затронут снятием per-class клампа", () => {
    const result = runCalibratedStress(plan);
    const reinv = result.scenarios.find((s) => s.id === "reinvestment_minus_400");
    expect(reinv?.loss).toBeCloseTo(0.5 * 0.04 + 0.2 * 0.02, 6); // ФДМ 50 % / ОФЗ 20 % (v2.8)
  });
});

describe("portfolio-stress: contour 4 (reverse stress)", () => {
  const dStop = 0.125;
  const reverse = computeReverseStress(plan, muVector, sigma, dStop);
  const w = ASSET_ORDER.map((id) => plan[id] ?? 0);
  const shock = ASSET_ORDER.map((id) => reverse.shockVector[id] ?? 0);

  it("satisfies the algebraic identity −wᵀr* = D_stop", () => {
    expect(-dot(w, shock)).toBeCloseTo(dStop, 6);
  });

  it("matches the direct Mahalanobis form via Cholesky solve on the market block", () => {
    const shockMarket = MARKET_INDICES.map((i) => shock[i] ?? 0);
    const muMarket = MARKET_INDICES.map((i) => muVector[i] ?? 0);
    const deviation = shockMarket.map((value, i) => value - (muMarket[i] ?? 0));
    const solved = choleskySolve(extractMarketSigma(sigma), deviation);
    expect(reverse.mahalanobisDistance).toBeCloseTo(Math.sqrt(dot(deviation, solved)), 5);
    expect(reverse.passesDistanceGate).toBe(reverse.mahalanobisDistance >= 2.5);
  });

  it("returns infinite distance for a degenerate (zero) covariance", () => {
    const zero = ASSET_ORDER.map(() => ASSET_ORDER.map(() => 0));
    const result = computeReverseStress(plan, muVector, zero, dStop);
    expect(result.mahalanobisDistance).toBe(Number.POSITIVE_INFINITY);
    expect(result.passesDistanceGate).toBe(true);
  });
});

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
