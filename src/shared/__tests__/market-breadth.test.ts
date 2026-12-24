import { describe, expect, it } from "vitest";
import type { DailyCandle } from "../candles-aggregate";
import { computeMarketBreadth } from "../market-breadth";
import { computeSyntheticDailySeries, getSyntheticSpec } from "../synthetic-series";
import { BREADTH_GUIDE_TEXT, BREADTH_STATUS_LABELS } from "../market-breadth";

const DAYS = 210;

function dateAt(i: number): string {
  return new Date(Date.UTC(2026, 0, 1) + i * 86_400_000).toISOString().slice(0, 10);
}

function series(days: number, valueFn: (i: number) => number): DailyCandle[] {
  return Array.from({ length: days }, (_, i) => {
    const v = valueFn(i);
    return { date: dateAt(i), open: v, high: v, low: v, close: v };
  });
}

function basket(growers: number, fallers: number, days = DAYS): Record<string, DailyCandle[]> {
  const out: Record<string, DailyCandle[]> = {};
  for (let k = 0; k < growers + fallers; k += 1) {
    const growing = k < growers;
    out[`T${k}.TQBR`] = series(days, (i) => (growing ? 100 + i : 310 - i));
  }
  return out;
}

describe("SYN:EXPORT_DOMESTIC (ED1–ED3)", () => {
  const spec = getSyntheticSpec("SYN:EXPORT_DOMESTIC")!;

  function daily(values: Record<string, number>): DailyCandle[] {
    return computeSyntheticDailySeries(spec, {
      MOEXOG: series(1, () => values.MOEXOG!),
      MOEXMM: series(1, () => values.MOEXMM!),
      MOEXFN: series(1, () => values.MOEXFN!),
      MOEXEU: series(1, () => values.MOEXEU!),
      MOEXCN: series(1, () => values.MOEXCN!),
    });
  }

  it("ED1: база 8000/2000/4000/2000/8000 → 100.00", () => {
    expect(spec.numeratorCount).toBe(2);
    const pts = daily({ MOEXOG: 8000, MOEXMM: 2000, MOEXFN: 4000, MOEXEU: 2000, MOEXCN: 8000 });
    expect(pts).toHaveLength(1);
    expect(pts[0]!.close).toBeCloseTo(100, 6);
  });

  it("ED2: равные лог-веса — 16000/1000 → 100.00; удвоение MOEXEU → 79.37", () => {
    const pts = daily({ MOEXOG: 16000, MOEXMM: 1000, MOEXFN: 4000, MOEXEU: 2000, MOEXCN: 8000 });
    expect(pts[0]!.close).toBeCloseTo(100, 6);
    const doubled = daily({ MOEXOG: 16000, MOEXMM: 1000, MOEXFN: 4000, MOEXEU: 4000, MOEXCN: 8000 });
    expect(doubled[0]!.close).toBeCloseTo(100 / Math.cbrt(2), 6);
    expect(doubled[0]!.close.toFixed(2)).toBe("79.37");
  });

  it("ED3: невалидная нога (<= 0 или отсутствует) — точка отбрасывается", () => {
    const zeroLeg = computeSyntheticDailySeries(spec, {
      MOEXOG: series(1, () => 8000),
      MOEXMM: series(1, () => 0),
      MOEXFN: series(1, () => 4000),
      MOEXEU: series(1, () => 2000),
      MOEXCN: series(1, () => 8000),
    });
    expect(zeroLeg).toHaveLength(0);
    const missingLeg = computeSyntheticDailySeries(spec, {
      MOEXOG: series(1, () => 8000),
      MOEXMM: series(1, () => 2000),
      MOEXFN: series(1, () => 4000),
      MOEXCN: series(1, () => 8000),
    });
    expect(missingLeg).toHaveLength(0);
  });
});

describe("computeMarketBreadth (B1–B5)", () => {
  const imoexUp = series(DAYS, (i) => 2800 + i * 2);
  const imoexDown = series(DAYS, (i) => 3000 - i * 2);

  it("B1: широкий рост — 70/70, A/D 7/3, adLine 836, aligned_strong", () => {
    const snap = computeMarketBreadth(imoexUp, basket(7, 3), 25);
    const last = snap.latest!;
    expect(last.pctAboveSma50).toBe(70);
    expect(last.pctAboveSma200).toBe(70);
    expect(last.advances).toBe(7);
    expect(last.declines).toBe(3);
    expect(last.adLine).toBe(836);
    expect(last.status).toBe("aligned_strong");
    expect(last.statusLabel).toBe(BREADTH_STATUS_LABELS.aligned_strong);
    expect(snap.loadedTickers).toBe(10);
    expect(snap.totalTickers).toBe(25);
  });

  it("B2: медвежья дивергенция — IMOEX у 60-д. максимума, 30 % выше SMA50", () => {
    const snap = computeMarketBreadth(imoexUp, basket(3, 7), 25);
    const last = snap.latest!;
    expect(last.pctAboveSma50).toBe(30);
    expect(last.imoexPos60dPct).toBeGreaterThanOrEqual(90);
    expect(last.status).toBe("bearish_divergence");
  });

  it("B3: бычья дивергенция — IMOEX у 60-д. минимума, 70 % выше SMA50", () => {
    const snap = computeMarketBreadth(imoexDown, basket(7, 3), 25);
    const last = snap.latest!;
    expect(last.pctAboveSma50).toBe(70);
    expect(last.imoexPos60dPct).toBeLessThanOrEqual(10);
    expect(last.status).toBe("bullish_divergence");
  });

  it("B4: 52W H/L — 6 на максимуме, 3 на минимуме, плоская не считается", () => {
    const flat = series(260, () => 100);
    const constituents = {
      ...basket(6, 3, 260),
      "T9.TQBR": flat,
    };
    // Растущие 6 + падающие 3 + плоская 1 = 10 бумаг на 260 днях.
    const snap = computeMarketBreadth(series(260, (i) => 2800 + i), constituents, 25);
    const last = snap.latest!;
    expect(last.hlEligible).toBe(10);
    expect(last.newHighs52w).toBe(6);
    expect(last.newLows52w).toBe(3);
  });

  it("B5: 9 бумаг (< 10) — метрики null, статус insufficient", () => {
    const snap = computeMarketBreadth(imoexUp, basket(5, 4), 25);
    const last = snap.latest!;
    expect(last.pctAboveSma50).toBeNull();
    expect(last.pctAboveSma200).toBeNull();
    expect(last.status).toBe("insufficient");
  });

  it("history ограничена 252 точками и идёт по датам по возрастанию", () => {
    const snap = computeMarketBreadth(series(300, (i) => 2800 + i), basket(7, 3, 300), 25);
    expect(snap.history.length).toBeLessThanOrEqual(252);
    expect(snap.history.at(-1)!.date >= snap.history[0]!.date).toBe(true);
  });
});

describe("B6: regex-замок тона (0 торговых рекомендаций)", () => {
  it("тексты статусов и гайда без торговых глаголов", () => {
    const all = [...Object.values(BREADTH_STATUS_LABELS), BREADTH_GUIDE_TEXT].join(" ");
    expect(all).not.toMatch(
      /покупай|продавай|фиксируй|сокращай|докупи|рекомендуем|советую|держите|покупать|продавать|входить|фиксировать|бери|скидывай/i,
    );
  });
});
