/**
 * @fileoverview Step-by-step Operations Report generator for Model Portfolio Sandbox (IIS-3 / BS).
 * Uses runCoreSimulationDetailed(input, true) as SSOT — zero formula duplication.
 */

import type { InstrumentFlowOutput } from "./sandbox-instrument-flows";
import { buildMonthlyTimeline } from "./sandbox-report-monthly";
import { buildReportOperations } from "./sandbox-report-ops";
import type {
  SandboxInitialAllocationRow,
  SandboxOperationRow,
  SandboxOperationsReport,
  SandboxReportOperationFilters,
  SandboxReportReconciliation,
} from "./sandbox-report-types";
import { runCoreSimulationDetailed, type CoreSimulationDetailed } from "./sandbox-sim";
import type { SandboxSecuritySpec, SandboxSimInput } from "./sandbox-types";

const RECON_TOLERANCE_RUB = 0.01;

function buildInitialAllocations(
  flows: InstrumentFlowOutput[],
  specs: Record<string, SandboxSecuritySpec>,
  safeCapital: number,
): SandboxInitialAllocationRow[] {
  return flows.map((flow) => {
    const spec = specs[flow.secid];
    const targetRub = safeCapital * (flow.targetWeightPercent / 100);
    const schedule = flow.entrySchedule ?? [];
    const isStaged = schedule.length > 0;
    const t0Item = isStaged ? schedule.find((i) => i.offsetMonths === 0) : undefined;
    const initialLots = isStaged ? (t0Item?.lots ?? 0) : flow.lots;
    const initialQuantity = isStaged ? (t0Item?.quantity ?? 0) : flow.quantity;
    const investedAtStartRub = isStaged ? (t0Item ? t0Item.lots * flow.dirtyLotCostRub : 0) : flow.investedRub;
    const parkedInBufferRub = isStaged
      ? schedule.reduce((s, item) => s + (item.offsetMonths > 0 ? item.allocatedAtStartRub : 0), 0)
      : 0;
    const uninvestedCashRub = Math.max(0, targetRub - investedAtStartRub - parkedInBufferRub);
    const dirtyPriceRub = spec && spec.lotSize > 0 ? flow.dirtyLotCostRub / spec.lotSize : flow.dirtyLotCostRub;

    return {
      secid: flow.secid,
      shortName: flow.shortName,
      kind: flow.kind,
      account: flow.account,
      targetWeightPercent: flow.targetWeightPercent,
      actualWeightPercent: safeCapital > 0 ? Number(((flow.investedRub / safeCapital) * 100).toFixed(2)) : 0,
      targetRub,
      initialLots,
      initialQuantity,
      dirtyPriceRub,
      dirtyLotCostRub: flow.dirtyLotCostRub,
      investedAtStartRub,
      parkedInBufferRub,
      uninvestedCashRub,
      isStaged,
      noteRu: isStaged
        ? `Поэтапный вход (${schedule.length} тр.); в буфере ФДМ: ${Math.round(parkedInBufferRub).toLocaleString("ru-RU")} ₽`
        : "Единовременный вход на t=0",
    };
  });
}

function buildReconciliation(detailed: CoreSimulationDetailed): SandboxReportReconciliation {
  const { flows, ledgerOut, result, rawGrossFinalRub, rawTotalTaxRub, rawNetFinalRub } = detailed;
  const capitalRub = result.capitalRub;
  const investedExactRub = flows.reduce((s, f) => s + f.investedRub, 0);
  const uninvestedCashExactRub = Math.max(0, capitalRub - investedExactRub);
  const couponsAndDivsExactRub = flows.reduce((s, f) => s + f.couponsAndDivsGrossRub, 0);
  const terminalProceedsExactRub = flows.reduce((s, f) => s + f.terminalProceedsGrossRub, 0);
  const reinvestGainExactRub = ledgerOut.reinvestGainByRow.reduce((s, v) => s + v, 0);
  const grossFinalExactRub = couponsAndDivsExactRub + terminalProceedsExactRub + reinvestGainExactRub + uninvestedCashExactRub;
  const totalTaxExactRub = ledgerOut.totalTaxRub;
  const netFinalExactRub = grossFinalExactRub - totalTaxExactRub;
  const diffGrossRub = grossFinalExactRub - rawGrossFinalRub;
  const diffTaxRub = totalTaxExactRub - rawTotalTaxRub;
  const diffNetRub = netFinalExactRub - rawNetFinalRub;
  const roundingDiffRub = Math.round(grossFinalExactRub) - Math.round(totalTaxExactRub) - result.netFinalRub;
  const isExactMatch = Math.abs(diffGrossRub) < RECON_TOLERANCE_RUB && Math.abs(diffTaxRub) < RECON_TOLERANCE_RUB;

  return {
    capitalRub, investedExactRub, uninvestedCashExactRub, couponsAndDivsExactRub,
    terminalProceedsExactRub, reinvestGainExactRub, grossFinalExactRub, totalTaxExactRub,
    netFinalExactRub, simGrossFinalRub: result.grossFinalRub, simTotalTaxRub: result.totalTaxRub,
    simNetFinalRub: result.netFinalRub, diffGrossRub, diffTaxRub, diffNetRub, roundingDiffRub, isExactMatch,
  };
}

export function buildSandboxOperationsReport(input: SandboxSimInput): SandboxOperationsReport {
  const detailed = runCoreSimulationDetailed(input, true);
  const reinvestTrace = detailed.ledgerOut.reinvestTrace ?? [];
  const initialAllocations = buildInitialAllocations(detailed.flows, input.specs, detailed.result.capitalRub);
  const operations = buildReportOperations(detailed, initialAllocations, reinvestTrace);
  const reconciliation = buildReconciliation(detailed);
  const monthlyTimeline = buildMonthlyTimeline({
    asOfDate: detailed.result.asOfDate,
    endDate: detailed.result.endDate,
    horizonYears: detailed.result.horizonYears,
    uninvestedCashRub: reconciliation.uninvestedCashExactRub,
    macro: input.macro,
    flows: detailed.flows,
    operations,
    reinvestTrace,
  });

  const notesRu = [
    "Помесячная таблица для инструментов с формулой (1+r)^t и буфера ФДМ является аналитической проекцией (TD-70); точная сверка выполняется на endDate.",
    "В журнале операций события buffer_gain игнорируются — парковка и выход из буфера раскрыты через entrySchedule для исключения двойного счёта.",
  ];

  return {
    asOfDate: detailed.result.asOfDate,
    endDate: detailed.result.endDate,
    horizonYears: detailed.result.horizonYears,
    capitalRub: detailed.result.capitalRub,
    reinvestMode: input.reinvestMode,
    taxScaleMode: input.taxScaleMode,
    entryMode: input.entryMode ?? "lump_sum",
    iisTermStatus: detailed.result.iisTermStatus,
    macroSummary: detailed.result.macroSummary,
    initialAllocations,
    operations,
    reinvestTrace,
    monthlyTimeline,
    reconciliation,
    warningsRu: detailed.result.warningsRu,
    notesRu,
  };
}

export function filterReportOperations(
  ops: SandboxOperationRow[],
  filters: SandboxReportOperationFilters,
): SandboxOperationRow[] {
  return ops.filter((op) => {
    if (filters.scope !== "all" && op.account !== "portfolio" && op.account !== filters.scope) return false;
    if (filters.secid !== null && op.secid !== filters.secid) return false;
    if (filters.kinds !== null && filters.kinds.length > 0 && !filters.kinds.includes(op.kind)) return false;
    return true;
  });
}
