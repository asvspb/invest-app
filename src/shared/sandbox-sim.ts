/**
 * @fileoverview Pure orchestrator for the Model Portfolio Sandbox ("Песочница").
 * Synchronous (< 5ms) simulation for live LMB slider scrubbing without server round-trips.
 */

import { calcRealYieldPercent } from "./advisor-tax";
import { calculateXirr, type CashflowPoint } from "./bond-xirr";
import { resolveSandboxKeyRateCurve } from "./key-rate-curve";
import { addDaysIso, computeInstrumentFlows, type InstrumentFlowOutput } from "./sandbox-instrument-flows";
import { resolveAdaptiveEntryPlan } from "./sandbox-adaptive-entry";
import { findKeyRatePeak, isStagedEntryCandidate } from "./sandbox-entry-plan";
import { buildMacroSummary } from "./sandbox-macro";
import { runTaxLedger, type LedgerSimOutput } from "./sandbox-tax-ledger";
import type {
  SandboxCheckpoint,
  SandboxEntryPlanSummary,
  SandboxReinvestMode,
  SandboxRowResult,
  SandboxSimInput,
  SandboxSimResult,
} from "./sandbox-types";

const DAYS_PER_YEAR = 365;

function buildRowResults(
  flows: InstrumentFlowOutput[],
  reinvestGainByRow: number[],
  safeCapital: number,
): { rows: SandboxRowResult[]; totalReinvestGain: number } {
  let totalReinvestGain = 0;
  const rows: SandboxRowResult[] = flows.map((f) => {
    const reinvestGainGrossRub = reinvestGainByRow[f.rowIndex] ?? 0;
    totalReinvestGain += reinvestGainGrossRub;
    const grossTotalEndRub = f.couponsAndDivsGrossRub + f.terminalProceedsGrossRub + reinvestGainGrossRub;
    return {
      secid: f.secid, shortName: f.shortName, kind: f.kind, account: f.account,
      targetWeightPercent: f.targetWeightPercent,
      actualWeightPercent: safeCapital > 0 ? Number(((f.investedRub / safeCapital) * 100).toFixed(2)) : 0,
      lots: f.lots, quantity: f.quantity, initialLots: f.initialLots ?? f.lots,
      initialQuantity: f.initialQuantity ?? f.quantity, dirtyLotCostRub: f.dirtyLotCostRub,
      investedRub: Math.round(f.investedRub), uninvestedCashRub: Math.round(f.uninvestedCashRub),
      couponsAndDivsGrossRub: Math.round(f.couponsAndDivsGrossRub),
      terminalProceedsGrossRub: Math.round(f.terminalProceedsGrossRub),
      reinvestGainGrossRub: Math.round(reinvestGainGrossRub),
      grossTotalEndRub: Math.round(grossTotalEndRub),
      grossProfitRub: Math.round(grossTotalEndRub - f.investedRub),
    };
  });
  return { rows, totalReinvestGain };
}

function computePortfolioXirr(
  asOfDate: string,
  endDate: string,
  investedRub: number,
  netFinalRub: number,
  uninvestedCashRub: number,
  reinvestMode: SandboxReinvestMode,
  flows: InstrumentFlowOutput[],
  ledgerOut: LedgerSimOutput,
): number | null {
  if (investedRub <= 0) return null;
  const xirrFlows: CashflowPoint[] = [{ date: asOfDate, amount: -investedRub }];
  if (reinvestMode === "none") {
    for (const ev of ledgerOut.netCashOutputs) xirrFlows.push({ date: ev.date, amount: ev.amountRub });
    const exitTotal = flows.reduce((s, f) => s + f.exitMarketValueRub, 0);
    const terminalNet = exitTotal - ledgerOut.incrementalTerminalTaxRub;
    if (terminalNet !== 0) xirrFlows.push({ date: endDate, amount: terminalNet });
  } else {
    xirrFlows.push({ date: endDate, amount: Math.max(0, netFinalRub - uninvestedCashRub) });
  }
  const raw = calculateXirr(xirrFlows);
  return raw !== null ? Number(raw.toFixed(2)) : null;
}

export interface CoreSimulationDetailed {
  result: Omit<SandboxSimResult, "checkpoints">;
  flows: InstrumentFlowOutput[];
  ledgerOut: LedgerSimOutput;
  input: SandboxSimInput;
  rawGrossFinalRub: number;
  rawTotalTaxRub: number;
  rawNetFinalRub: number;
}

function buildEntryPlanSummary(
  entryMode: NonNullable<SandboxSimInput["entryMode"]>,
  validPairs: Array<{ row: SandboxSimInput["rows"][number]; spec: NonNullable<SandboxSimInput["specs"][string]> }>,
  flows: InstrumentFlowOutput[],
  input: SandboxSimInput,
  safeH: number,
): SandboxEntryPlanSummary | undefined {
  if (entryMode === "lump_sum") return undefined;
  const curve = resolveSandboxKeyRateCurve(input.macro);
  const { peakMonths, deltaPeakPp } = findKeyRatePeak(curve, safeH);
  const schedule = flows.flatMap((f) => f.entrySchedule ?? []);
  const adaptivePlans = entryMode === "auto_adaptive"
    ? validPairs
      .filter((pair) => pair.row.weightPercent > 0 && isStagedEntryCandidate(pair.spec, input.asOfDate))
      .map((pair) => resolveAdaptiveEntryPlan({
        spec: pair.spec, account: pair.row.account, asOfDate: input.asOfDate,
        horizonYears: safeH, macro: input.macro, curve, reinvestMode: input.reinvestMode,
      }))
    : [];
  const bestAdaptive = adaptivePlans.reduce<(typeof adaptivePlans)[number] | null>(
    (best, plan) => (best === null || plan.advantagePercent > best.advantagePercent ? plan : best),
    null,
  );
  const entryReasonRu = entryMode === "auto_adaptive"
    ? (bestAdaptive?.reasonRu ?? "Оптимально войти сразу (t = 0): нет длинных рублёвых облигаций с фикс. купоном.")
    : undefined;
  return {
    mode: entryMode,
    peakMonths,
    deltaPeakPp: Number(deltaPeakPp.toFixed(2)),
    stagedSecids: flows.filter((f) => (f.entrySchedule?.length ?? 0) > 0).map((f) => f.secid),
    parkedAtStartRub: Math.round(schedule.reduce(
      (sum, item) => sum + (item.offsetMonths > 0 ? item.allocatedAtStartRub : 0), 0,
    )),
    schedule,
    ...(entryReasonRu !== undefined ? { reasonRu: entryReasonRu } : {}),
    ...(bestAdaptive !== null && bestAdaptive.advantagePercent > 0
      ? { adaptiveAdvantagePercent: Number(bestAdaptive.advantagePercent.toFixed(2)) }
      : {}),
  };
}

export function runCoreSimulationDetailed(
  input: SandboxSimInput,
  collectTrace = false,
): CoreSimulationDetailed {
  const safeH = Math.max(0.25, Math.min(20, Number.isFinite(input.horizonYears) ? input.horizonYears : 5));
  const safeCapital = Math.max(0, Number.isFinite(input.capitalRub) ? input.capitalRub : 0);
  const endDate = addDaysIso(input.asOfDate, safeH * DAYS_PER_YEAR);
  const macroSummary = buildMacroSummary(input.macro, safeH);

  const validPairs = input.rows
    .map((row) => ({ row, spec: input.specs[row.secid] }))
    .filter((pair): pair is { row: typeof pair.row; spec: NonNullable<typeof pair.spec> } => pair.spec !== undefined);

  const entryMode = input.entryMode ?? "lump_sum";
  const flows = validPairs.map((pair, idx) =>
    computeInstrumentFlows(
      idx, pair.row, pair.spec, safeCapital, input.asOfDate, endDate, safeH, input.macro,
      input.reinvestMode, entryMode,
    ),
  );
  const entryPlan = buildEntryPlanSummary(entryMode, validPairs, flows, input, safeH);

  const totalWeightPercent = input.rows.reduce((s, r) => s + Math.max(0, r.weightPercent), 0);
  const investedRub = flows.reduce((s, f) => s + f.investedRub, 0);
  const uninvestedCashRub = Math.max(0, safeCapital - investedRub);
  const ledgerOut = runTaxLedger(
    flows, input.asOfDate, safeH, input.iisOpenYear, input.reinvestMode, input.taxScaleMode, input.macro,
    collectTrace,
  );
  const { rows, totalReinvestGain } = buildRowResults(flows, ledgerOut.reinvestGainByRow, safeCapital);

  const grossSecuritiesEnd = flows.reduce((s, f) => s + f.couponsAndDivsGrossRub + f.terminalProceedsGrossRub, 0);
  const grossFinalRub = grossSecuritiesEnd + totalReinvestGain + uninvestedCashRub;
  const netFinalRub = grossFinalRub - ledgerOut.totalTaxRub;
  const nominalCagrNet = safeCapital > 0 && netFinalRub > 0
    ? (Math.pow(netFinalRub / safeCapital, 1 / safeH) - 1) * 100
    : 0;
  const realCagrNet = calcRealYieldPercent(nominalCagrNet, input.macro.inflationRubPercent / 100);
  const xirrNetPercent = computePortfolioXirr(
    input.asOfDate, endDate, investedRub, netFinalRub, uninvestedCashRub, input.reinvestMode, flows, ledgerOut,
  );

  const result: Omit<SandboxSimResult, "checkpoints"> = {
    asOfDate: input.asOfDate, endDate, horizonYears: safeH, capitalRub: Math.round(safeCapital),
    totalWeightPercent: Number(totalWeightPercent.toFixed(2)), investedRub: Math.round(investedRub),
    uninvestedCashRub: Math.round(uninvestedCashRub), grossFinalRub: Math.round(grossFinalRub),
    totalTaxRub: Math.round(ledgerOut.totalTaxRub),
    taxSavedByExemptionsRub: Math.round(ledgerOut.taxSavedByExemptionsRub),
    netFinalRub: Math.round(netFinalRub), netProfitRub: Math.round(netFinalRub - safeCapital),
    xirrNetPercent, nominalCagrNetPercent: Number(nominalCagrNet.toFixed(2)),
    realCagrNetPercent: Number(realCagrNet.toFixed(2)), macroSummary,
    iisTermStatus: ledgerOut.iisTermStatus, rows, yearlyLedger: ledgerOut.yearlyLedger,
    warningsRu: ledgerOut.warningsRu, ...(entryPlan ? { entryPlan } : {}),
  };
  return {
    result, flows, ledgerOut, input,
    rawGrossFinalRub: grossFinalRub, rawTotalTaxRub: ledgerOut.totalTaxRub, rawNetFinalRub: netFinalRub,
  };
}

function runCoreSimulation(input: SandboxSimInput): Omit<SandboxSimResult, "checkpoints"> {
  return runCoreSimulationDetailed(input, false).result;
}

const toCheckpoint = (r: Omit<SandboxSimResult, "checkpoints">): SandboxCheckpoint => ({
  years: r.horizonYears,
  netFinalRub: r.netFinalRub,
  nominalCagrNetPercent: r.nominalCagrNetPercent,
  iisExempt: r.iisTermStatus.iisExempt,
});

export function simulateSandboxPortfolio(input: SandboxSimInput): SandboxSimResult {
  const base = runCoreSimulation(input);
  const pointHorizon = toCheckpoint(base);
  const point3y = base.horizonYears === 3
    ? pointHorizon
    : toCheckpoint(runCoreSimulation({ ...input, horizonYears: 3 }));
  const point5y = base.horizonYears === 5
    ? pointHorizon
    : toCheckpoint(runCoreSimulation({ ...input, horizonYears: 5 }));
  return { ...base, checkpoints: { point3y, pointHorizon, point5y } };
}
