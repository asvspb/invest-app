import { describe, expect, it } from "vitest";
import { computeNavStep, drawdownTrigger, type NavPoint } from "@shared/portfolio-nav";

const step = (overrides: Partial<Parameters<typeof computeNavStep>[0]> = {}) => computeNavStep({
  asOfDate: "2026-12-04",
  totalValueRub: 1_000_000,
  externalFlowRub: 0,
  dStop: 0.125,
  dBuffer: 0.02,
  valuationStale: false,
  previous: null,
  ...overrides,
});

const point = (overrides: Partial<NavPoint> = {}): NavPoint => ({
  asOfDate: "2026-12-03",
  totalValueRub: 1_000_000,
  externalFlowRub: 0,
  totalReturnIndex: 1,
  hwmPeak: 1,
  drawdown: 0,
  daysBelowDTest: 0,
  daysBelowDStop: 0,
  valuationStale: false,
  ...overrides,
});

describe("portfolio-nav: TWR", () => {
  it("starts the index at 1 and compounds daily returns", () => {
    const first = step();
    expect(first.totalReturnIndex).toBe(1);
    expect(first.hwmPeak).toBe(1);
    const second = step({ previous: first, totalValueRub: 1_100_000 });
    expect(second.totalReturnIndex).toBeCloseTo(1.1, 10);
    expect(second.hwmPeak).toBeCloseTo(1.1, 10);
    expect(second.drawdown).toBe(0);
  });

  it("ignores a deposit and a withdrawal (no false return, no raised HWM)", () => {
    const deposit = step({ previous: point(), totalValueRub: 1_500_000, externalFlowRub: 500_000 });
    expect(deposit.totalReturnIndex).toBeCloseTo(1, 10);
    expect(deposit.hwmPeak).toBeCloseTo(1, 10);
    const withdrawal = step({ previous: point(), totalValueRub: 600_000, externalFlowRub: -400_000 });
    expect(withdrawal.totalReturnIndex).toBeCloseTo(1, 10);
    expect(withdrawal.drawdown).toBe(0);
  });

  it("keeps HWM monotonic through a drawdown and recovery", () => {
    const down = step({ previous: point(), totalValueRub: 900_000 });
    expect(down.drawdown).toBeCloseTo(0.1, 10);
    expect(down.hwmPeak).toBeCloseTo(1, 10);
    const up = step({ previous: down, asOfDate: "2026-12-05", totalValueRub: 1_050_000 });
    expect(up.totalReturnIndex).toBeCloseTo(1.05, 10);
    expect(up.hwmPeak).toBeCloseTo(1.05, 10);
    expect(up.drawdown).toBe(0);
  });

  it("does not move TR/HWM/counters on a stale day", () => {
    const previous = point({ totalReturnIndex: 0.95, hwmPeak: 1, drawdown: 0.05, daysBelowDTest: 1 });
    const stale = step({ previous, valuationStale: true, totalValueRub: 900_000 });
    expect(stale.totalReturnIndex).toBe(previous.totalReturnIndex);
    expect(stale.hwmPeak).toBe(previous.hwmPeak);
    expect(stale.drawdown).toBe(previous.drawdown);
    expect(stale.daysBelowDTest).toBe(previous.daysBelowDTest);
    expect(stale.valuationStale).toBe(true);
  });

  it("clamps an invalid base instead of producing NaN", () => {
    const invalid = step({ previous: point({ totalValueRub: 0 }), totalValueRub: 900_000 });
    expect(Number.isFinite(invalid.totalReturnIndex)).toBe(true);
    expect(invalid.valuationStale).toBe(true);
  });
});

describe("portfolio-nav: drawdown trigger", () => {
  it("needs two confirmed trading days and lets L2 dominate", () => {
    const oneDay = point({ drawdown: 0.11, daysBelowDTest: 1, daysBelowDStop: 1 });
    expect(drawdownTrigger(oneDay, 0.125, 0.02).active).toBe(false);
    expect(drawdownTrigger(oneDay, 0.125, 0.02).level).toBe("L1");
    const twoDays = { ...oneDay, daysBelowDTest: 2, daysBelowDStop: 2 };
    expect(drawdownTrigger(twoDays, 0.125, 0.02).active).toBe(true);
    const l2 = point({ drawdown: 0.13, daysBelowDTest: 2, daysBelowDStop: 2 });
    expect(drawdownTrigger(l2, 0.125, 0.02).level).toBe("L2");
    expect(drawdownTrigger(point(), 0.125, 0.02).level).toBe("normal");
  });
});

describe("portfolio-nav: alert continuity and invalid base", () => {
  it("keeps a confirmed L1 active on the first L2 day", () => {
    const firstL2Day = point({ drawdown: 0.13, daysBelowDTest: 3, daysBelowDStop: 1 });
    const trigger = drawdownTrigger(firstL2Day, 0.125, 0.02);
    expect(trigger.level).toBe("L1");
    expect(trigger.active).toBe(true);
    const confirmedL2 = { ...firstL2Day, daysBelowDStop: 2 };
    expect(drawdownTrigger(confirmedL2, 0.125, 0.02).level).toBe("L2");
    expect(drawdownTrigger(confirmedL2, 0.125, 0.02).active).toBe(true);
  });

  it("freezes counters when the base is invalid", () => {
    const previous = point({ daysBelowDStop: 1, daysBelowDTest: 2, totalValueRub: 0 });
    const result = step({ previous, totalValueRub: 900_000 });
    expect(result.valuationStale).toBe(true);
    expect(result.daysBelowDStop).toBe(1);
    expect(result.daysBelowDTest).toBe(2);
  });
});
