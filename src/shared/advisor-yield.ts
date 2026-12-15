/**
 * @fileoverview Дисциплина целевой доходности (§6 методики v4).
 * Портировано из finGuard/useYieldCeiling с исправлением: потолок не зашит
 * константой 15.7%, а ВЫЧИСЛЯЕТСЯ оптимизатором max-yield под текущий стоп.
 * Pure functions — no DOM.
 */

import type { ReframingResult, YieldCeilingResult } from "./advisor-types";
import { ASSET_ORDER, optimizeMaxYield, type MaxYieldOptions } from "./advisor-portfolio";
import type { MuByClass } from "./portfolio-mu";
import { STOP_BUFFER_PERCENT, runStressTests } from "./advisor-stress";

/** Плечо по умолчанию: 1.4× портфель, 0.4× долг под ставку фондирования. */
export const DEFAULT_LEVERAGE_RATIO = 1.4;
export const DEFAULT_FUNDING_PERCENT = 13.5;

/** Средневзвешенная брутто-доходность по μ(H), % годовых. */
function weightedYieldGross(
  allocationShare: ReturnType<typeof optimizeMaxYield>,
  mu: MuByClass,
): number {
  let sum = 0;
  for (const id of ASSET_ORDER) sum += (allocationShare[id] ?? 0) * mu[id].muGross;
  return Number(sum.toFixed(2));
}

/**
 * Честный потолок: доходность портфеля max-yield, проходящего стоп-связку.
 * Плечо: 1.4 × потолок − 0.4 × ставка фондирования, но просадка ×1.4 (§6 п.2).
 */
export function analyzeYieldCeiling(
  stopPercent: number,
  requestedYieldPercent: number,
  unleveredWorstStressPercent: number,
  mu: MuByClass,
  options?: number | MaxYieldOptions,
): YieldCeilingResult {
  const ceilingAllocation = optimizeMaxYield(stopPercent, mu, 0, options);
  const honestCeilingGrossPercent = weightedYieldGross(ceilingAllocation, mu);

  const leverageGrossPercent = Number(
    (
      DEFAULT_LEVERAGE_RATIO * honestCeilingGrossPercent
      - (DEFAULT_LEVERAGE_RATIO - 1) * DEFAULT_FUNDING_PERCENT
    ).toFixed(1),
  );
  const leverageWorstStressPercent = Number(
    (unleveredWorstStressPercent * DEFAULT_LEVERAGE_RATIO).toFixed(1),
  );
  // Плечо пробивает стоп только если его худшая просадка ниже порога |стоп| − буфер.
  const thresholdPercent = -(Math.max(0, Math.abs(stopPercent) - STOP_BUFFER_PERCENT));
  const leverageBreachesStop = leverageWorstStressPercent < thresholdPercent;

  return {
    honestCeilingGrossPercent,
    requestedYieldPercent,
    isContradictingStop: requestedYieldPercent > honestCeilingGrossPercent,
    leverageGrossPercent,
    leverageFundingPercent: DEFAULT_FUNDING_PERCENT,
    leverageWorstStressPercent,
    leverageBreachesStop,
  };
}

/** Худшая просадка базового (без плеча) портфеля — вход для плеча. */
export function unleveredWorstStress(
  allocation: ReturnType<typeof optimizeMaxYield>,
  stopPercent: number,
): number {
  const results = runStressTests(allocation, 1, stopPercent);
  return results.reduce((worst, r) => Math.min(worst, r.drawdownPercent), 0);
}

/**
 * Рефрейминг от ставки к сумме (§6 п.4): цель «N млн к горизонту» достигается
 * пополнениями без роста риска. Аннуитет: взнос t растаёт до конца горизонта.
 */
export function analyzeReframing(
  capitalRub: number,
  targetCapitalRub: number,
  netRatePercent: number,
  horizonYears: number,
): ReframingResult {
  const rate = netRatePercent / 100;
  const yieldOnlyCapitalRub = Math.round(
    capitalRub * Math.pow(1 + rate, horizonYears),
  );
  const deficitRub = Math.max(0, targetCapitalRub - yieldOnlyCapitalRub);

  let annuitySum = 0;
  for (let t = 1; t <= horizonYears; t++) {
    annuitySum += Math.pow(1 + rate, horizonYears - t);
  }
  const requiredAnnualContributionRub =
    annuitySum > 0 ? Math.round(deficitRub / annuitySum) : 0;

  return {
    targetCapitalRub,
    yieldOnlyCapitalRub,
    deficitRub: Math.round(deficitRub),
    requiredAnnualContributionRub,
  };
}
