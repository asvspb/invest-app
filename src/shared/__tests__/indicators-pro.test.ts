import { describe, expect, it } from "vitest";
import { applyLag1SpikeCap } from "../indicators";
import { atrPro, rsiPro, volumePro } from "../indicators-pro";
import type { Candle } from "../indicators";

/** Ровный ряд: N баров с volume/tr = 100. */
function evenCloses(n: number, volume: number): Candle[] {
  return Array.from({ length: n }, (_, i) => ({
    date: `2026-01-${String(i + 1).padStart(2, "0")}`,
    open: 10, high: 10.5, low: 9.5, close: 10 + (i % 2), volume,
  }));
}

describe("applyLag1SpikeCap — Lag-1 без самозаражения", () => {
  it("спайк режется к базе ×3 и не раздувает свою базу", () => {
    const caps = applyLag1SpikeCap([...Array(21)].map(() => 100).map((v, i) => (i === 20 ? 10_000 : v)));
    expect(caps[20]).toMatchObject({ clean: 300, base: 100, isCapped: true });
    // На 22-м база осталась 100 (спайк не попал в окно) — 1000 тоже режется.
    const caps2 = applyLag1SpikeCap([...Array(22)].map((_, i) => (i === 20 ? 10_000 : i === 21 ? 1000 : 100)));
    expect(caps2[21]).toMatchObject({ clean: 300, base: 100, isCapped: true });
  });
  it("стартовый бар i=1: база = среднее уже очищенных, спайк срезается", () => {
    const caps = applyLag1SpikeCap([100, 1000]);
    expect(caps[1]).toMatchObject({ clean: 300, isCapped: true });
  });
  it("anti-zero-lockup: нулевой фон, первый объём проходит целиком", () => {
    const caps = applyLag1SpikeCap([...Array(21)].map((_, i) => (i === 20 ? 500 : 0)));
    expect(caps[20]).toMatchObject({ clean: 500, isCapped: false });
  });
});

describe("volumePro — устойчивый RVOL", () => {
  it("спайк не искажает базу: на 22-м баре base = 100, rvol = 2.0, tier high", () => {
    const candles = evenCloses(22, 100);
    candles[20]!.volume = 10_000;
    candles[21]!.volume = 200;
    const points = volumePro(candles);
    expect(points[21]).toMatchObject({ base: 100, rvol: 2.0, tier: "high" });
    // Спайк-бар: объём срезан в базе, но rvol считается по РЕАЛЬНОМУ объёму.
    expect(points[20]!.isCapped).toBe(true);
  });
  it("тонкий объём — tier low; пустой объём — []", () => {
    const candles = evenCloses(22, 100);
    candles[21]!.volume = 50;
    expect(volumePro(candles)[21]!.tier).toBe("low");
    expect(volumePro(evenCloses(25, 0))).toEqual([]);
  });
});

describe("rsiPro — Wilder + EMA9 + slope", () => {
  it("монотонный рост → 100, падение → 0, постоянная цена → 50", () => {
    const up = evenCloses(20, 100).map((c, i) => ({ ...c, close: 10 + i, high: 10 + i + 1, low: 10 + i - 1 }));
    expect(rsiPro(up).at(-1)!.value).toBe(100);
    const down = evenCloses(20, 100).map((c, i) => ({ ...c, close: 30 - i, high: 30 - i + 1, low: 30 - i - 1 }));
    expect(rsiPro(down).at(-1)!.value).toBe(0);
    const flat = evenCloses(20, 100).map((c) => ({ ...c, close: 10, high: 10.5, low: 9.5 }));
    expect(rsiPro(flat).at(-1)!.value).toBe(50);
  });
  it("signal — EMA9 по валидным точкам, slope = value − signal", () => {
    const up = evenCloses(30, 100).map((c, i) => ({ ...c, close: 10 + i, high: 10 + i + 1, low: 10 + i - 1 }));
    const last = rsiPro(up).at(-1)!;
    expect(last.value).not.toBeNull();
    expect(last.slope).toBeCloseTo(last.value! - last.signal!, 8);
    expect(rsiPro(evenCloses(10, 100)).every((p) => p.value === null)).toBe(true);
  });
});

describe("atrPro — Winsorized TR + VolRank", () => {
  it("гэп на 2-м баре: TR=10, но cap к базе (2×3) режет robustAtr до 4", () => {
    const candles: Candle[] = [
      { date: "d1", open: 100, high: 101, low: 99, close: 100, volume: 1 },
      { date: "d2", open: 105, high: 110, low: 105, close: 108, volume: 1 },
    ];
    const src = atrPro(candles, 2, 120, 3.0);
    expect(src[1]!.atr).toBeCloseTo((2 + 10) / 2, 8); // сырой ATR гэп видит
    expect(src[1]!.robustAtr).toBeCloseTo((2 + 6) / 2, 8); // winsorized: TR срезан к 2×3
  });
  it("разовый спайк TR срезается в robustAtr (robustAtr < atr)", () => {
    const candles = evenCloses(40, 100).map((c, i) =>
      i === 30 ? { ...c, open: 20, high: 60, low: 20, close: 55 } : c);
    const points = atrPro(candles);
    const after = points[35]!;
    expect(after.robustAtr!).toBeLessThan(after.atr!);
  });
  it("volRank: затухающая волатильность ≈ 0, устойчивый шторм ≈ 100", () => {
    // Затухающий размах: текущий atrPct — минимум окна → rank ≈ 0.
    const fading = Array.from({ length: 140 }, (_, i) => {
      const range = Math.max(0.1, 3 - i * 0.02);
      const close = 10 + i * 0.01;
      return { date: `d${i}`, open: close, high: close + range / 2, low: close - range / 2, close, volume: 100 };
    });
    const quiet = atrPro(fading).map((p) => p.volRank);
    expect(quiet[139]!).toBeLessThan(10);
    // Устойчивый шторм (15 баров ×5 размах) — Winsorized ослабляет и его,
    // поэтому на фоне затухающей волатильности rank ≈ 80, а не 100.
    const withStorm = fading.map((c, i) => (i >= 125 ? { ...c, high: c.high + 2.5, low: c.low - 2.5 } : c));
    const ranks = atrPro(withStorm).map((p) => p.volRank);
    expect(ranks[139]!).toBeGreaterThan(75);
    expect(ranks[139]!).toBeGreaterThan(quiet[139]! + 60);
  });
});
