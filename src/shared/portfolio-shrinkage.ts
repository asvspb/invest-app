/**
 * @fileoverview Covariance shrinkage and stress covariance.
 * Ledoit–Wolf shrinks toward a constant-correlation target; the stress matrix
 * is empirical on crisis days, with an explicit parametric fallback.
 */

import type { AssetClassId } from "./advisor-types";
import {
  TRADING_DAYS_PER_YEAR,
  correlationFromCovariance,
  covarianceFromCorrelation,
  quantile,
  regularize,
  sampleCovariance,
  symmetrize,
  type Matrix,
} from "./portfolio-matrix";
import {
  MARKET_ASSET_ORDER,
  embedMarketSigma,
  extractMarketSigma,
  projectMarketRows,
} from "./portfolio-presets";
import type {
  ShrinkageResult,
  StressCovarianceConfig,
  StressCovarianceResult,
} from "./portfolio-types";

const CRISIS_DAYS_MIN = 30;
const ROLLING_VOL_WINDOW = 63;
const CASH_IDS: AssetClassId[] = ["money_market", "bank_deposits"];
const MAX_CORRELATION = 0.95;

/** Ledoit–Wolf (2004) shrinkage on the 6×6 market block, embedded into 7×7. */
export function ledoitWolfShrinkage(returnsMatrix: number[][]): ShrinkageResult {
  const marketRows = projectMarketRows(returnsMatrix);
  const sample = sampleCovariance(marketRows, TRADING_DAYS_PER_YEAR);
  const t = marketRows.length;
  const n = sample.covariance.length;
  if (t < 2 || n < 2) {
    return {
      sample: embedMarketSigma(sample.covariance),
      ledoitWolf: embedMarketSigma(sample.covariance),
      shrinkageDelta: 0,
    };
  }

  const daily = sampleCovariance(marketRows, 1);
  const s = daily.covariance;
  const means = daily.means;
  const vols = s.map((row, i) => Math.sqrt(Math.max(0, row[i] ?? 0)));
  const correlations = correlationFromCovariance(s);

  let offDiagonalSum = 0;
  let offDiagonalCount = 0;
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      offDiagonalSum += correlations[i]?.[j] ?? 0;
      offDiagonalCount += 1;
    }
  }
  const rBar = offDiagonalCount > 0 ? offDiagonalSum / offDiagonalCount : 0;
  const lowerBound = n > 1 ? -1 / (n - 1) + 1e-6 : 0;
  const targetRho = Math.max(lowerBound, Math.min(MAX_CORRELATION, rBar));

  const target = s.map((row, i) => row.map((_, j) => (
    i === j ? (s[i]?.[i] ?? 0)
      : targetRho * (vols[i] ?? 0) * (vols[j] ?? 0)
  )));

  let pi = 0;
  const piDiagonal = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < n; j += 1) {
      let sum = 0;
      for (const row of marketRows) {
        const product = ((row[i] ?? 0) - (means[i] ?? 0))
          * ((row[j] ?? 0) - (means[j] ?? 0));
        sum += Math.pow(product - (s[i]?.[j] ?? 0), 2);
      }
      const average = sum / t;
      pi += average;
      if (i === j) piDiagonal[i] = average;
    }
  }

  let rho = 0;
  for (let i = 0; i < n; i += 1) {
    rho += piDiagonal[i] ?? 0;
    for (let j = 0; j < n; j += 1) {
      if (i === j) continue;
      const si = vols[i] ?? 0;
      const sj = vols[j] ?? 0;
      if (si <= 0 || sj <= 0) continue;
      const sii = s[i]?.[i] ?? 0;
      const sjj = s[j]?.[j] ?? 0;
      const sij = s[i]?.[j] ?? 0;
      let thetaII = 0;
      let thetaJJ = 0;
      for (const row of marketRows) {
        const xi = (row[i] ?? 0) - (means[i] ?? 0);
        const xj = (row[j] ?? 0) - (means[j] ?? 0);
        const centeredProduct = xi * xj - sij;
        thetaII += (xi * xi - sii) * centeredProduct;
        thetaJJ += (xj * xj - sjj) * centeredProduct;
      }
      rho += (targetRho / 2)
        * ((sj / si) * (thetaII / t) + (si / sj) * (thetaJJ / t));
    }
  }

  let gamma = 0;
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < n; j += 1) {
      gamma += Math.pow((target[i]?.[j] ?? 0) - (s[i]?.[j] ?? 0), 2);
    }
  }
  const delta = gamma > 0
    ? Math.max(0, Math.min(1, (pi - rho) / gamma / t))
    : 0;

  const lwDaily = s.map((row, i) => row.map((value, j) => (
    (1 - delta) * value + delta * (target[i]?.[j] ?? 0)
  )));
  const annualize = (matrix: Matrix): Matrix => matrix.map(
    (row) => row.map((value) => value * TRADING_DAYS_PER_YEAR),
  );
  return {
    sample: embedMarketSigma(sample.covariance),
    ledoitWolf: embedMarketSigma(symmetrize(annualize(lwDaily))),
    shrinkageDelta: delta,
  };
}

function rollingVolatility95(rows: number[][], column: number): number {
  if (rows.length < ROLLING_VOL_WINDOW) return 0;
  const values: number[] = [];
  for (let end = ROLLING_VOL_WINDOW - 1; end < rows.length; end += 1) {
    const start = end - ROLLING_VOL_WINDOW + 1;
    let mean = 0;
    for (let t = start; t <= end; t += 1) mean += rows[t]?.[column] ?? 0;
    mean /= ROLLING_VOL_WINDOW;
    let variance = 0;
    for (let t = start; t <= end; t += 1) {
      variance += Math.pow((rows[t]?.[column] ?? 0) - mean, 2);
    }
    values.push(Math.sqrt(
      variance / (ROLLING_VOL_WINDOW - 1) * TRADING_DAYS_PER_YEAR,
    ));
  }
  values.sort((a, b) => a - b);
  return quantile(values, 0.95);
}

function isCash(id: AssetClassId): boolean {
  return CASH_IDS.includes(id);
}

/**
 * Empirical stress covariance on crisis days (market loss ≥ VaR 90 %) with
 * 95th-percentile 63-day volatility scaling. If fewer than 30 crisis days,
 * an explicit parametric fallback is required.
 */
export function buildStressCovariance(
  sigmaLw: Matrix,
  returnsMatrix: number[][],
  config?: StressCovarianceConfig,
): StressCovarianceResult {
  const marketRows = projectMarketRows(returnsMatrix);
  const marketEguityColumn = MARKET_ASSET_ORDER.indexOf("index_equities");
  const marketOfzColumn = MARKET_ASSET_ORDER.indexOf("ofz_pd_ladder");
  const equityLosses = marketRows.map((row) => -(row[marketEguityColumn] ?? 0));
  const ofzLosses = marketRows.map((row) => -(row[marketOfzColumn] ?? 0));
  const equityVar90 = quantile([...equityLosses].sort((a, b) => a - b), 0.9);
  const ofzVar90 = quantile([...ofzLosses].sort((a, b) => a - b), 0.9);
  const crisisRows = marketRows.filter((_, index) => (
    (equityLosses[index] ?? 0) >= equityVar90
    || (ofzLosses[index] ?? 0) >= ofzVar90
  ));

  if (crisisRows.length >= CRISIS_DAYS_MIN) {
    const crisis = sampleCovariance(crisisRows, 1).covariance;
    const correlations = correlationFromCovariance(crisis);
    const vols = MARKET_ASSET_ORDER.map((_, column) => {
      const p95 = rollingVolatility95(marketRows, column);
      return p95 > 0 ? p95 : Math.sqrt(Math.max(0, crisis[column]?.[column] ?? 0)
        * TRADING_DAYS_PER_YEAR);
    });
    return {
      stress: embedMarketSigma(regularize(covarianceFromCorrelation(correlations, vols))),
      mode: "empirical",
      crisisDays: crisisRows.length,
    };
  }

  if (!config) {
    throw new Error(
      "buildStressCovariance: fewer than 30 crisis days; "
      + "parametricLift and parametricVolMultiplier are required",
    );
  }

  const lift = Math.max(0, Math.min(1, config.parametricLift));
  const multiplier = Math.max(1, config.parametricVolMultiplier);
  const sigmaMarket = extractMarketSigma(sigmaLw);
  const correlations = correlationFromCovariance(sigmaMarket);
  const vols = MARKET_ASSET_ORDER.map((id, index) => {
    const base = Math.sqrt(Math.max(0, sigmaMarket[index]?.[index] ?? 0));
    return isCash(id) ? base : base * multiplier;
  });

  for (let i = 0; i < MARKET_ASSET_ORDER.length; i += 1) {
    for (let j = i + 1; j < MARKET_ASSET_ORDER.length; j += 1) {
      if (isCash(MARKET_ASSET_ORDER[i]!) || isCash(MARKET_ASSET_ORDER[j]!)) continue;
      const base = correlations[i]?.[j] ?? 0;
      const lifted = Math.min(MAX_CORRELATION, base + lift * (1 - base));
      correlations[i]![j] = lifted;
      correlations[j]![i] = lifted;
    }
  }

  return {
    stress: embedMarketSigma(regularize(covarianceFromCorrelation(correlations, vols))),
    mode: "parametric_fallback",
    crisisDays: crisisRows.length,
  };
}
