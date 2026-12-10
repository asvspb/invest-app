/**
 * @fileoverview Forward key-rate curve and semi-annual bond reinvestment model
 * for Advisor asset classes (OFZ-PD ladder and AAA-AA corporate basket).
 * Pure functions — no DOM, no circular imports.
 */

import type { AdvisorReinvestConfig } from "./advisor-types";

const MIN_SPAN_YEARS = 1e-6;
const COUPON_STEP_YEARS = 0.5;
const PERCENT_DIVISOR = 100;

export const OFZ_TARGET_SPREAD = 0.01;
export const CORP_TARGET_SPREAD = 0.015;

export const DEFAULT_ADVISOR_REINVEST: AdvisorReinvestConfig = {
  mode: "fdm_curve",
  yieldShiftPp: 0,
};

export const OFZ_LADDER_RUNGS: readonly { weight: number; maturityYears: number; couponRate: number }[] = [
  { weight: 0.5, maturityYears: 2.75, couponRate: 0.09 },
  { weight: 0.5, maturityYears: 4.65, couponRate: 0.069 },
];

export const CORP_BASKET_SPEC = {
  maturityYears: 2.5,
  couponRate: 0.145,
};

export interface ForwardCurveParams {
  spot: number;
  terminal: number;
  halfLifeYears: number;
}

export interface BondRungSpec {
  ytm: number;
  couponRate: number;
  maturityYears: number;
  targetSpread: number;
  creditDrag: number;
}

function decayRate(halfLifeYears: number): number {
  const halfLife = Math.max(MIN_SPAN_YEARS, halfLifeYears);
  return Math.LN2 / halfLife;
}

/** Точечная форвардная ставка кривой ЦБ в момент t лет. */
export function forwardRateAt(
  spot: number,
  terminal: number,
  halfLifeYears: number,
  atYears: number,
): number {
  const k = decayRate(halfLifeYears);
  return terminal + (spot - terminal) * Math.exp(-k * Math.max(0, atYears));
}

/** Среднее экспоненциальной траектории r(t) = terminal + (spot − terminal)·e^{−k·t} на [a, b]. */
export function forwardAverage(
  spot: number,
  terminal: number,
  halfLifeYears: number,
  fromYears: number,
  toYears: number,
): number {
  const k = decayRate(halfLifeYears);
  const span = toYears - fromYears;
  if (span <= MIN_SPAN_YEARS) return forwardRateAt(spot, terminal, halfLifeYears, toYears);
  const share = (Math.exp(-k * fromYears) - Math.exp(-k * toYears)) / (k * span);
  return terminal + (spot - terminal) * share;
}

function semiAnnualCouponTimes(maturityYears: number): number[] {
  const times: number[] = [];
  for (let t = maturityYears; t > 1e-9; t -= COUPON_STEP_YEARS) {
    times.push(Number(t.toFixed(6)));
  }
  return times.reverse();
}

function bondDirtyPrice(times: number[], maturityYears: number, couponRate: number, ytm: number): number {
  const halfC = couponRate / 2;
  let price = Math.pow(1 + ytm, -maturityYears);
  for (const t of times) {
    price += halfC / Math.pow(1 + ytm, t);
  }
  return price;
}

/** Горизонтная брутто-доходность одного облигационного выпуска на [0, H] с реинвестом. */
export function effectiveBondRungMu(
  spec: BondRungSpec,
  horizonYears: number,
  curve: ForwardCurveParams,
  reinvest: AdvisorReinvestConfig = DEFAULT_ADVISOR_REINVEST,
): number {
  const h = Math.max(MIN_SPAN_YEARS, horizonYears);
  const shift = reinvest.mode === "none" ? 0 : reinvest.yieldShiftPp / PERCENT_DIVISOR;
  const times = semiAnnualCouponTimes(spec.maturityYears);
  const halfC = spec.couponRate / 2;
  const p0 = bondDirtyPrice(times, spec.maturityYears, spec.couponRate, spec.ytm);

  const reinvestRate = (fromT: number, toT: number): number => {
    if (toT <= fromT + MIN_SPAN_YEARS || reinvest.mode === "none") return 0;
    if (reinvest.mode === "fdm_curve") {
      return Math.max(0, forwardAverage(curve.spot, curve.terminal, curve.halfLifeYears, fromT, toT) + shift);
    }
    return Math.max(
      0,
      forwardRateAt(curve.spot, curve.terminal, curve.halfLifeYears, fromT)
        + spec.targetSpread + shift - spec.creditDrag,
    );
  };

  const hold = Math.min(h, spec.maturityYears);
  let fv = 0;
  for (const t of times) {
    if (t <= hold + 1e-9) {
      const rem = Math.max(0, h - t);
      fv += halfC * Math.pow(1 + reinvestRate(t, h), rem);
    }
  }
  if (spec.maturityYears <= h + 1e-9) {
    const rem = Math.max(0, h - spec.maturityYears);
    fv += Math.pow(1 + reinvestRate(spec.maturityYears, h), rem);
  } else {
    const yExit = Math.max(0, spec.ytm + shift);
    let pH = Math.pow(1 + yExit, -(spec.maturityYears - h));
    for (const t of times) {
      if (t > hold + 1e-9) pH += halfC / Math.pow(1 + yExit, t - h);
    }
    fv += pH;
  }

  return Math.pow(fv / p0, 1 / h) - 1 - spec.creditDrag * (hold / h);
}

/** Эффективная брутто-доходность лестницы ОФЗ-ПД (26242 + 26239) на горизонте H. */
export function effectiveOfzLadderMu(
  ytmOfz: number,
  horizonYears: number,
  curve: ForwardCurveParams,
  reinvest: AdvisorReinvestConfig = DEFAULT_ADVISOR_REINVEST,
): number {
  return OFZ_LADDER_RUNGS.reduce((sum, rung) => sum + rung.weight * effectiveBondRungMu(
    {
      ytm: ytmOfz,
      couponRate: rung.couponRate,
      maturityYears: rung.maturityYears,
      targetSpread: OFZ_TARGET_SPREAD,
      creditDrag: 0,
    },
    horizonYears,
    curve,
    reinvest,
  ), 0);
}

/** Эффективная брутто-доходность корзины корпоратов AAA–AA на горизонте H. */
export function effectiveCorporateMu(
  ytmCorp: number,
  creditDrag: number,
  horizonYears: number,
  curve: ForwardCurveParams,
  reinvest: AdvisorReinvestConfig = DEFAULT_ADVISOR_REINVEST,
): number {
  return effectiveBondRungMu(
    {
      ytm: ytmCorp,
      couponRate: CORP_BASKET_SPEC.couponRate,
      maturityYears: CORP_BASKET_SPEC.maturityYears,
      targetSpread: CORP_TARGET_SPREAD,
      creditDrag,
    },
    horizonYears,
    curve,
    reinvest,
  );
}
