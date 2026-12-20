/**
 * @fileoverview Исполнение траншей поэтапного входа: парковочный буфер (ФДМ),
 * лоты/купоны/амортизации, выход и агрегация метрик строки + расписание покупок.
 * Pure functions: no fetch, no DOM, no Date.now().
 */
import { keyRateAverageFraction, resolveSandboxKeyRateCurve, type KeyRateCurve } from "./key-rate-curve";
import { fxAtYears, priceLongBondAtEnd } from "./sandbox-bond-exit";
import { DEFAULT_BUFFER_TER, priceStagedEntryBond } from "./sandbox-entry-plan";
import { addDaysIso, daysBetweenIso, yearIndexForDate } from "./sandbox-instrument-flows";
import type { InstrumentFlowOutput, SandboxCashEvent } from "./sandbox-instrument-flows";
import type {
  SandboxDraftRow,
  SandboxEntryScheduleItem,
  SandboxEntryTranche,
  SandboxMacroConfig,
  SandboxSecuritySpec,
} from "./sandbox-types";
const DAYS_PER_YEAR = 365;
export interface StagedBondFlowParams {
  rowIndex: number;
  row: SandboxDraftRow;
  spec: SandboxSecuritySpec;
  capitalRub: number;
  asOfDate: string;
  endDate: string;
  horizonYears: number;
  totalYears: number;
  macro: SandboxMacroConfig;
  warningRu: string | null;
  tranches: readonly SandboxEntryTranche[];
}
interface StagedAccumulator {
  investedRub: number; uninvestedCashRub: number; couponsAndDivsGrossRub: number;
  principalPaidInsideRub: number; exitMarketValueRub: number; capitalGainRub: number;
  bufferGainRub: number; lots: number; quantity: number; initialLots: number; initialQuantity: number;
  events: SandboxCashEvent[]; trancheCapitalGains: Array<{ capitalGainRub: number; heldYears: number }>;
  entrySchedule: SandboxEntryScheduleItem[];
}
interface StagedContext {
  rowIndex: number; row: SandboxDraftRow; spec: SandboxSecuritySpec; safeWeight: number;
  targetRub: number; lotCost: number; lotSize: number; asOfDate: string; endDate: string;
  horizonYears: number; totalYears: number; macro: SandboxMacroConfig; curve: KeyRateCurve;
}
type ScheduleDraft = Omit<SandboxEntryScheduleItem, "secid" | "shortName" | "account">;
function createAccumulator(): StagedAccumulator {
  return {
    investedRub: 0, uninvestedCashRub: 0, couponsAndDivsGrossRub: 0, principalPaidInsideRub: 0,
    exitMarketValueRub: 0, capitalGainRub: 0, bufferGainRub: 0, lots: 0, quantity: 0,
    initialLots: 0, initialQuantity: 0, events: [], trancheCapitalGains: [], entrySchedule: [],
  };
}
function collapseTranchesBeforeMaturity(
  tranches: readonly SandboxEntryTranche[],
  spec: SandboxSecuritySpec,
  asOfDate: string,
): SandboxEntryTranche[] {
  return tranches.map((tranche) => {
    if (tranche.offsetMonths <= 0 || spec.matDate === null) return { ...tranche };
    const entryDate = addDaysIso(asOfDate, Math.round((tranche.offsetMonths / 12) * 365));
    return entryDate >= spec.matDate
      ? { offsetMonths: 0, share: tranche.share }
      : { ...tranche };
  });
}
function pushScheduleItem(state: StagedAccumulator, ctx: StagedContext, item: ScheduleDraft): void {
  if (ctx.safeWeight <= 0 || ctx.targetRub <= 0) return;
  state.entrySchedule.push({
    secid: ctx.spec.secid, shortName: ctx.spec.shortName, account: ctx.row.account,
    ...item, sharePercent: Number((item.sharePercent).toFixed(1)),
  });
}
function pushEvent(
  state: StagedAccumulator, ctx: StagedContext, kind: SandboxCashEvent["kind"],
  date: string, amountRub: number,
): void {
  const tYears = daysBetweenIso(ctx.asOfDate, date) / DAYS_PER_YEAR;
  state.events.push({
    rowIndex: ctx.rowIndex, secid: ctx.spec.secid, account: ctx.row.account, date,
    yearIndex: yearIndexForDate(ctx.asOfDate, date, ctx.totalYears), tYears, kind, amountRub,
  });
}
interface BondTrancheArgs {
  state: StagedAccumulator; ctx: StagedContext; entryDate: string;
  entryRemainingFace: number; qty: number; cost: number; tYears: number;
}
function processBondTranche(args: BondTrancheArgs): {
  principalRub: number; bondExitRub: number; bondCapitalGainRub: number; heldYears: number;
} {
  const { state, ctx, entryDate, entryRemainingFace, qty, cost, tYears } = args;
  const { spec, asOfDate, endDate, horizonYears, macro } = ctx;
  let principalRub = 0;
  let amortizedDuring = 0;
  if (qty > 0) {
    for (const coupon of spec.couponsNative) {
      if (coupon.date <= entryDate || coupon.date > endDate || coupon.value <= 0) continue;
      const tCoupon = daysBetweenIso(asOfDate, coupon.date) / DAYS_PER_YEAR;
      const amountRub = qty * coupon.value * fxAtYears(spec, macro, tCoupon);
      state.couponsAndDivsGrossRub += amountRub;
      pushEvent(state, ctx, "coupon", coupon.date, amountRub);
    }
    for (const amort of spec.amortizationsNative) {
      if (amort.date <= entryDate || amort.date > endDate || amort.value <= 0) continue;
      const tAmort = daysBetweenIso(asOfDate, amort.date) / DAYS_PER_YEAR;
      const amountRub = qty * amort.value * fxAtYears(spec, macro, tAmort);
      amortizedDuring += amort.value;
      principalRub += amountRub;
      pushEvent(state, ctx, "principal", amort.date, amountRub);
    }
  }
  const remainingFaceEnd = Math.max(0, entryRemainingFace - amortizedDuring);
  let bondExitRub = 0;
  let heldYears = Math.max(0, horizonYears - tYears);
  if (spec.matDate !== null && spec.matDate <= endDate) {
    const hasFinalAmort = spec.amortizationsNative.some((a) => a.date === spec.matDate);
    if (qty > 0 && remainingFaceEnd > 0 && !hasFinalAmort) {
      const tMat = daysBetweenIso(asOfDate, spec.matDate) / DAYS_PER_YEAR;
      const amountRub = qty * remainingFaceEnd * fxAtYears(spec, macro, tMat);
      principalRub += amountRub;
      pushEvent(state, ctx, "principal", spec.matDate, amountRub);
    }
    heldYears = spec.matDate !== null ? daysBetweenIso(entryDate, spec.matDate) / DAYS_PER_YEAR : heldYears;
  } else if (qty > 0) {
    bondExitRub = qty * priceLongBondAtEnd(spec, remainingFaceEnd, endDate, horizonYears, macro);
  }
  return { principalRub, bondExitRub, bondCapitalGainRub: principalRub + bondExitRub - cost, heldYears };
}
function processInitialTranche(
  state: StagedAccumulator, ctx: StagedContext, alloc: number, share: number,
  trancheIndex: number, offsetMonths: number,
): void {
  const { spec, asOfDate, lotCost, lotSize } = ctx;
  const lots = lotCost > 0 ? Math.floor((alloc + 1e-6) / lotCost) : 0;
  const quantity = lots * lotSize;
  const cost = lots * lotCost;
  state.investedRub += cost;
  state.uninvestedCashRub += Math.max(0, alloc - cost);
  state.lots += lots;
  state.quantity += quantity;
  state.initialLots += lots;
  state.initialQuantity += quantity;
  const stream = processBondTranche({
    state, ctx, entryDate: asOfDate, entryRemainingFace: Math.max(0, spec.faceValueNative),
    qty: quantity, cost, tYears: 0,
  });
  state.principalPaidInsideRub += stream.principalRub;
  state.exitMarketValueRub += stream.bondExitRub;
  state.capitalGainRub += stream.bondCapitalGainRub;
  state.trancheCapitalGains.push({ capitalGainRub: stream.bondCapitalGainRub, heldYears: stream.heldYears });
  pushScheduleItem(state, ctx, {
    trancheIndex, offsetMonths, entryDate: asOfDate, sharePercent: share * 100,
    allocatedAtStartRub: alloc, bufferGrossRub: alloc, entryYtmPercent: spec.ytmPercent,
    dirtyPriceRub: lotSize > 0 ? lotCost / lotSize : 0, lots, quantity, executed: true,
  });
}
function processLaterTranche(
  state: StagedAccumulator, ctx: StagedContext, alloc: number, share: number,
  trancheIndex: number, offsetMonths: number,
): void {
  const { spec, asOfDate, endDate, horizonYears, macro, curve, row, lotSize } = ctx;
  const entryDate = addDaysIso(asOfDate, Math.round((offsetMonths / 12) * 365));
  state.investedRub += alloc;
  if (entryDate >= endDate) {
    const rBuf = Math.max(0, keyRateAverageFraction(curve, 0, horizonYears) - DEFAULT_BUFFER_TER);
    const bufGross = alloc * Math.pow(1 + rBuf, horizonYears);
    const bufProfit = bufGross - alloc;
    state.exitMarketValueRub += bufGross;
    state.bufferGainRub += bufProfit;
    if (row.account === "bs" && bufProfit > 0) {
      state.events.push({
        rowIndex: ctx.rowIndex, secid: spec.secid, account: row.account, date: endDate,
        yearIndex: ctx.totalYears, tYears: horizonYears, kind: "buffer_gain", amountRub: bufProfit,
      });
    }
    pushScheduleItem(state, ctx, {
      trancheIndex, offsetMonths, entryDate, sharePercent: share * 100, allocatedAtStartRub: alloc,
      bufferGrossRub: bufGross, entryYtmPercent: null, dirtyPriceRub: 0, lots: 0, quantity: 0, executed: false,
    });
    return;
  }
  const tEntry = daysBetweenIso(asOfDate, entryDate) / DAYS_PER_YEAR;
  // shortcut: TD-69 — единая ставка буфера (LQDT TER) без тикера и без реинвеста НДФЛ буфера → docs/tech-debt.md
  const rBuf = Math.max(0, keyRateAverageFraction(curve, 0, tEntry) - DEFAULT_BUFFER_TER);
  const bufGross = alloc * Math.pow(1 + rBuf, tEntry);
  const bufProfit = bufGross - alloc;
  state.bufferGainRub += bufProfit;
  if (row.account === "bs" && bufProfit > 0) pushEvent(state, ctx, "buffer_gain", entryDate, bufProfit);
  let amortBefore = 0;
  for (const amort of spec.amortizationsNative) {
    if (amort.date > asOfDate && amort.date <= entryDate && amort.value > 0) amortBefore += amort.value;
  }
  const entryRemainingFace = Math.max(0, spec.faceValueNative - amortBefore);
  const priced = priceStagedEntryBond(spec, entryRemainingFace, entryDate, tEntry, macro);
  const dirtyLotCost = priced.dirtyPriceNative * lotSize;
  const lots = dirtyLotCost > 0 ? Math.floor((bufGross + 1e-6) / dirtyLotCost) : 0;
  const quantity = lots * lotSize;
  const cost = lots * dirtyLotCost;
  const leftover = Math.max(0, bufGross - cost);
  state.lots += lots;
  state.quantity += quantity;
  const stream = processBondTranche({
    state, ctx, entryDate, entryRemainingFace, qty: quantity, cost, tYears: tEntry,
  });
  state.principalPaidInsideRub += stream.principalRub;
  state.exitMarketValueRub += quantity > 0 ? stream.bondExitRub + leftover : leftover;
  state.capitalGainRub += stream.bondCapitalGainRub;
  state.trancheCapitalGains.push({ capitalGainRub: stream.bondCapitalGainRub, heldYears: stream.heldYears });
  pushScheduleItem(state, ctx, {
    trancheIndex, offsetMonths, entryDate, sharePercent: share * 100, allocatedAtStartRub: alloc,
    bufferGrossRub: bufGross, entryYtmPercent: priced.ytmPercent, dirtyPriceRub: priced.dirtyPriceNative,
    lots, quantity, executed: true,
  });
}
export function computeStagedBondFlow(params: StagedBondFlowParams): InstrumentFlowOutput {
  const { rowIndex, row, spec, capitalRub, asOfDate, endDate, horizonYears, totalYears, macro, warningRu, tranches } = params;
  const safeWeight = Math.max(0, row.weightPercent);
  const targetRub = Math.max(0, capitalRub) * (safeWeight / 100);
  const lotSize = Math.max(1, spec.lotSize);
  const lotCost = spec.dirtyLotCostRub > 0 ? spec.dirtyLotCostRub : 0;
  const ctx: StagedContext = {
    rowIndex, row, spec, safeWeight, targetRub, lotCost, lotSize, asOfDate, endDate,
    horizonYears, totalYears, macro, curve: resolveSandboxKeyRateCurve(macro),
  };
  const state = createAccumulator();
  const effective = collapseTranchesBeforeMaturity(tranches, spec, asOfDate);
  effective.forEach((tranche, index) => {
    const alloc = targetRub * tranche.share;
    if (tranche.offsetMonths === 0) {
      processInitialTranche(state, ctx, alloc, tranche.share, index + 1, tranche.offsetMonths);
    } else {
      processLaterTranche(state, ctx, alloc, tranche.share, index + 1, tranche.offsetMonths);
    }
  });
  const terminalProceedsGrossRub = state.principalPaidInsideRub + state.exitMarketValueRub;
  const heldYearsForLdv = spec.matDate !== null && spec.matDate <= endDate
    ? daysBetweenIso(asOfDate, spec.matDate) / DAYS_PER_YEAR
    : horizonYears;
  return {
    rowIndex, secid: spec.secid, shortName: spec.shortName, kind: spec.kind, account: row.account,
    targetWeightPercent: safeWeight, lots: state.lots, quantity: state.quantity, dirtyLotCostRub: lotCost,
    investedRub: state.investedRub, uninvestedCashRub: state.uninvestedCashRub,
    couponsAndDivsGrossRub: state.couponsAndDivsGrossRub,
    principalPaidInsideRub: state.principalPaidInsideRub,
    exitMarketValueRub: state.exitMarketValueRub,
    terminalProceedsGrossRub, capitalGainRub: state.capitalGainRub, heldYearsForLdv,
    ldvEligible: spec.ldvEligible, spotGoldArt217Exempt: spec.spotGoldArt217Exempt,
    events: state.events, warningRu,
    trancheCapitalGains: state.trancheCapitalGains, bufferGainRub: state.bufferGainRub,
    initialLots: state.initialLots, initialQuantity: state.initialQuantity,
    entrySchedule: state.entrySchedule,
  };
}
