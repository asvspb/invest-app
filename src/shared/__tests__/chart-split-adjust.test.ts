/**
 * Тесты TD-61 (docs/ai/spec-td61-chart-split-adjust.md §7): детект и
 * корректировка истории «Графика» на сплиты.
 *
 * Примечания к расхождениям §7↔§3 (зафиксированы в отчёте кодера):
 *  - К1: объём «до»-баров умножается на k (§3.4 — сохранение оборота),
 *    а не «÷10» из формулировки §7.
 *  - К6: ratio 0.605 не является ÷2 в допуске ±5 % (0.605·2 = 1.21);
 *    маргинальное значение внутри допуска — 0.505 (0.605 — опечатка §7).
 */
import { describe, expect, it } from "vitest";
import { adjustForSplits } from "../chart-split-adjust";
import type { DailyCandle } from "../candles-aggregate";

function bar(date: string, close: number, volume?: number): DailyCandle {
  return { date, open: close * 0.98, high: close * 1.02, low: close * 0.96, close, volume };
}

describe("adjustForSplits (TD-61)", () => {
  it("К1: сплит 10:1 (Татнефть) — «до»-бары ÷10, объём ×10 (§3.4), после-бары не тронуты", () => {
    const candles: DailyCandle[] = [
      bar("2026-04-08", 3200, 100),
      bar("2026-04-09", 3196, 110),
      bar("2026-04-10", 3190, 90),
      bar("2026-04-17", 326, 1000), // гэп ÷9.8, объём ×10
      bar("2026-04-18", 330, 980),
    ];
    const result = adjustForSplits(candles);
    expect(result.adjustments).toEqual([
      { date: "2026-04-17", factor: 10, direction: "split", suspected: false },
    ]);
    expect(result.candles[0]?.close).toBeCloseTo(320, 6);
    expect(result.candles[0]?.open).toBeCloseTo(3200 * 0.98 / 10, 6);
    expect(result.candles[0]?.high).toBeCloseTo(3200 * 1.02 / 10, 6);
    expect(result.candles[0]?.low).toBeCloseTo(3200 * 0.96 / 10, 6);
    expect(result.candles[2]?.close).toBeCloseTo(319, 6);
    expect(result.candles[2]?.volume).toBe(900); // 90 × 10 (§3.4)
    // Бары с даты гэпа и позже — без изменений.
    expect(result.candles[3]).toEqual(candles[3]);
    expect(result.candles[4]).toEqual(candles[4]);
    // Последняя цена не двигается.
    expect(result.candles[result.candles.length - 1]?.close).toBe(330);
  });

  it("К2: честный обвал −50 % с объёмом ×1.2 — не сплит (объёмного подтверждения нет)", () => {
    const candles: DailyCandle[] = [
      bar("2026-01-05", 100, 500),
      bar("2026-01-06", 50, 600), // ×1.2 < требуемых ×1.4 для ÷2
    ];
    const result = adjustForSplits(candles);
    expect(result.adjustments).toEqual([]);
    expect(result.candles).toEqual(candles);
  });

  it("К3: честный обвал −90 % без роста объёма — не сплит", () => {
    const candles: DailyCandle[] = [
      bar("2026-01-05", 100, 500),
      bar("2026-01-06", 10, 550), // цена ÷10, объём вырос только ×1.1
    ];
    const result = adjustForSplits(candles);
    expect(result.adjustments).toEqual([]);
    expect(result.candles).toEqual(candles);
  });

  it("К4: консолидация 1:5 — «до»-гэпа бары ×5, объём ÷5, direction=reverse", () => {
    const candles: DailyCandle[] = [
      bar("2026-02-02", 20, 5000),
      bar("2026-02-03", 20, 4800),
      bar("2026-02-04", 100, 1000), // ×5, объём ÷5
      bar("2026-02-05", 101, 990),
    ];
    const result = adjustForSplits(candles);
    expect(result.adjustments).toEqual([
      { date: "2026-02-04", factor: 5, direction: "reverse", suspected: false },
    ]);
    expect(result.candles[0]?.close).toBe(100);
    expect(result.candles[0]?.volume).toBe(1000); // 5000 ÷ 5
    expect(result.candles[1]?.close).toBe(100);
    expect(result.candles[2]).toEqual(candles[2]); // после-гэпа не тронуты
    expect(result.candles[3]?.close).toBe(101); // последняя цена не изменилась
  });

  it("К5: два сплита каскадом — вся история в шкале последних баров, два события", () => {
    const candles: DailyCandle[] = [
      bar("2025-01-02", 100, 100),
      bar("2025-06-01", 50, 200), // сплит ×2
      bar("2026-03-01", 5, 2000), // сплит ×10
    ];
    const result = adjustForSplits(candles);
    expect(result.adjustments.map((a) => [a.date, a.factor, a.direction]))
      .toEqual([["2025-06-01", 2, "split"], ["2026-03-01", 10, "split"]]);
    // Первый бар: ÷2 (первый сплит), затем ÷10 (второй) → 5.
    expect(result.candles[0]?.close).toBeCloseTo(5, 6);
    expect(result.candles[0]?.volume).toBe(100 * 2 * 10);
    // Средний сегмент: только второй сплит → 50 ÷ 10 = 5.
    expect(result.candles[1]?.close).toBeCloseTo(5, 6);
    expect(result.candles[1]?.volume).toBe(200 * 10);
    expect(result.candles[2]).toEqual(candles[2]);
  });

  it("К6: ratio 0.505 внутри допуска ±5 % от ÷2 — сплит; 0.7 — нет", () => {
    const inside: DailyCandle[] = [
      bar("2026-01-05", 100, 500),
      bar("2026-01-06", 50.5, 1200), // 1/0.505 = 1.980, |1.980/2 − 1| ≈ 1 % ≤ 5 %
    ];
    expect(adjustForSplits(inside).adjustments).toEqual([
      { date: "2026-01-06", factor: 2, direction: "split", suspected: false },
    ]);
    const outside: DailyCandle[] = [
      bar("2026-01-05", 100, 500),
      bar("2026-01-06", 70, 1200), // 1/0.7 = 1.43 — не кратно 2 в ±5 %
    ];
    expect(adjustForSplits(outside).adjustments).toEqual([]);
  });

  it("К7: объём у гэп-бара отсутствует — корректировка применяется, suspected=true", () => {
    const candles: DailyCandle[] = [
      bar("2026-04-08", 3200, 100),
      { date: "2026-04-17", open: 320, high: 330, low: 315, close: 326 },
      bar("2026-04-18", 330, 980),
    ];
    const result = adjustForSplits(candles);
    expect(result.adjustments).toEqual([
      { date: "2026-04-17", factor: 10, direction: "split", suspected: true },
    ]);
    expect(result.candles[0]?.close).toBeCloseTo(320, 6);
    expect(result.candles[1]?.close).toBe(326);
  });

  it("К8: пустой ряд и один бар — без исключений, adjustments пустой", () => {
    expect(adjustForSplits([])).toEqual({ candles: [], adjustments: [] });
    const single = [bar("2026-01-05", 100, 500)];
    expect(adjustForSplits(single)).toEqual({ candles: single, adjustments: [] });
  });
});
