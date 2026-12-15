import { describe, expect, it } from "vitest";
import { ASSET_ORDER } from "@shared/advisor-portfolio";
import { isPositiveDefinite } from "@shared/portfolio-matrix";
import {
  embedMarketSigma,
  extractMarketSigma,
  MARKET_INDICES,
  WEIGHT_BOUNDS,
  boundsVectors,
} from "@shared/portfolio-presets";
import {
  buildStressCovariance,
  computeCovarianceSet,
  ledoitWolfShrinkage,
} from "@shared/portfolio-stats";
import { solveErc } from "@shared/portfolio-erc";
import { solveHrp } from "@shared/portfolio-optimizer";
import { computeReverseStress } from "@shared/portfolio-stress";
import type { Weights } from "@shared/portfolio-types";

const marketOrder = ASSET_ORDER.filter((id) => id !== "bank_deposits");

const marketRows = (days = 120): number[][] => Array.from({ length: days }, (_, t) => (
  ASSET_ORDER.map((_, j) => {
    const m = j === ASSET_ORDER.indexOf("bank_deposits") ? 0 : j;
    return 0.003 * Math.sin((t + 1) * (m + 1) * 0.11) + 0.001 * m;
  })
));

const weightsOf = (shares: Partial<Record<string, number>>): Weights => {
  const weights = {} as Weights;
  for (const id of ASSET_ORDER) weights[id] = shares[id] ?? 0;
  return weights;
};

describe("Батч 2 §2A.1: банковские вклады исключены из Σ и рыночной дюрации", () => {
  it("6×6 рыночный блок Ledoit–Wolf и stress невырожден, строка вкладов нулевая", () => {
    const rows = marketRows();
    const lw = ledoitWolfShrinkage(rows);
    expect(lw.ledoitWolf.length).toBe(7);
    expect(lw.ledoitWolf[6]?.every((value) => value === 0)).toBe(true);
    expect(isPositiveDefinite(extractMarketSigma(lw.ledoitWolf))).toBe(true);
    expect(isPositiveDefinite(extractMarketSigma(embedMarketSigma(extractMarketSigma(lw.sample))))).toBe(true);

    const cov = computeCovarianceSet(rows, { parametricLift: 0.3, parametricVolMultiplier: 1.5 });
    expect(isPositiveDefinite(extractMarketSigma(cov.ledoitWolf))).toBe(true);
    expect(isPositiveDefinite(extractMarketSigma(cov.stress))).toBe(true);
    expect(cov.stress[6]?.every((value) => value === 0)).toBe(true);
  });

  it("solveErc и solveHrp выдают bank_deposits = 0 и Σ рыночных весов = 1", () => {
    const cov = computeCovarianceSet(marketRows(), {
      parametricLift: 0.3, parametricVolMultiplier: 1.5,
    });
    const bounds = boundsVectors();
    for (const weights of [
      solveErc(cov.stress, undefined, bounds),
      solveHrp(cov.stress, bounds),
    ]) {
      expect(weights.bank_deposits).toBe(0);
      const marketSum = MARKET_INDICES.reduce((sum, index) => sum + (weights[ASSET_ORDER[index]!] ?? 0), 0);
      expect(marketSum).toBeCloseTo(1, 8);
      for (const id of marketOrder) {
        expect(weights[id]).toBeGreaterThanOrEqual(0);
        expect(weights[id]).toBeLessThanOrEqual(WEIGHT_BOUNDS[id].high + 1e-6);
      }
    }
  });

  it("computeReverseStress считает расстояние по 6×6 блоку и бесконечен для вкладов", () => {
    const cov = computeCovarianceSet(marketRows(), {
      parametricLift: 0.3, parametricVolMultiplier: 1.5,
    });
    const marketWeights = weightsOf({
      money_market: 0.5, ofz_pd_ladder: 0.2, corporate_bonds: 0.2,
      replacement_bonds: 0.05, gold: 0.05,
    });
    const reverse = computeReverseStress(
      marketWeights,
      ASSET_ORDER.map(() => 0.08),
      cov.stress,
      0.1,
    );
    expect(Number.isFinite(reverse.mahalanobisDistance)).toBe(true);
    expect(reverse.shockVector.bank_deposits).toBe(0);

    const depositOnly = weightsOf({ bank_deposits: 1 });
    const depositReverse = computeReverseStress(
      depositOnly, ASSET_ORDER.map(() => 0.08), cov.stress, 0.1,
    );
    expect(depositReverse.mahalanobisDistance).toBe(Number.POSITIVE_INFINITY);
  });

  it("stress-ковариация на 6×6 не падает на эмпирическом режиме без crisis-конфига", () => {
    const rows = marketRows(400).map((row, t) => row.map((value, j) => (
      j === 5 ? value + (t < 60 ? -0.03 : 0.001) : value + (t < 60 ? -0.01 : 0)
    )));
    const lw = ledoitWolfShrinkage(rows);
    const stress = buildStressCovariance(lw.ledoitWolf, rows);
    expect(stress.mode).toBe("empirical");
    expect(isPositiveDefinite(extractMarketSigma(stress.stress))).toBe(true);
  });
});
