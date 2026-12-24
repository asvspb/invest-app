import { describe, expect, it } from "vitest";
import type { VolumeProPoint } from "../indicators-pro";
import { evaluateConfluence, type ConfluenceContext } from "../chart-confluence";
import {
  applyLiveVolumeOverride, applyRvolPace, computeBarPace, effectiveRvol, getRvolPeriodForTf,
} from "../volume-rvol";

function point(date: string, over: Partial<VolumeProPoint> = {}): VolumeProPoint {
  return {
    date, volume: 100, base: 100, rvol: 1, tier: "normal", isUp: true, isCapped: false, ...over,
  };
}

describe("volume-rvol: периоды RVOL по ТФ", () => {
  it("D→20, W→13, M→12, Y→5", () => {
    expect(getRvolPeriodForTf("D")).toBe(20);
    expect(getRvolPeriodForTf("W")).toBe(13);
    expect(getRvolPeriodForTf("M")).toBe(12);
    expect(getRvolPeriodForTf("Y")).toBe(5);
  });
});

describe("volume-rvol: display-only live-оверлей объёма", () => {
  const series = [point("2026-12-22", { volume: 90 }), point("2026-12-23", { volume: 80 })];

  it("D + liveVolume=200, base=100 → rvol 2.0, tier high, input не мутируется", () => {
    const out = applyLiveVolumeOverride(series, { date: "2026-12-23", volume: 200, isUp: false }, "D");
    expect(out.at(-1)).toMatchObject({ date: "2026-12-23", volume: 200, rvol: 2.0, tier: "high", isUp: false });
    expect(series[1]).toMatchObject({ volume: 80, rvol: 1, isUp: true });
  });

  it("D без liveVolume: объём и rvol не зануляются, обновляется только цвет isUp", () => {
    const out = applyLiveVolumeOverride([point("2026-12-23", { volume: 80, rvol: 0.8, tier: "normal" })],
      { date: "2026-12-23", isUp: false }, "D");
    expect(out.at(-1)).toMatchObject({ volume: 80, rvol: 0.8, tier: "normal", isUp: false });
  });

  it("D новый пустой бар без liveVolume (volume=0) не добавляется в гистограмму", () => {
    const withEmpty = [...series, point("2026-12-24", { volume: 0, base: 100, rvol: 0, tier: "low" })];
    const out = applyLiveVolumeOverride(withEmpty, { date: "2026-12-24", isUp: true }, "D");
    expect(out).toHaveLength(2);
    expect(out.at(-1)?.date).toBe("2026-12-23");
  });

  it("D устаревшая дата игнорируется", () => {
    expect(applyLiveVolumeOverride(series, { date: "2026-12-20", volume: 500, isUp: false }, "D")).toBe(series);
  });

  it("W: дневной liveVolume не подменяет агрегат периода — только isUp", () => {
    const weekly = [point("2026-12-21", { volume: 500, rvol: 1, tier: "normal", isUp: true })];
    const out = applyLiveVolumeOverride(weekly, { date: "2026-12-23", volume: 200, isUp: false }, "W");
    expect(out.at(-1)).toMatchObject({ volume: 500, rvol: 1, tier: "normal", isUp: false });
  });

  it("W: дата вне последнего бакета не меняет ничего", () => {
    const weekly = [point("2026-12-21", { volume: 500 })];
    expect(applyLiveVolumeOverride(weekly, { date: "2026-12-28", volume: 200, isUp: false }, "W")).toBe(weekly);
  });
});


const but = (over: Partial<VolumeProPoint> = {}): VolumeProPoint => ({
  date: "2026-12-23", volume: 100, base: 100, rvol: 1, tier: "normal", isUp: true, isCapped: false, ...over,
});
const paced = (tf: "D" | "W" | "M" | "Y", date: string, now: string, over: Partial<VolumeProPoint> = {}) =>
  applyRvolPace([but({ date, ...over })], tf, new Date(now))[0]!;

describe("volume-rvol: pace-нормализация D", () => {
  it("10:15 MSK (guard): isIncomplete, paceGuard, paceRvol=null, tier normal даже при rvol 0.2", () => {
    const p = paced("D", "2026-12-23", "2026-12-23T07:15:00Z", { rvol: 0.2, tier: "low" });
    expect(p).toMatchObject({ isIncomplete: true, paceGuard: true, paceRvol: null, tier: "normal" });
  });

  it("10:30 MSK: 30/540 клампится к 1/6 → paceRvol = 0.25 / (1/6) = 1.5, tier normal", () => {
    const p = paced("D", "2026-12-23", "2026-12-23T07:30:00Z", { rvol: 0.25 });
    expect(p.paceRvol).toBeCloseTo(1.5, 4);
    expect(p).toMatchObject({ isIncomplete: true, paceGuard: false, tier: "normal" });
  });

  it("14:30 MSK (half): 0.8→1.6 normal; 0.95→1.9 high; 0.2→0.4 normal (штраф low подавлен)", () => {
    const now = "2026-12-23T11:30:00Z";
    expect(paced("D", "2026-12-23", now, { rvol: 0.8 }).paceRvol).toBeCloseTo(1.6, 6);
    expect(paced("D", "2026-12-23", now, { rvol: 0.8 }).tier).toBe("normal");
    expect(paced("D", "2026-12-23", now, { rvol: 0.95 })).toMatchObject({ tier: "high" });
    expect(paced("D", "2026-12-23", now, { rvol: 0.95 }).paceRvol).toBeCloseTo(1.9, 6);
    const low = paced("D", "2026-12-23", now, { rvol: 0.2, tier: "low" });
    expect(low.paceRvol).toBeCloseTo(0.4, 6);
    expect(low.tier).toBe("normal");
  });

  it("19:05 MSK (после закрытия): закрыт, tier low сохраняется", () => {
    const p = paced("D", "2026-12-23", "2026-12-23T16:05:00Z", { rvol: 0.4, tier: "low" });
    expect(p).toMatchObject({ isIncomplete: false, paceRvol: null, paceGuard: false, tier: "low" });
  });

  it("вчерашний бар закрыт", () => {
    const p = paced("D", "2026-12-22", "2026-12-23T08:00:00Z", { rvol: 0.4, tier: "low" });
    expect(p).toMatchObject({ isIncomplete: false, tier: "low" });
  });

  it("новостной прорыв в guard (rvol 2.0): tier high", () => {
    const p = paced("D", "2026-12-23", "2026-12-23T07:15:00Z", { rvol: 2.0 });
    expect(p).toMatchObject({ isIncomplete: true, paceGuard: true, paceRvol: null, tier: "high" });
  });
});

describe("volume-rvol: pace-нормализация W/M/Y", () => {
  it("W Пн 12:00 MSK: elapsedDays≈0.222 < 0.5 → guard; tier normal", () => {
    const pace = computeBarPace("W", "2026-12-21", new Date("2026-12-21T09:00:00Z"));
    expect(pace).toMatchObject({ isIncomplete: true, paceGuard: true, elapsedFraction: null });
    expect(paced("W", "2026-12-21", "2026-12-21T09:00:00Z", { rvol: 0.3, tier: "low" }).tier).toBe("normal");
  });

  it("W Ср 14:30 MSK: elapsedDays = 2.5/5 = 0.5 → paceRvol = 1.8, tier high", () => {
    const p = paced("W", "2026-12-21", "2026-12-23T11:30:00Z", { rvol: 0.9 });
    expect(p.paceRvol).toBeCloseTo(1.8, 6);
    expect(p).toMatchObject({ isIncomplete: true, paceGuard: false, tier: "high" });
  });

  it("W Сб (2026-12-26): закрыт", () => {
    const p = paced("W", "2026-12-21", "2026-12-26T10:00:00Z", { rvol: 1 });
    expect(p).toMatchObject({ isIncomplete: false, paceRvol: null });
  });

  it("M 2026-12-14 14:30 MSK: 9.5 / 23 ≈ 0.413043 → paceRvol ≈ 1.2105", () => {
    const p = paced("M", "2026-12-01", "2026-12-14T11:30:00Z", { rvol: 0.5 });
    expect(p.isIncomplete).toBe(true);
    expect(p.paceRvol).toBeCloseTo(0.5 / (9.5 / 23), 3);
    expect(p.paceRvol).toBeCloseTo(1.2105, 3);
  });

  it("Y 2026-01-05 12:00 MSK → guard; 2026-07-01 14:30 MSK (129.5/261, rvol 0.9) → paceRvol ≈ 1.8139, high", () => {
    const guard = computeBarPace("Y", "2026-01-01", new Date("2026-01-05T09:00:00Z"));
    expect(guard).toMatchObject({ isIncomplete: true, paceGuard: true });
    const p = paced("Y", "2026-01-01", "2026-07-01T11:30:00Z", { rvol: 0.9 });
    expect(p.paceRvol).toBeCloseTo(0.9 / (129.5 / 261), 3);
    expect(p.paceRvol).toBeCloseTo(1.8139, 3);
    expect(p.tier).toBe("high");
  });
});

describe("volume-rvol: effectiveRvol", () => {
  it("закрытый → raw; paceRvol → pace; guard low → null; guard high → rvol", () => {
    expect(effectiveRvol(but({ rvol: 0.4 }))).toBe(0.4);
    expect(effectiveRvol(but({ isIncomplete: true, rvol: 0.5, paceRvol: 1.6 }))).toBe(1.6);
    expect(effectiveRvol(but({ isIncomplete: true, rvol: 0.2, paceGuard: true }))).toBeNull();
    expect(effectiveRvol(but({ isIncomplete: true, rvol: 2.0, paceGuard: true }))).toBe(2.0);
    expect(effectiveRvol(undefined)).toBeNull();
  });
});

describe("evaluateConfluence: неполный бар не штрафуется weak_rally_conflict", () => {
  const baseCtx = (over: Partial<ConfluenceContext>): ConfluenceContext => ({
    axes: [], close: 100, ema: 99, sma200v: 90, rsi: 60, rsiSlope: 1, rsi20Ago: 58, close20Ago: 95,
    maxHigh20: 105, minLow20: 90, distAtr: 0.5, volRank: 40, isFlat: false,
    hasVolume: true, volumeTone: "bullish", flowZScore: 0.8, rvol: 1.2, volumeIncomplete: false,
    supertrend: null, donchian: null, bb: null, mansfieldPct: null, ...over,
  });

  it("rvol 0.4 + rsiSlope < 0 у максимума: конфликт есть на закрытом баре и подавлен на неполном", () => {
    const closed = baseCtx({ close: 104, maxHigh20: 105, ema: 99, rvol: 0.4, rsiSlope: -1, volumeIncomplete: false });
    expect(evaluateConfluence(closed).map((i) => i.id)).toContain("weak_rally_conflict");
    const incomplete = baseCtx({ close: 104, maxHigh20: 105, ema: 99, rvol: 0.4, rsiSlope: -1, volumeIncomplete: true });
    expect(evaluateConfluence(incomplete).map((i) => i.id)).not.toContain("weak_rally_conflict");
  });
});

describe("volume-rvol: новый дневной бар с liveVolume (задел под VOLTODAY)", () => {
  it("D override.date > last.date и lv>0 → добавляет бар с base = last.base", () => {
    const series = [point("2026-12-23", { volume: 90, base: 120 })];
    const out = applyLiveVolumeOverride(series, { date: "2026-12-24", volume: 240, isUp: true }, "D");
    expect(out).toHaveLength(2);
    expect(out[1]).toMatchObject({ date: "2026-12-24", volume: 240, base: 120, rvol: 2.0, tier: "high", isUp: true });
    expect(series).toHaveLength(1);
  });
});

import { volumePro, type VolumeProPoint as VPoint } from "../indicators-pro";
import { signalAt } from "../chart-backtest-signals";
import { DEFAULT_BACKTEST_CONFIG } from "../chart-backtest-types";
import type { Candle } from "../indicators";

const bar = (i: number, volume?: number): Candle => ({
  date: `d${String(i).padStart(3, "0")}`, open: 100, high: 101, low: 99, close: 100,
  ...(volume !== undefined ? { volume } : {}),
});

describe("M1–M3: missing-volume семантика volumePro", () => {
  it("M1: отсутствующий объём (undefined) → hasVolume false, а истинный 0 → low", () => {
    const candles = [...Array.from({ length: 20 }, (_, i) => bar(i, 100)), bar(20), bar(21, 0), bar(22, 150)];
    const pts = volumePro(candles);
    expect(pts[20]).toMatchObject({ hasVolume: false, volume: 0, base: null, rvol: null, tier: "normal" });
    expect(pts[21]).toMatchObject({ hasVolume: true, volume: 0, base: 100, rvol: 0, tier: "low" });
    expect(pts[22]).toMatchObject({ hasVolume: true, base: 100, rvol: 1.5, tier: "normal" });
  });

  it("M2: 40 пропусков подряд не засоряют Lag-1 медиану (base=100, rvol=2.0, high)", () => {
    const candles = [
      ...Array.from({ length: 20 }, (_, i) => bar(i, 100)),
      ...Array.from({ length: 40 }, (_, i) => bar(20 + i)),
      bar(60, 200),
    ];
    const last = volumePro(candles).at(-1)!;
    expect(last).toMatchObject({ hasVolume: true, base: 100, rvol: 2.0, tier: "high" });
  });

  it("M3: все бары без объёма или с 0 → []", () => {
    expect(volumePro([bar(0), bar(1, 0)])).toEqual([]);
    expect(volumePro([bar(0), bar(1)])).toEqual([]);
  });
});

describe("M4: pace/effective/live/confluence/backtest на hasVolume=false", () => {
  const missingPoint = (over: Partial<VPoint> = {}): VPoint => ({
    date: "2026-12-23", volume: 0, base: null, rvol: null, tier: "normal", isUp: true, isCapped: false, hasVolume: false, ...over,
  });

  it("applyRvolPace на hasVolume false → paceRvol null, tier normal (даже в неполном окне)", () => {
    const out = applyRvolPace([missingPoint({ rvol: 0, tier: "low" })], "D", new Date("2026-12-23T11:30:00Z"));
    expect(out[0]).toMatchObject({ paceRvol: null, tier: "normal", hasVolume: false });
  });

  it("effectiveRvol на hasVolume false → null", () => {
    expect(effectiveRvol(missingPoint({ rvol: 0 }))).toBeNull();
  });

  it("applyLiveVolumeOverride: без lv сохраняет hasVolume false и длину; с lv=200 → hasVolume true, base из прошлого", () => {
    const basePts: VPoint[] = [
      { date: "2026-12-22", volume: 100, base: 100, rvol: 1, tier: "normal", isUp: true, isCapped: false, hasVolume: true },
      missingPoint({ date: "2026-12-23" }),
    ];
    const noLv = applyLiveVolumeOverride(basePts, { date: "2026-12-23", isUp: false }, "D");
    expect(noLv).toHaveLength(2);
    expect(noLv[1]).toMatchObject({ hasVolume: false, isUp: false });
    const withLv = applyLiveVolumeOverride(basePts, { date: "2026-12-23", volume: 200, isUp: true }, "D");
    expect(withLv[1]).toMatchObject({ hasVolume: true, volume: 200, base: 100, rvol: 2.0, tier: "high" });
  });

  it("evaluateConfluence: hasVolume false → weak_rally_conflict не срабатывает", () => {
    const ctx: ConfluenceContext = {
      axes: [], close: 104, ema: 99, sma200v: 90, rsi: 60, rsiSlope: -1, rsi20Ago: 58, close20Ago: 95,
      maxHigh20: 105, minLow20: 90, distAtr: 0.5, volRank: 40, isFlat: false,
      hasVolume: true, volumeTone: "bullish", flowZScore: 0, rvol: null, volumeIncomplete: false, volumeMissing: true,
      supertrend: null, donchian: null, bb: null, mansfieldPct: null,
    };
    expect(evaluateConfluence(ctx).map((i) => i.id)).not.toContain("weak_rally_conflict");
    expect(evaluateConfluence({ ...ctx, rvol: 0.4, volumeMissing: false }).map((i) => i.id)).toContain("weak_rally_conflict");
  });

  it("chart-backtest-signals: hasVolume false не блокирует пробой при useRvolFilter", () => {
    const cfg = { ...DEFAULT_BACKTEST_CONFIG, entrySystem: "breakout" as const, useSma200Filter: false,
      useObvFilter: false, useRvolFilter: true, useAntiChase: false, useFlatFilter: false, useRsFilter: false, allowShort: false };
    const candle = { date: "d0", open: 100, high: 101, low: 99, close: 100 };
    const mkCtx = (vol: VPoint) => ({
      st: [{ date: "d0", value: 99, dir: 1 as const, effAtr: 1, flipped: false }],
      dc: [{ date: "d0", entryHigh: null, entryLow: null, exitHigh: 100, exitLow: 95, mid: null, posPct: null, bullBreak: true, bearBreak: false, isDropOff: false }],
      ema20: [{ date: "d0", value: 100 }], sma200: [{ date: "d0", value: 100 }],
      rsi: [{ date: "d0", value: 50, signal: 49, slope: 0 }],
      atr: [{ date: "d0", atr: 1, robustAtr: 1, atrPct: 1, volRank: 50, effAtr: 1 }],
      volume: [vol], obv: null, mansfield: undefined, hasVolBars: [true],
    });
    const missing = signalAt(0, [candle], mkCtx(missingPoint({ date: "d0" })), cfg);
    expect(missing).toMatchObject({ entry: "long", reason: "breakout" });
    const low = signalAt(0, [candle], mkCtx({ ...missingPoint({ date: "d0" }), hasVolume: true, volume: 0, base: 100, rvol: 0, tier: "low" }), cfg);
    expect(low.entry).toBeNull();
  });
});
