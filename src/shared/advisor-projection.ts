/**
 * @fileoverview Stepwise 3 / H / 5 year projection for Advisor with bond reinvestment,
 * IIS-3 holding-period rules (5–10 years, early closure loss of exemption) and 363-FZ BS tax.
 */

import { ASSET_ORDER } from "./advisor-portfolio";
import {
  DEPOSIT_EXEMPTION_BASE_RUB,
  IIS3_PROFIT_EXEMPTION_MAX_RUB,
  calcIis3TermStatus,
} from "./advisor-tax";
import type {
  AdvisorProjectionResult,
  AdvisorReinvestConfig,
  Allocation,
  ProjectionPoint,
} from "./advisor-types";
import { DEFAULT_MU_INPUTS, buildExpectedReturns, muInputsFor } from "./portfolio-mu";
import { applyProgressiveTax, applyProgressiveTax2027 } from "./tax";

const PROJ_SHORT_YEARS = 3;
const PROJ_LONG_YEARS = 5;
const PERCENT_DIVISOR = 100;

export const MATURITY_ROLLOVER_NOTE_RU =
  "ЗО28 (погашение 06.02.2028) и GOLD01 (31.03.2028) моделируются с ролловером внутри своего класса (FX и золото не обнуляются).";

export interface AdvisorProjectionInputs {
  allocation: Allocation;
  capitalRub: number;
  horizonYears: number;
  iisRub: number;
  iisOpenYear: number;
  maxKeyRateOfYearPercent: number;
  keyRatePercent: number;
  piRub: number;
  annualNetWithdrawalRub: number;
  reinvest: AdvisorReinvestConfig;
  baseYear?: number;
}

function stepContours(
  safeYears: number,
  iisStart: number,
  bsStart: number,
  gSecurities: number,
  gDeposit: number,
  bsDepositShare: number,
  depExemption: number,
  withdrawal: number,
) {
  let iisVal = iisStart;
  let bsVal = bsStart;
  let bsTaxTotal = 0;
  let earlyWithdrawn = false;
  for (let y = 1; y <= safeYears; y += 1) {
    iisVal *= 1 + gSecurities;
    const depY = bsVal * bsDepositShare * gDeposit;
    const secY = bsVal * (1 - bsDepositShare) * gSecurities;
    const taxY = applyProgressiveTax2027(Math.max(0, secY))
      + applyProgressiveTax(Math.max(0, depY - depExemption));
    bsTaxTotal += taxY;
    const bsAfter = bsVal + depY + secY - taxY - withdrawal;
    if (bsAfter < 0) {
      const taken = Math.min(iisVal, -bsAfter);
      iisVal -= taken;
      if (taken > 0) earlyWithdrawn = true;
      bsVal = 0;
    } else {
      bsVal = bsAfter;
    }
  }
  return { iisVal, bsVal, bsTaxTotal, earlyWithdrawn };
}

function projectSingleTerm(
  input: AdvisorProjectionInputs,
  years: number,
  reinvestOverride?: AdvisorReinvestConfig,
): ProjectionPoint {
  const safeYears = Math.max(1, Math.round(years));
  const activeReinvest = reinvestOverride ?? input.reinvest;
  const baseYear = input.baseYear ?? Number(DEFAULT_MU_INPUTS.asOfDate.slice(0, 4));
  const muT = buildExpectedReturns(muInputsFor({
    horizonYears: safeYears,
    piRub: input.piRub,
    keyRatePercent: input.keyRatePercent,
    reinvest: activeReinvest,
  }));
  const gPort = ASSET_ORDER.reduce(
    (sum, id) => sum + ((input.allocation[id] ?? 0) / PERCENT_DIVISOR) * muT[id].muGross,
    0,
  );
  const safeCapital = Math.max(0, input.capitalRub);
  const depositShare = Math.max(0, input.allocation.bank_deposits ?? 0) / PERCENT_DIVISOR;
  const secShare = Math.max(0, 1 - depositShare);
  const gDeposit = muT.bank_deposits.muGross;
  const gSecurities = secShare > 0 ? (gPort - depositShare * gDeposit) / secShare : 0;

  const iisStart = Math.min(Math.max(0, input.iisRub), Math.max(0, safeCapital * secShare));
  const bsStart = Math.max(0, safeCapital - iisStart);
  const bsDepositShare = bsStart > 0 ? Math.min(1, (safeCapital * depositShare) / bsStart) : 0;
  const term = calcIis3TermStatus(input.iisOpenYear, baseYear, safeYears);
  // shortcut: TD-43 — НДФЛ на БС удерживается ежегодно по 363-ФЗ без моделирования отложенной продажи паёв ФДМ/ЛДВ → docs/tech-debt.md
  const depExemption = DEPOSIT_EXEMPTION_BASE_RUB * (input.maxKeyRateOfYearPercent / PERCENT_DIVISOR);
  const { iisVal, bsVal, bsTaxTotal, earlyWithdrawn } = stepContours(
    safeYears, iisStart, bsStart, gSecurities, gDeposit, bsDepositShare,
    depExemption, Math.max(0, input.annualNetWithdrawalRub),
  );

  const iisExempt = iisStart === 0 || (term.iisExempt && !earlyWithdrawn);
  const iisProfit = Math.max(0, iisVal - iisStart);
  const iisCapExceeded = iisExempt && iisProfit > IIS3_PROFIT_EXEMPTION_MAX_RUB;
  const iisTaxable = iisExempt ? Math.max(0, iisProfit - IIS3_PROFIT_EXEMPTION_MAX_RUB) : iisProfit;
  const iisTax = applyProgressiveTax2027(iisTaxable);
  const finalCapitalRub = Math.round(Math.max(0, iisVal - iisTax) + bsVal);
  const effectiveCagrPercent = safeCapital > 0 && finalCapitalRub > 0
    ? (Math.pow(finalCapitalRub / safeCapital, 1 / safeYears) - 1) * PERCENT_DIVISOR
    : 0;
  const iisEarlyClosureWarningRu = iisStart > 0 && !iisExempt
    ? (earlyWithdrawn && term.iisExempt
      ? "Частичный вывод с ИИС-3 до срока: льгота аннулирована, НДФЛ учтён"
      : `Досрочно (до ${term.closeYear} < ${term.unlockYear}): льгота ИИС-3 не действует, НДФЛ учтён`)
    : null;

  return {
    years: safeYears,
    closeYear: term.closeYear,
    finalCapitalRub,
    totalTaxRub: Math.round(iisTax + bsTaxTotal),
    effectiveCagrPercent,
    portfolioGrossPercent: Number((gPort * PERCENT_DIVISOR).toFixed(2)),
    iisExempt,
    iisUnlockYear: term.unlockYear,
    iisMinYears: term.minYears,
    iisEarlyClosureWarningRu,
    iisCapExceeded,
    deltaVsNoReinvestRub: 0,
    deltaVsNoReinvestPp: 0,
  };
}

/** Проекция капитала на 3 / H / 5 лет с дельтой относительно режима без реинвеста. */
export function simulateAdvisorProjection(input: AdvisorProjectionInputs): AdvisorProjectionResult {
  const cache = new Map<number, ProjectionPoint>();
  const getPoint = (years: number): ProjectionPoint => {
    const key = Math.max(1, Math.round(years));
    const existing = cache.get(key);
    if (existing) return existing;
    const point = projectSingleTerm(input, key);
    if (input.reinvest.mode !== "none") {
      const baseNone = projectSingleTerm(input, key, { mode: "none", yieldShiftPp: 0 });
      point.deltaVsNoReinvestRub = point.finalCapitalRub - baseNone.finalCapitalRub;
      point.deltaVsNoReinvestPp = Number(
        (point.effectiveCagrPercent - baseNone.effectiveCagrPercent).toFixed(2),
      );
    }
    cache.set(key, point);
    return point;
  };

  return {
    mode: input.reinvest.mode,
    yieldShiftPp: input.reinvest.mode === "none" ? 0 : input.reinvest.yieldShiftPp,
    point3y: getPoint(PROJ_SHORT_YEARS),
    pointHorizon: getPoint(input.horizonYears),
    point5y: getPoint(PROJ_LONG_YEARS),
    maturityRolloverNoteRu: MATURITY_ROLLOVER_NOTE_RU,
  };
}
