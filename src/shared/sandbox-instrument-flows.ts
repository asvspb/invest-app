/**
 * @fileoverview Per-instrument lot sizing, coupon/amortization schedules and terminal pricing.
 * Pure functions: no fetch, no DOM, no Date.now().
 */

import { parseIsoDate, toIsoDate } from "./bond-dates";
import { effectiveCorporateMu, effectiveOfzLadderMu } from "./portfolio-bond-mu";
import { keyRateAverageFraction, resolveSandboxKeyRateCurve } from "./key-rate-curve";
import { fxAtYears, priceLongBondAtEnd } from "./sandbox-bond-exit";
import { floaterCouponsForSpec, floaterExitPriceNative, floaterWarningRu, isModeledFloater } from "./sandbox-floater-flows";
import { DEFAULT_MU_INPUTS } from "./portfolio-mu";
import { goldRubMultiplierAt, resolveMacroRates } from "./sandbox-macro";
import { isStagedEntryCandidate } from "./sandbox-entry-plan";
import { resolveRowEntryTranches } from "./sandbox-adaptive-entry";
import { computeStagedBondFlow } from "./sandbox-staged-flows";
import type {
  SandboxAccount,
  SandboxDatedFlowNative,
  SandboxDraftRow,
  SandboxEntryMode, SandboxEntryScheduleItem,
  SandboxMacroConfig,
  SandboxReinvestMode,
  SandboxSecuritySpec,
} from "./sandbox-types";

const DAY_MS = 86_400_000;
const DAYS_PER_YEAR = 365;

export interface SandboxCashEvent {
  rowIndex: number;
  secid: string;
  account: SandboxAccount;
  date: string;
  yearIndex: number;
  tYears: number;
  kind: "coupon" | "dividend" | "principal" | "buffer_gain";
  amountRub: number;
}

export interface InstrumentFlowOutput {
  rowIndex: number;
  secid: string;
  shortName: string;
  kind: SandboxSecuritySpec["kind"];
  account: SandboxAccount;
  targetWeightPercent: number;
  lots: number;
  quantity: number;
  dirtyLotCostRub: number;
  investedRub: number;
  uninvestedCashRub: number;
  couponsAndDivsGrossRub: number;
  principalPaidInsideRub: number;
  exitMarketValueRub: number;
  terminalProceedsGrossRub: number;
  capitalGainRub: number;
  heldYearsForLdv: number;
  ldvEligible: boolean;
  spotGoldArt217Exempt: boolean;
  events: SandboxCashEvent[];
  warningRu: string | null;
  trancheCapitalGains?: Array<{ capitalGainRub: number; heldYears: number }>; bufferGainRub?: number; initialLots?: number; initialQuantity?: number; entrySchedule?: SandboxEntryScheduleItem[];
}

export type FlowMetrics = Pick<InstrumentFlowOutput, "couponsAndDivsGrossRub" | "principalPaidInsideRub" | "exitMarketValueRub" | "terminalProceedsGrossRub" | "capitalGainRub" | "heldYearsForLdv" | "events">;

export function addDaysIso(iso: string, days: number): string {
  const ms = parseIsoDate(iso);
  return ms === null ? iso : toIsoDate(ms + Math.round(days) * DAY_MS);
}

export function daysBetweenIso(startIso: string, endIso: string): number {
  const s = parseIsoDate(startIso);
  const e = parseIsoDate(endIso);
  return s === null || e === null ? 0 : Math.max(0, (e - s) / DAY_MS);
}

export function yearIndexForDate(asOfDate: string, eventDate: string, totalYears: number): number {
  return Math.min(totalYears, Math.max(1, Math.ceil(daysBetweenIso(asOfDate, eventDate) / DAYS_PER_YEAR)));
}

function isBondKind(kind: SandboxSecuritySpec["kind"]): boolean {
  return kind === "ofz" || kind === "corp_bond" || kind === "replacement_bond";
}

type CouponContext = { rowIndex: number; row: SandboxDraftRow; spec: SandboxSecuritySpec; quantity: number; asOfDate: string; endDate: string; totalYears: number; macro: SandboxMacroConfig };
/** Купоны (факт ISS или модель флоатера) → events для ledger; возвращает валовую сумму. */
function collectCouponEvents(ctx: CouponContext, coupons: SandboxDatedFlowNative[], events: SandboxCashEvent[]): number {
  const { rowIndex, row, spec, quantity, asOfDate, endDate, totalYears, macro } = ctx;
  let total = 0;
  for (const coupon of coupons) {
    if (coupon.date <= asOfDate || coupon.date > endDate || coupon.value <= 0) continue;
    const tYears = daysBetweenIso(asOfDate, coupon.date) / DAYS_PER_YEAR;
    const amountRub = quantity * coupon.value * fxAtYears(spec, macro, tYears);
    total += amountRub;
    events.push({
      rowIndex, secid: spec.secid, account: row.account, date: coupon.date,
      yearIndex: yearIndexForDate(asOfDate, coupon.date, totalYears), tYears, kind: "coupon", amountRub,
    });
  }
  return total;
}

function buildBondFlows(
  rowIndex: number,
  row: SandboxDraftRow,
  spec: SandboxSecuritySpec,
  quantity: number,
  investedRub: number,
  asOfDate: string,
  endDate: string,
  horizonYears: number,
  totalYears: number,
  macro: SandboxMacroConfig,
  floating: boolean,
): FlowMetrics {
  const events: SandboxCashEvent[] = [];

  const couponList: SandboxDatedFlowNative[] = floating
    ? floaterCouponsForSpec(spec, asOfDate, endDate, macro)
    : spec.couponsNative;
  const couponsAndDivsGrossRub = collectCouponEvents(
    { rowIndex, row, spec, quantity, asOfDate, endDate, totalYears, macro }, couponList, events,
  );

  let amortizedNative = 0;
  let principalCashRub = 0;
  for (const amort of spec.amortizationsNative) {
    if (amort.date <= asOfDate || amort.date > endDate || amort.value <= 0) continue;
    const tYears = daysBetweenIso(asOfDate, amort.date) / DAYS_PER_YEAR;
    const amountRub = quantity * amort.value * fxAtYears(spec, macro, tYears);
    amortizedNative += amort.value;
    principalCashRub += amountRub;
    events.push({
      rowIndex, secid: spec.secid, account: row.account, date: amort.date,
      yearIndex: yearIndexForDate(asOfDate, amort.date, totalYears), tYears, kind: "principal", amountRub,
    });
  }

  const remainingFace = Math.max(0, spec.faceValueNative - amortizedNative);
  if (spec.matDate !== null && spec.matDate <= endDate) {
    const hasFinalAmort = spec.amortizationsNative.some((a) => a.date === spec.matDate);
    if (!hasFinalAmort && remainingFace > 0) {
      const tMat = daysBetweenIso(asOfDate, spec.matDate) / DAYS_PER_YEAR;
      const amountRub = quantity * remainingFace * fxAtYears(spec, macro, tMat);
      principalCashRub += amountRub;
      events.push({
        rowIndex, secid: spec.secid, account: row.account, date: spec.matDate,
        yearIndex: yearIndexForDate(asOfDate, spec.matDate, totalYears), tYears: tMat, kind: "principal", amountRub,
      });
    }
    return {
      couponsAndDivsGrossRub,
      principalPaidInsideRub: principalCashRub,
      exitMarketValueRub: 0,
      terminalProceedsGrossRub: principalCashRub,
      capitalGainRub: principalCashRub - investedRub,
      heldYearsForLdv: daysBetweenIso(asOfDate, spec.matDate) / DAYS_PER_YEAR,
      events,
    };
  }

  // Флоатер: цена выхода = номинал − DM·A(остатка до погашения), без выходной YTM.
  const exitNative = floating
    ? floaterExitPriceNative(spec, asOfDate, endDate, macro, horizonYears) * remainingFace / spec.faceValueNative
    : priceLongBondAtEnd(spec, remainingFace, endDate, horizonYears, macro);
  const terminalRub = quantity * exitNative;
  return {
    couponsAndDivsGrossRub,
    principalPaidInsideRub: principalCashRub,
    exitMarketValueRub: terminalRub,
    terminalProceedsGrossRub: principalCashRub + terminalRub,
    capitalGainRub: principalCashRub + terminalRub - investedRub,
    heldYearsForLdv: horizonYears,
    events,
  };
}

function buildNonBondFlows(
  rowIndex: number,
  row: SandboxDraftRow,
  spec: SandboxSecuritySpec,
  investedRub: number,
  asOfDate: string,
  horizonYears: number,
  totalYears: number,
  macro: SandboxMacroConfig,
  reinvestMode: SandboxReinvestMode,
): FlowMetrics {
  const { fxCagrPercent, xauUsdCagrPercent } = resolveMacroRates(macro);
  const spotKey = macro.spotKeyRatePercent / 100;
  const termKey = macro.terminalKeyRatePercent / 100;

  if (spec.kind === "spot_gold") {
    const terminal = investedRub * goldRubMultiplierAt(macro, horizonYears);
    return { couponsAndDivsGrossRub: 0, principalPaidInsideRub: 0, exitMarketValueRub: terminal, terminalProceedsGrossRub: terminal, capitalGainRub: terminal - investedRub, heldYearsForLdv: horizonYears, events: [] };
  }
  if (spec.kind === "fund_gold") {
    const gNet = (1 + fxCagrPercent / 100) * (1 + xauUsdCagrPercent / 100) * (1 - spec.terPercent / 100) - 1;
    const terminal = investedRub * Math.pow(1 + gNet, horizonYears);
    return { couponsAndDivsGrossRub: 0, principalPaidInsideRub: 0, exitMarketValueRub: terminal, terminalProceedsGrossRub: terminal, capitalGainRub: terminal - investedRub, heldYearsForLdv: horizonYears, events: [] };
  }
  if (spec.kind === "fund_mm") {
    const avgRf = keyRateAverageFraction(resolveSandboxKeyRateCurve(macro), 0, horizonYears);
    const rNet = Math.max(0, avgRf - spec.terPercent / 100);
    const terminal = investedRub * Math.pow(1 + rNet, horizonYears);
    return { couponsAndDivsGrossRub: 0, principalPaidInsideRub: 0, exitMarketValueRub: terminal, terminalProceedsGrossRub: terminal, capitalGainRub: terminal - investedRub, heldYearsForLdv: horizonYears, events: [] };
  }
  if (spec.kind === "fund_other") {
    const curve = { spot: spotKey, terminal: termKey, halfLifeYears: macro.rateHalfLifeYears };
    const reins = { mode: reinvestMode, yieldShiftPp: 0 };
    const baseGross = spec.assetClass === "ofz_pd_ladder"
      ? effectiveOfzLadderMu(DEFAULT_MU_INPUTS.ytmOfzLadder, horizonYears, curve, reins)
      : spec.assetClass === "corporate_bonds"
        ? effectiveCorporateMu(DEFAULT_MU_INPUTS.ytmCorpAa, DEFAULT_MU_INPUTS.corpPdAnnual * DEFAULT_MU_INPUTS.lgd, horizonYears, curve, reins)
        : (spec.expectedTotalReturnPercent ?? 12) / 100;
    const rNet = Math.max(-0.5, baseGross - spec.terPercent / 100);
    const terminal = investedRub * Math.pow(1 + rNet, horizonYears);
    return { couponsAndDivsGrossRub: 0, principalPaidInsideRub: 0, exitMarketValueRub: terminal, terminalProceedsGrossRub: terminal, capitalGainRub: terminal - investedRub, heldYearsForLdv: horizonYears, events: [] };
  }

  const totalRate = (spec.expectedTotalReturnPercent ?? 15) / 100;
  const divRate = Math.min(Math.max(0, spec.dividendYieldPercent / 100), Math.max(0, totalRate));
  const priceRate = totalRate - divRate;
  const events: SandboxCashEvent[] = [];
  let divsTotal = 0;

  for (let y = 1; y <= totalYears; y += 1) {
    const frac = y <= horizonYears ? 1 : Math.max(0, horizonYears - (y - 1));
    if (frac <= 0) continue;
    const tYears = Math.min(horizonYears, y - 1 + frac);
    const amountRub = investedRub * Math.pow(1 + priceRate, y - 1) * divRate * frac;
    if (amountRub <= 0) continue;
    divsTotal += amountRub;
    events.push({
      rowIndex, secid: spec.secid, account: row.account,
      date: addDaysIso(asOfDate, tYears * DAYS_PER_YEAR),
      yearIndex: y, tYears, kind: "dividend", amountRub,
    });
  }
  const terminal = investedRub * Math.pow(1 + priceRate, horizonYears);
  return { couponsAndDivsGrossRub: divsTotal, principalPaidInsideRub: 0, exitMarketValueRub: terminal, terminalProceedsGrossRub: terminal, capitalGainRub: terminal - investedRub, heldYearsForLdv: horizonYears, events };
}

export function computeInstrumentFlows(
  rowIndex: number,
  row: SandboxDraftRow,
  spec: SandboxSecuritySpec,
  capitalRub: number,
  asOfDate: string,
  endDate: string,
  horizonYears: number,
  macro: SandboxMacroConfig,
  reinvestMode: SandboxReinvestMode = "fdm_curve",
  entryMode: SandboxEntryMode = "lump_sum",
): InstrumentFlowOutput {
  const safeWeight = Math.max(0, row.weightPercent);
  const targetRub = Math.max(0, capitalRub) * (safeWeight / 100);
  const lotCost = spec.dirtyLotCostRub > 0 ? spec.dirtyLotCostRub : 0;
  const lots = lotCost > 0 ? Math.floor((targetRub + 1e-6) / lotCost) : 0;
  const quantity = lots * Math.max(1, spec.lotSize);
  const investedRub = lots * lotCost;
  const uninvestedCashRub = Math.max(0, targetRub - investedRub);
  const totalYears = Math.max(1, Math.ceil(horizonYears));
  const floating = isBondKind(spec.kind) && isModeledFloater(spec);
  const warningRu = [
    row.account === "iis3" ? spec.iis3BrokerWarningRu : null,
    isBondKind(spec.kind) ? floaterWarningRu(spec) : null,
  ].filter((w): w is string => !!w).join(" ") || null;
  if (entryMode !== "lump_sum" && isStagedEntryCandidate(spec, asOfDate)) {
    const { tranches } = resolveRowEntryTranches(entryMode, spec, row.account, asOfDate, horizonYears, macro, resolveSandboxKeyRateCurve(macro), reinvestMode);
    if (tranches.some((t) => t.offsetMonths > 0)) return computeStagedBondFlow({ rowIndex, row, spec, capitalRub, asOfDate, endDate, horizonYears, totalYears, macro, warningRu, tranches });
  }

  if (lots === 0 || horizonYears <= 0) {
    return {
      rowIndex, secid: spec.secid, shortName: spec.shortName, kind: spec.kind, account: row.account,
      targetWeightPercent: safeWeight, lots, quantity, dirtyLotCostRub: lotCost, investedRub,
      uninvestedCashRub, couponsAndDivsGrossRub: 0, principalPaidInsideRub: 0,
      exitMarketValueRub: investedRub, terminalProceedsGrossRub: investedRub,
      capitalGainRub: 0, heldYearsForLdv: horizonYears, ldvEligible: spec.ldvEligible,
      spotGoldArt217Exempt: spec.spotGoldArt217Exempt, events: [], warningRu,
    };
  }

  const flowRes = isBondKind(spec.kind)
    ? buildBondFlows(rowIndex, row, spec, quantity, investedRub, asOfDate, endDate, horizonYears, totalYears, macro, floating)
    : buildNonBondFlows(rowIndex, row, spec, investedRub, asOfDate, horizonYears, totalYears, macro, reinvestMode);

  return {
    rowIndex, secid: spec.secid, shortName: spec.shortName, kind: spec.kind, account: row.account,
    targetWeightPercent: safeWeight, lots, quantity, dirtyLotCostRub: lotCost, investedRub,
    uninvestedCashRub, ldvEligible: spec.ldvEligible, spotGoldArt217Exempt: spec.spotGoldArt217Exempt,
    warningRu, ...flowRes,
  };
}
