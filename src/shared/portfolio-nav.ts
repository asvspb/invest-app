/**
 * @fileoverview Daily NAV and drawdown core (iteration 4, §3).
 * Pure TWR math: external flows never inflate HWM or trigger a false stop.
 */

export interface NavPoint {
  asOfDate: string;
  totalValueRub: number;
  externalFlowRub: number;
  totalReturnIndex: number;
  hwmPeak: number;
  drawdown: number;
  daysBelowDTest: number;
  daysBelowDStop: number;
  valuationStale: boolean;
}

export interface NavStepInput {
  asOfDate: string;
  totalValueRub: number;
  /** Net external flow over the interval (deposits positive, withdrawals negative). */
  externalFlowRub: number;
  dStop: number;
  dBuffer: number;
  valuationStale: boolean;
  previous: NavPoint | null;
}

export interface DrawdownTrigger {
  level: "normal" | "L1" | "L2";
  active: boolean;
  days: number;
  reasonRu: string;
}

const CONFIRMED_DAYS = 2;

function basePoint(asOfDate: string, totalValueRub: number, flow: number, stale: boolean): NavPoint {
  return {
    asOfDate,
    totalValueRub,
    externalFlowRub: flow,
    totalReturnIndex: 1,
    hwmPeak: 1,
    drawdown: 0,
    daysBelowDTest: 0,
    daysBelowDStop: 0,
    valuationStale: stale,
  };
}

/** One daily step; stale days never move TR, HWM or counters. */
export function computeNavStep(input: NavStepInput): NavPoint {
  const previous = input.previous;
  if (input.valuationStale) {
    if (!previous) return basePoint(input.asOfDate, input.totalValueRub, input.externalFlowRub, true);
    return {
      ...previous,
      asOfDate: input.asOfDate,
      totalValueRub: input.totalValueRub,
      externalFlowRub: input.externalFlowRub,
      valuationStale: true,
    };
  }
  if (!previous) {
    return basePoint(input.asOfDate, input.totalValueRub, input.externalFlowRub, false);
  }

  const adjusted = input.totalValueRub - input.externalFlowRub;
  const valid = previous.totalValueRub > 0 && adjusted > 0;
  if (!valid) {
    // Invalid base freezes the day completely: no TR, HWM or counter movement.
    return {
      ...previous,
      asOfDate: input.asOfDate,
      totalValueRub: input.totalValueRub,
      externalFlowRub: input.externalFlowRub,
      valuationStale: true,
    };
  }
  const dailyReturn = adjusted / previous.totalValueRub - 1;
  const tr = Math.max(0, previous.totalReturnIndex * (1 + dailyReturn));
  const hwm = Math.max(previous.hwmPeak, tr);
  const drawdown = hwm > 0 ? Math.max(0, (hwm - tr) / hwm) : 0;
  const dTest = Math.max(0, input.dStop - input.dBuffer);
  const belowTest = drawdown >= dTest - 1e-12;
  const belowStop = drawdown >= Math.max(0, input.dStop) - 1e-12;
  return {
    asOfDate: input.asOfDate,
    totalValueRub: input.totalValueRub,
    externalFlowRub: input.externalFlowRub,
    totalReturnIndex: tr,
    hwmPeak: hwm,
    drawdown,
    daysBelowDTest: belowTest ? previous.daysBelowDTest + 1 : 0,
    daysBelowDStop: belowStop ? previous.daysBelowDStop + 1 : 0,
    valuationStale: !valid,
  };
}

/** L1 = drawdown ≥ D_stop − dBuffer, L2 = ≥ D_stop; both need N confirmed days. */
export function drawdownTrigger(
  point: NavPoint,
  dStop: number,
  dBuffer: number,
  confirmedDays = CONFIRMED_DAYS,
): DrawdownTrigger {
  const dTest = Math.max(0, dStop - dBuffer);
  const l2Confirmed = point.drawdown >= dStop - 1e-12 && point.daysBelowDStop >= confirmedDays;
  const l1Confirmed = point.drawdown >= dTest - 1e-12 && point.daysBelowDTest >= confirmedDays;
  // A confirmed L1 keeps the alert active on the first L2 day until L2 is confirmed.
  const level: DrawdownTrigger["level"] = l2Confirmed
    ? "L2"
    : l1Confirmed ? "L1" : point.drawdown >= dStop - 1e-12
      ? "L2"
      : point.drawdown >= dTest - 1e-12 ? "L1" : "normal";
  const days = level === "L2"
    ? point.daysBelowDStop
    : level === "L1" ? point.daysBelowDTest : 0;
  const active = l2Confirmed || l1Confirmed;
  const reasonRu = level === "normal"
    ? "Просадка в норме"
    : level === "L2"
      ? `L2: просадка ${(point.drawdown * 100).toFixed(2)} % ≥ D_stop ${(dStop * 100).toFixed(2)} %`
        + ` (${days} торг. дн.)`
      : `L1: просадка ${(point.drawdown * 100).toFixed(2)} % ≥ D_test ${(dTest * 100).toFixed(2)} %`
        + ` (${days} торг. дн.)`;
  return { level, active, days, reasonRu };
}
