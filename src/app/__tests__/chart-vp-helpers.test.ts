import { describe, expect, it } from "vitest";
import type { VpCandle } from "@shared/volume-profile-types";
import type { LiveQuote } from "@shared/quote-merge";
import { applyLiveDailyQuote } from "../components/chart-vp-daily";
import { contrastTextColor } from "../components/chart-vp-render";

const daily: VpCandle[] = [
  { date: "2026-12-23", open: 100, high: 105, low: 99, close: 104, volume: 1000 },
  { date: "2026-12-24", open: 104, high: 106, low: 102, close: 105, volume: 1500 },
];

function quote(patch: Partial<LiveQuote> = {}): LiveQuote {
  return { ticker: "SBER.TQBR", date: "2026-12-24", open: 104, high: 108, low: 101, close: 107, volume: 2000, ...patch };
}

describe("chart-vp-daily: живой дневной бар в копии sub-bar ряда", () => {
  it("тот же день: high/low/close/volume обновляются, исходный кеш не мутируется", () => {
    const merged = applyLiveDailyQuote(daily, quote());
    expect(merged).toHaveLength(2);
    expect(merged[1]).toEqual({ date: "2026-12-24", open: 104, high: 108, low: 101, close: 107, volume: 2000 });
    expect(daily[1]).toEqual({ date: "2026-12-24", open: 104, high: 106, low: 102, close: 105, volume: 1500 });
    expect(merged).not.toBe(daily);
  });

  it("новый день: бар добавляется в конец копии", () => {
    const merged = applyLiveDailyQuote(daily, quote({ date: "2026-12-25", open: 107, high: 109, low: 106, close: 108, volume: 500 }));
    expect(merged).toHaveLength(3);
    expect(merged[2]).toEqual({ date: "2026-12-25", open: 107, high: 109, low: 106, close: 108, volume: 500 });
    expect(daily).toHaveLength(2);
  });

  it("устаревшая дата: ряд не меняется", () => {
    const merged = applyLiveDailyQuote(daily, quote({ date: "2026-12-20" }));
    expect(merged).toEqual(daily);
  });

  it("без volume в quote объём прошлого бара сохраняется", () => {
    const q = quote();
    delete (q as { volume?: number }).volume;
    const merged = applyLiveDailyQuote(daily, q);
    expect(merged[1]?.volume).toBe(1500);
  });
});

describe("chart-vp-render: контраст меток оси POC/VAH/VAL", () => {
  it("тёмный фон → белый текст, светлый фон → тёмный текст", () => {
    expect(contrastTextColor("#1d4ed8")).toBe("#ffffff");
    expect(contrastTextColor("#f59e0b")).toBe("#0f172a");
    expect(contrastTextColor("#ffffff")).toBe("#0f172a");
    expect(contrastTextColor("#000000")).toBe("#ffffff");
    expect(contrastTextColor("bad")).toBe("#ffffff");
  });
});

import { computeVolumeProfile } from "@shared/volume-profile";
import { vpLegendOf } from "../components/chart-vp-layout";

describe("M6: Volume Profile — неполный объём", () => {
  it("10 баров (7 с объёмом, 3 без) → volumeBarCount 7 и пометка в легенде", () => {
    const candles = Array.from({ length: 10 }, (_, i) => ({
      date: `2026-12-${String(i + 1).padStart(2, "0")}`, open: 100, high: 101, low: 99, close: 100,
      ...(i < 7 ? { volume: 100 } : {}),
    }));
    const profile = computeVolumeProfile(candles, {
      binning: { mode: "rows", rowCount: 4 }, distribution: "uniform", deltaMode: "polarity", valueAreaPct: 70,
    });
    expect(profile.status).toBe("ok");
    expect(profile.barCount).toBe(10);
    expect(profile.volumeBarCount).toBe(7);
    const legend = vpLegendOf({ segments: [{ profile, fromDate: null, toDate: null }], pickerDates: [] }, "vpvr");
    expect(legend.text).toContain("неполн. объём (7/10)");
  });
});
