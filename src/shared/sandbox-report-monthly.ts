/**
 * @fileoverview Monthly analytical projection (0..totalMonths) for Sandbox Operations Report.
 * // shortcut: TD-70 — помесячная стоимость инструментов (1+r)^t и буфера ФДМ интерполируется
 * // между asOfDate и endDate; точные суммы сверяются на endDate → docs/tech-debt.md
 */

import { keyRateAtPercent, keyRateAverageFraction, resolveSandboxKeyRateCurve } from "./key-rate-curve";
import { DEFAULT_BUFFER_TER } from "./sandbox-entry-plan";
import { addDaysIso, daysBetweenIso, type InstrumentFlowOutput } from "./sandbox-instrument-flows";
import type {
  SandboxMonthlySnapshotRow,
  SandboxOperationRow,
  SandboxReinvestTraceItem,
} from "./sandbox-report-types";
import type { SandboxMacroConfig } from "./sandbox-types";

const DAYS_PER_YEAR = 365;
const MONTHS_PER_YEAR = 12;

export interface BuildMonthlyTimelineInput {
  asOfDate: string;
  endDate: string;
  horizonYears: number;
  uninvestedCashRub: number;
  macro: SandboxMacroConfig;
  flows: InstrumentFlowOutput[];
  operations: SandboxOperationRow[];
  reinvestTrace: SandboxReinvestTraceItem[];
}

function estimateBufferBalanceAt(
  flows: InstrumentFlowOutput[],
  macro: SandboxMacroConfig,
  date: string,
  tYears: number,
): number {
  const curve = resolveSandboxKeyRateCurve(macro);
  const avgRf = keyRateAverageFraction(curve, 0, Math.max(0, tYears));
  const bufRate = Math.max(0, avgRf - DEFAULT_BUFFER_TER);
  let total = 0;

  for (const flow of flows) {
    const schedule = flow.entrySchedule;
    if (!schedule || schedule.length === 0) continue;
    for (const item of schedule) {
      if (item.offsetMonths <= 0) continue;
      if (!item.executed || item.entryDate > date) {
        total += item.allocatedAtStartRub * Math.pow(1 + bufRate, Math.max(0, tYears));
      }
    }
  }
  return total;
}

function estimateReinvestPoolAt(
  trace: SandboxReinvestTraceItem[],
  date: string,
  tYears: number,
): number {
  let total = 0;
  for (const item of trace) {
    if (item.sourceDate > date || item.netReinvestedRub <= 0) continue;
    const elapsed = Math.min(Math.max(0, tYears - item.tYears), item.horizonDeltaYears);
    total += item.netReinvestedRub * Math.pow(1 + item.rateAnnualFraction, elapsed);
  }
  return total;
}

function estimateSecuritiesValueAt(
  flows: InstrumentFlowOutput[],
  horizonYears: number,
  date: string,
  tYears: number,
): number {
  const progress = horizonYears > 0 ? Math.min(1, Math.max(0, tYears / horizonYears)) : 1;
  let total = 0;

  for (const flow of flows) {
    const schedule = flow.entrySchedule;
    let activeStartCost = 0;
    if (schedule && schedule.length > 0) {
      for (const item of schedule) {
        if (item.offsetMonths === 0 || (item.executed && item.entryDate <= date)) {
          activeStartCost += item.lots * item.dirtyPriceRub * (flow.quantity > 0 ? flow.dirtyLotCostRub / Math.max(1e-9, item.dirtyPriceRub) : 0);
        }
      }
      // Fallback to direct proportion if dirtyLotCostRub mapping isn't exact.
      const maxInvested = flow.investedRub;
      if (activeStartCost <= 0 && maxInvested > 0) {
        activeStartCost = flow.exitMarketValueRub > 0 ? maxInvested : 0;
      }
      const targetAtEnd = flow.exitMarketValueRub;
      const clampedStart = Math.min(activeStartCost, Math.max(maxInvested, targetAtEnd));
      if (tYears >= horizonYears - 1e-6) {
        total += targetAtEnd;
      } else {
        total += clampedStart + (targetAtEnd - clampedStart) * progress;
      }
      continue;
    }

    const startVal = flow.investedRub;
    const endVal = flow.exitMarketValueRub;
    if (startVal <= 0) {
      total += endVal * progress;
    } else if (endVal <= 0) {
      total += startVal * (1 - progress);
    } else {
      const ratio = endVal / startVal;
      total += startVal * Math.pow(ratio, progress);
    }
  }
  return total;
}

function summarizeMonthOps(ops: SandboxOperationRow[], isFinalMonth: boolean): string {
  const parts: string[] = [];
  const tranches = ops.filter((o) => o.kind === "buffer_release").length;
  const coupons = ops.filter((o) => o.kind === "coupon").length;
  const divs = ops.filter((o) => o.kind === "dividend").length;
  const principals = ops.filter((o) => o.kind === "amortization" || o.kind === "redemption").length;
  const taxes = ops.filter((o) => o.kind === "tax_annual" || o.kind === "tax_terminal").length;

  if (ops.some((o) => o.kind === "deposit")) parts.push("внесение");
  if (tranches > 0) parts.push(`транши: ${tranches}`);
  if (coupons > 0) parts.push(`купоны: ${coupons}`);
  if (divs > 0) parts.push(`дивиденды: ${divs}`);
  if (principals > 0) parts.push(`погаш./аморт.: ${principals}`);
  if (taxes > 0) parts.push("НДФЛ");
  if (isFinalMonth) parts.push("закрытие и вывод");
  return parts.length > 0 ? parts.join(", ") : "—";
}

export function buildMonthlyTimeline(input: BuildMonthlyTimelineInput): SandboxMonthlySnapshotRow[] {
  const { asOfDate, endDate, horizonYears, uninvestedCashRub, macro, flows, operations, reinvestTrace } = input;
  const totalMonths = Math.max(1, Math.ceil(horizonYears * MONTHS_PER_YEAR));
  const curve = resolveSandboxKeyRateCurve(macro);
  const rows: SandboxMonthlySnapshotRow[] = [];
  let prevDate = "";

  for (let m = 0; m <= totalMonths; m += 1) {
    const date = m === 0
      ? asOfDate
      : m === totalMonths
        ? endDate
        : addDaysIso(asOfDate, Math.min((m / MONTHS_PER_YEAR) * DAYS_PER_YEAR, horizonYears * DAYS_PER_YEAR));
    const tYears = daysBetweenIso(asOfDate, date) / DAYS_PER_YEAR;
    const monthOps = m === 0
      ? operations.filter((o) => o.date === asOfDate)
      : operations.filter((o) => o.date > prevDate && o.date <= date);

    const monthCouponsRub = monthOps
      .filter((o) => o.kind === "coupon")
      .reduce((s, o) => s + o.amountRub, 0);
    const monthDividendsRub = monthOps
      .filter((o) => o.kind === "dividend")
      .reduce((s, o) => s + o.amountRub, 0);
    const monthPrincipalRub = monthOps
      .filter((o) => o.kind === "amortization" || o.kind === "redemption")
      .reduce((s, o) => s + o.amountRub, 0);
    const monthTaxRub = monthOps
      .filter((o) => o.kind === "tax_annual" || o.kind === "tax_terminal")
      .reduce((s, o) => s + o.taxRub, 0);
    const trancheEntriesCount = monthOps.filter((o) => o.kind === "buffer_release").length;

    const bufferBalanceRub = m === totalMonths ? 0 : estimateBufferBalanceAt(flows, macro, date, tYears);
    const reinvestPoolRub = estimateReinvestPoolAt(reinvestTrace, date, tYears);
    const securitiesValueRub = m === totalMonths
      ? flows.reduce((s, f) => s + f.exitMarketValueRub, 0)
      : estimateSecuritiesValueAt(flows, horizonYears, date, tYears);
    const cashBalanceRub = uninvestedCashRub;
    const portfolioValueRub = bufferBalanceRub + securitiesValueRub + reinvestPoolRub + cashBalanceRub;

    rows.push({
      monthIndex: m,
      date,
      keyRatePercent: Number(keyRateAtPercent(curve, tYears).toFixed(2)),
      bufferBalanceRub,
      securitiesValueRub,
      reinvestPoolRub,
      cashBalanceRub,
      portfolioValueRub,
      monthCouponsRub,
      monthDividendsRub,
      monthPrincipalRub,
      monthTaxRub,
      trancheEntriesCount,
      eventsSummaryRu: summarizeMonthOps(monthOps, m === totalMonths),
    });
    prevDate = date;
  }
  return rows;
}
