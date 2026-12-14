import { describe, expect, it } from "vitest";
import { applyTotalReturn, MOEX_KNOWN_SPLITS, type DividendRecord } from "../chart-total-return";
import type { Candle } from "../indicators";

const bar = (date: string, close: number, open = close): Candle => ({
  date, open, high: Math.max(open, close), low: Math.min(open, close), close, volume: 1000,
});

const div = (registryCloseDate: string, value: number, currency = "RUB"): DividendRecord => ({
  registryCloseDate, value, currency,
});

describe("applyTotalReturn: дивидендная корректировка", () => {
  it("T+1 (с 2023-07-31): экс-дата = первый бар >= реестра; C=100, D=10, tax 0% → B&H TR +11.11%", () => {
    const candles = [bar("2024-07-01", 100), bar("2024-07-02", 100), bar("2024-07-03", 100)];
    const res = applyTotalReturn(candles, [div("2024-07-02", 10)], { enabled: true, divTaxPct: 0 });
    // бар 2024-07-01 (до экс-даты) скорректирован: 100 × 0.9 = 90; последний бар не тронут.
    expect(res.candles[0]!.close).toBeCloseTo(90, 9);
    expect(res.candles[2]!.close).toBeCloseTo(100, 9);
    expect(res.candles[2]!.close / res.candles[0]!.close - 1).toBeCloseTo(0.11111, 4);
    expect(res.meta.appliedCount).toBe(1);
  });

  it("T+1, tax 13%: net = 8.7 → фактор 0.913 → TR +9.53%", () => {
    const candles = [bar("2024-07-01", 100), bar("2024-07-02", 100)];
    const res = applyTotalReturn(candles, [div("2024-07-02", 10)], { enabled: true, divTaxPct: 13 });
    expect(res.candles[0]!.close).toBeCloseTo(91.3, 9);
    expect(res.candles[1]!.close / res.candles[0]!.close - 1).toBeCloseTo(0.09529, 4);
  });

  it("T+2 (до 2023-07-31): экс-дата на один бар раньше реестра", () => {
    const candles = [bar("2023-07-03", 100), bar("2023-07-04", 100), bar("2023-07-05", 100)];
    // реестр 2023-07-05 → firstGe=2 → T+2: exIdx=1 → фактор применяется к бару 0.
    const res = applyTotalReturn(candles, [div("2023-07-05", 10)], { enabled: true, divTaxPct: 0 });
    expect(res.candles[0]!.close).toBeCloseTo(90, 9);
    expect(res.candles[1]!.close).toBeCloseTo(100, 9);
  });

  it("два дивиденда подряд накапливаются мультипликативно", () => {
    const candles = [bar("2024-07-01", 100), bar("2024-07-02", 100), bar("2024-07-03", 100)];
    const res = applyTotalReturn(candles, [div("2024-07-02", 10), div("2024-07-03", 10)], { enabled: true, divTaxPct: 0 });
    expect(res.candles[0]!.close).toBeCloseTo(100 * 0.9 * 0.9, 9); // 81
    expect(res.candles[1]!.close).toBeCloseTo(90, 9);
    expect(res.candles[2]!.close).toBeCloseTo(100, 9);
    expect(res.meta.appliedCount).toBe(2);
  });

  it("дивидендный гэп -10% в TR сглаживается (в цене остаётся тот же скачок)", () => {
    const raw = [bar("2024-07-01", 100), bar("2024-07-02", 90, 90)];
    const res = applyTotalReturn(raw, [div("2024-07-02", 10)], { enabled: true, divTaxPct: 0 });
    expect(Math.abs(Math.log(res.candles[1]!.open / res.candles[0]!.close))).toBeLessThan(0.02);
    expect(Math.abs(Math.log(raw[1]!.open / raw[0]!.close))).toBeGreaterThan(0.1);
  });

  it("валютный дивиденд (USD) пропускается, ряд не меняется", () => {
    const candles = [bar("2024-07-01", 100), bar("2024-07-02", 100)];
    const res = applyTotalReturn(candles, [div("2024-07-02", 1, "USD")], { enabled: true, divTaxPct: 0 });
    expect(res.meta.skippedForeignDivCount).toBe(1);
    expect(res.meta.appliedCount).toBe(0);
    expect(res.candles[0]!.close).toBe(100);
  });

  it("не-TQBR / пустой список / выключено → TR === Price", () => {
    const candles = [bar("2024-07-01", 100), bar("2024-07-02", 100)];
    expect(applyTotalReturn(candles, [div("2024-07-02", 10)], { enabled: false, divTaxPct: 13 }).candles[0]!.close).toBe(100);
    expect(applyTotalReturn(candles, [], { enabled: true, divTaxPct: 13 }).meta.appliedCount).toBe(0);
  });
});

describe("applyTotalReturn: сплиты и автодетектор", () => {
  it("GMKN ÷100 (MOEX_KNOWN_SPLITS): pre-split свечи склеены, объём ×100", () => {
    const candles = [bar("2024-04-01", 15054), bar("2024-04-08", 152.5)];
    const res = applyTotalReturn(candles, [], { enabled: true, divTaxPct: 13, secid: "GMKN" });
    expect(res.candles[0]!.close).toBeCloseTo(150.54, 6);
    expect(res.candles[0]!.volume).toBe(100_000);
    expect(res.candles[1]!.close).toBeCloseTo(152.5, 6);
    expect(res.meta.splitAdjustCount).toBe(1);
    expect(res.meta.unadjustedSplitWarning).toBe(false);
  });

  it("VTBR: консолидация 1/5000 — pre-split цены ×5000 (0.01993 → 99.65)", () => {
    const candles = [bar("2024-07-08", 0.01993), bar("2024-07-15", 100)];
    const res = applyTotalReturn(candles, [], { enabled: true, divTaxPct: 13, secid: "VTBR" });
    expect(res.candles[0]!.close).toBeCloseTo(99.65, 6);
    expect(res.candles[1]!.close).toBeCloseTo(100, 6);
  });

  it("сплиты склеиваются и в Price-режиме (enabled: false): GMKN ÷100, дивиденды не применяются", () => {
    const candles = [bar("2024-04-01", 15054), bar("2024-04-08", 152.5)];
    const res = applyTotalReturn(candles, [div("2024-04-05", 100)], { enabled: false, divTaxPct: 0, secid: "GMKN" });
    expect(res.candles[0]!.close).toBeCloseTo(150.54, 6);
    expect(res.meta.splitAdjustCount).toBe(1);
    expect(res.meta.appliedCount).toBe(0);
    expect(res.meta.enabled).toBe(false);
  });

  it("сплит не считается применённым на окне после сплита (нет баров < exDate)", () => {
    const candles = [bar("2025-01-10", 150), bar("2025-01-11", 152)];
    const res = applyTotalReturn(candles, [], { enabled: true, divTaxPct: 13, secid: "GMKN" });
    expect(res.meta.splitAdjustCount).toBe(0);
    expect(res.candles[0]!.close).toBe(150);
  });

  it("PLZL ÷10 в таблице и неизвестный разрыв 5× вне таблицы → warning", () => {
    expect(MOEX_KNOWN_SPLITS.PLZL?.[0]).toMatchObject({ exDate: "2025-03-27", factor: 10 });
    const unknown = [bar("2024-01-01", 100), bar("2024-01-02", 20, 20)];
    const res = applyTotalReturn(unknown, [], { enabled: true, divTaxPct: 13, secid: "XXXX" });
    expect(res.meta.unadjustedSplitWarning).toBe(true);
    expect(res.meta.unadjustedSplitDates).toEqual(["2024-01-02"]);
  });
});
