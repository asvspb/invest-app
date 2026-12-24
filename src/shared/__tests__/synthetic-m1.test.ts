import { describe, expect, it } from "vitest";
import type { DailyCandle } from "../candles-aggregate";
import { buildSyntheticRefLines, computeSyntheticQuantiles, quantileLinear } from "../synthetic-quantiles";
import { computeSyntheticDailySeries, formatChartUnitValue, getSyntheticSpec } from "../synthetic-series";

function flatLeg(value: number, count = 5): DailyCandle[] {
  return Array.from({ length: count }, (_, i) => {
    const date = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
    return { date, open: value, high: value, low: value, close: value };
  });
}

function lastRatioValue(ticker: string, legs: Record<string, DailyCandle[]>): number | null {
  const spec = getSyntheticSpec(ticker);
  expect(spec, `спецификация ${ticker} должна существовать`).not.toBeNull();
  const series = computeSyntheticDailySeries(spec!, legs);
  return series.at(-1)?.close ?? null;
}

describe("synthetic-m1 quantiles (Type-7)", () => {
  it("Q1: [1..100] → p10 = 10.9, p50 = 50.5, p90 = 90.1", () => {
    const q = computeSyntheticQuantiles(Array.from({ length: 100 }, (_, i) => i + 1));
    expect(q.p10).toBeCloseTo(10.9, 10);
    expect(q.p50).toBeCloseTo(50.5, 10);
    expect(q.p90).toBeCloseTo(90.1, 10);
  });

  it("Q2: [1..59] (мало точек) → все квантили null", () => {
    const q = computeSyntheticQuantiles(Array.from({ length: 59 }, (_, i) => i + 1));
    expect(q).toEqual({ p10: null, p50: null, p90: null });
  });

  it("quantileLinear: вход не мутируется и нечисловые отфильтровываются", () => {
    const input = [3, 1, 2, Number.NaN, Number.POSITIVE_INFINITY];
    computeSyntheticQuantiles(input, 1);
    expect(input).toEqual([3, 1, 2, Number.NaN, Number.POSITIVE_INFINITY]);
    expect(quantileLinear([1, 2, 3, 4], 0.5)).toBeCloseTo(2.5, 10);
  });
});

describe("buildSyntheticRefLines", () => {
  it("спред (allowsNegative) + валидные квантили → zero, p10, p50, p90 в этом порядке", () => {
    const lines = buildSyntheticRefLines({ p10: 1, p50: 2.5, p90: 4 }, true);
    expect(lines.map((l) => l.id)).toEqual(["zero", "p10", "p50", "p90"]);
    expect(lines[0]).toMatchObject({ price: 0, title: "0", axisLabel: true });
    expect(lines[2]).toMatchObject({ role: "median", axisLabel: false });
  });

  it("ratio (allowsNegative = false) → без нуля, только p10/p50/p90", () => {
    const lines = buildSyntheticRefLines({ p10: 1, p50: 2, p90: 3 }, false);
    expect(lines.map((l) => l.id)).toEqual(["p10", "p50", "p90"]);
  });

  it("нет нуля и квантилей → пустой список", () => {
    expect(buildSyntheticRefLines({ p10: null, p50: null, p90: null }, false)).toEqual([]);
    expect(buildSyntheticRefLines({ p10: null, p50: null, p90: null }, true).map((l) => l.id)).toEqual(["zero"]);
  });
});

describe("M1 golden: формулы новых рацио (вход → ожидание)", () => {
  it("M1.1: SYN:CU_XAU — hg.f = 5.389 $/lb, xauusd = 2650 → 2.03", () => {
    const value = lastRatioValue("SYN:CU_XAU", { "hg.f": flatLeg(5.389), xauusd: flatLeg(2650) });
    expect(value).toBeCloseTo(2.0335849057, 8);
    expect(formatChartUnitValue(value as number, "", 2)).toBe("2.03");
  });

  it("M1.2: SYN:XAU_XAG — 2650 / 31.0 → 85.48", () => {
    const value = lastRatioValue("SYN:XAU_XAG", { xauusd: flatLeg(2650), xagusd: flatLeg(31.0) });
    expect(value).toBeCloseTo(85.4838709677, 8);
    expect(formatChartUnitValue(value as number, "", 2)).toBe("85.48");
  });

  it("M1.3: SYN:EQ_BOND_TR — MCFTR = 7150, RUGBITR3Y = 625 → 11.44", () => {
    const value = lastRatioValue("SYN:EQ_BOND_TR", {
      MCFTR: flatLeg(7150), RUGBITR3Y: flatLeg(625),
    });
    expect(value).toBeCloseTo(11.44, 10);
    expect(formatChartUnitValue(value as number, "", 2)).toBe("11.44");
  });

  it("новые specs зарегистрированы с заявленными атрибутами", () => {
    const cu = getSyntheticSpec("SYN:CU_XAU");
    expect(cu).toMatchObject({ op: "ratio", scale: 1000, precision: 2, allowsNegative: false });
    expect(cu?.legs).toEqual(["hg.f", "xauusd"]);
    expect(getSyntheticSpec("SYN:XAU_XAG")?.legs).toEqual(["xauusd", "xagusd"]);
    expect(getSyntheticSpec("SYN:EQ_BOND_TR")?.legs).toEqual(["MCFTR", "RUGBITR3Y"]);
    expect(getSyntheticSpec("SYN:XAU_BRENT")?.scale).toBeUndefined();
  });
});
