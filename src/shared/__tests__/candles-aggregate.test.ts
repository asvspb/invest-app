import { describe, expect, it } from "vitest";
import {
  aggregateDailyCandles,
  bucketKey,
  type DailyCandle,
} from "../candles-aggregate";

function candle(date: string, extra: Partial<DailyCandle> = {}): DailyCandle {
  return { date, open: 10, high: 12, low: 9, close: 11, ...extra };
}

const WEEK: DailyCandle[] = [
  candle("2026-12-07", { open: 1, high: 5, low: 1, close: 2, volume: 10 }),
  candle("2026-12-08", { open: 2, high: 9, low: 2, close: 8, volume: 20 }),
  candle("2026-12-11", { open: 8, high: 8, low: 3, close: 4, volume: 30 }),
  candle("2026-12-12", { open: 4, high: 6, low: 4, close: 5 }),
  candle("2026-12-14", { open: 5, high: 7, low: 5, close: 6, volume: 40 }),
];

describe("candles-aggregate", () => {
  it("D отдаёт исходный ряд, отсортированный по дате", () => {
    const input = [candle("2026-12-11"), candle("2026-12-07")];
    const out = aggregateDailyCandles(input, "D");
    expect(out.map((c) => c.date)).toEqual(["2026-12-07", "2026-12-11"]);
    expect(out[0]!.close).toBe(11);
  });

  it("пустой массив даёт пустой результат для всех таймфреймов", () => {
    for (const tf of ["D", "W", "M", "Y"] as const) {
      expect(aggregateDailyCandles([], tf)).toEqual([]);
    }
  });

  it("W группирует по ISO-понедельнику", () => {
    const out = aggregateDailyCandles(WEEK, "W");
    expect(out.map((c) => c.date)).toEqual(["2026-12-07", "2026-12-14"]);
    const first = out[0]!;
    expect(first.open).toBe(1);
    expect(first.high).toBe(9);
    expect(first.low).toBe(1);
    expect(first.close).toBe(5);
    expect(first.volume).toBe(60);
    expect(out[1]!.volume).toBe(40);
  });

  it("W: понедельник — начало недели, воскресенье — конец той же недели", () => {
    expect(bucketKey("2026-12-07", "W")).toBe("2026-12-07");
    expect(bucketKey("2026-12-13", "W")).toBe("2026-12-07");
    expect(bucketKey("2026-12-14", "W")).toBe("2026-12-14");
  });

  it("M группирует по YYYY-MM-01", () => {
    const out = aggregateDailyCandles(
      [candle("2026-11-30"), candle("2026-12-01"), candle("2026-12-31")],
      "M",
    );
    expect(out.map((c) => c.date)).toEqual(["2026-11-01", "2026-12-01"]);
    expect(out[1]!.open).toBe(10);
    expect(out[1]!.close).toBe(11);
  });

  it("Y группирует по YYYY-01-01", () => {
    const out = aggregateDailyCandles(
      [candle("2025-12-31", { open: 1 }), candle("2026-01-02", { open: 2 })],
      "Y",
    );
    expect(out.map((c) => c.date)).toEqual(["2025-01-01", "2026-01-01"]);
    expect(out[1]!.open).toBe(2);
  });

  it("volume суммируется, если хотя бы у одного бара он есть", () => {
    const out = aggregateDailyCandles(WEEK, "W");
    expect(out[0]!.volume).toBe(60);
    const partial = aggregateDailyCandles(
      [candle("2026-12-07", { volume: 5 }), candle("2026-12-08")],
      "W",
    );
    expect(partial[0]!.volume).toBe(5);
  });

  it("volume отсутствует, если ни у одного бара его не было", () => {
    const out = aggregateDailyCandles(
      [candle("2026-12-07"), candle("2026-12-08")],
      "W",
    );
    expect(out[0]!.volume).toBeUndefined();
    expect("volume" in out[0]!).toBe(false);
  });

  it("некорректная дата отбрасывается", () => {
    const out = aggregateDailyCandles(
      [candle("not-a-date"), candle("2026-12-07")],
      "W",
    );
    expect(out).toHaveLength(1);
    expect(out[0]!.date).toBe("2026-12-07");
  });
});
