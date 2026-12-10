/**
 * @fileoverview Pure orchestrator for the Model Portfolio Sandbox ("Песочница").
 * Synchronous (< 5ms) simulation for live LMB slider scrubbing without server round-trips.
 */

import { calcRealYieldPercent } from "./advisor-tax";
import { calculateXirr, type CashflowPoint } from "./bond-xirr";
import { addDaysIso, computeInstrumentFlows } from "./sandbox-instrument-flows";
import { buildMacroSummary } from "./sandbox-macro";
import { runTaxLedger } from "./sandbox-tax-ledger";
import type { SandboxRowResult, SandboxSimInput, SandboxSimResult } from "./sandbox-types";

const DAYS_PER_YEAR = 365;

export function simulateSandboxPortfolio(input: SandboxSimInput): SandboxSimResult {
  const safeH = Math.max(0.25, Math.min(20, Number.isFinite(input.horizonYears) ? input.horizonYears : 4));
  const safeCapital = Math.max(0, Number.isFinite(input.capitalRub) ? input.capitalRub : 0);
  const endDate = addDaysIso(input.asOfDate, safeH * DAYS_PER_YEAR);
  const macroSummary = buildMacroSummary(input.macro, safeH);

  const flows = input.rows
    .map((row, idx) => {
      const spec = input.specs[row.secid];
      if (!spec) return null;
      return computeInstrumentFlows(idx, row, spec, safeCapital, input.asOfDate, endDate, safeH, input.macro);
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  const totalWeightPercent = input.rows.reduce((s, r) => s + Math.max(0, r.weightPercent), 0);
  const investedRub = flows.reduce((s, f) => s + f.investedRub, 0);
  const uninvestedCashRub = Math.max(0, safeCapital - investedRub);

  const ledgerOut = runTaxLedger(
    flows,
    input.asOfDate,
    safeH,
    input.iisOpenYear,
    input.reinvestMode,
    input.taxScaleMode,
    input.macro,
  );

  let rowReinvestOffset = 0;
  const rows: SandboxRowResult[] = flows.map((f) => {
    const reinvestGainGrossRub = ledgerOut.reinvestGainByRow[f.rowIndex] ?? 0;
    rowReinvestOffset += reinvestGainGrossRub;
    const grossTotalEndRub = f.couponsAndDivsGrossRub + f.terminalProceedsGrossRub + reinvestGainGrossRub;
    return {
      secid: f.secid,
      shortName: f.shortName,
      kind: f.kind,
      account: f.account,
      targetWeightPercent: f.targetWeightPercent,
      actualWeightPercent: safeCapital > 0 ? Number(((f.investedRub / safeCapital) * 100).toFixed(2)) : 0,
      lots: f.lots,
      quantity: f.quantity,
      dirtyLotCostRub: f.dirtyLotCostRub,
      investedRub: Math.round(f.investedRub),
      uninvestedCashRub: Math.round(f.uninvestedCashRub),
      couponsAndDivsGrossRub: Math.round(f.couponsAndDivsGrossRub),
      terminalProceedsGrossRub: Math.round(f.terminalProceedsGrossRub),
      reinvestGainGrossRub: Math.round(reinvestGainGrossRub),
      grossTotalEndRub: Math.round(grossTotalEndRub),
      grossProfitRub: Math.round(grossTotalEndRub - f.investedRub),
    };
  });

  const grossSecuritiesEnd = flows.reduce((s, f) => s + f.couponsAndDivsGrossRub + f.terminalProceedsGrossRub, 0);
  const grossFinalRub = grossSecuritiesEnd + rowReinvestOffset + uninvestedCashRub;
  const netFinalRub = grossFinalRub - ledgerOut.totalTaxRub;
  const netProfitRub = netFinalRub - safeCapital;

  const nominalCagrNet = safeCapital > 0 && netFinalRub > 0
    ? (Math.pow(netFinalRub / safeCapital, 1 / safeH) - 1) * 100
    : 0;
  const realCagrNet = calcRealYieldPercent(nominalCagrNet, input.macro.inflationRubPercent / 100);

  let xirrNetPercent: number | null = null;
  if (investedRub > 0) {
    const investedTerminalOnly = flows.reduce((s, f) => s + f.terminalProceedsGrossRub, 0);
    const terminalTaxPaid = ledgerOut.yearlyLedger[ledgerOut.yearlyLedger.length - 1]?.taxPaidRub ?? 0;
    const xirrFlows: CashflowPoint[] = [{ date: input.asOfDate, amount: -investedRub }];
    if (input.reinvestMode === "none") {
      for (const ev of ledgerOut.netCashOutputs) {
        xirrFlows.push({ date: ev.date, amount: ev.amountRub });
      }
      const prevAnnualCashTax = ledgerOut.totalTaxRub - terminalTaxPaid;
      const terminalNet = investedTerminalOnly - Math.max(0, ledgerOut.totalTaxRub - prevAnnualCashTax);
      xirrFlows.push({ date: endDate, amount: terminalNet });
    } else {
      xirrFlows.push({ date: endDate, amount: Math.max(0, netFinalRub - uninvestedCashRub) });
    }
    xirrNetPercent = calculateXirr(xirrFlows);
  }

  return {
    asOfDate: input.asOfDate,
    endDate,
    horizonYears: safeH,
    capitalRub: Math.round(safeCapital),
    totalWeightPercent: Number(totalWeightPercent.toFixed(2)),
    investedRub: Math.round(investedRub),
    uninvestedCashRub: Math.round(uninvestedCashRub),
    grossFinalRub: Math.round(grossFinalRub),
    totalTaxRub: Math.round(ledgerOut.totalTaxRub),
    taxSavedByExemptionsRub: Math.round(ledgerOut.taxSavedByExemptionsRub),
    netFinalRub: Math.round(netFinalRub),
    netProfitRub: Math.round(netProfitRub),
    xirrNetPercent: xirrNetPercent !== null ? Number(xirrNetPercent.toFixed(2)) : null,
    nominalCagrNetPercent: Number(nominalCagrNet.toFixed(2)),
    realCagrNetPercent: Number(realCagrNet.toFixed(2)),
    macroSummary,
    iisTermStatus: ledgerOut.iisTermStatus,
    rows,
    yearlyLedger: ledgerOut.yearlyLedger,
    warningsRu: ledgerOut.warningsRu,
  };
}
