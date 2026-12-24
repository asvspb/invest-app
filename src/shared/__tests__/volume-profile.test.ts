import { describe, expect, it } from "vitest";
import {
  computeSessionProfiles, computeVolumeProfile, getSessionKey, sliceCandlesByDateRange,
  splitSessionRanges, triCdf, vpBucketEndDate,
} from "../volume-profile";
import type { VpCandle, VpConfig } from "../volume-profile-types";

const baseConfig = (patch: Partial<VpConfig> = {}): VpConfig => ({
  binning: { mode: "rows", rowCount: 4 },
  distribution: "uniform",
  deltaMode: "polarity",
  valueAreaPct: 70,
  ...patch,
});

const bars = (rows: Array<[string, number, number, number, number, number]>): VpCandle[] =>
  rows.map(([date, open, high, low, close, volume]) => ({ date, open, high, low, close, volume }));

describe("volume-profile: асимметричный Uniform + Polarity + VA 70%", () => {
  const candles = bars([
    ["2026-11-02", 100, 120, 100, 118, 100],
    ["2026-11-03", 119, 120, 110, 112, 200],
    ["2026-11-04", 122, 130, 120, 128, 120],
    ["2026-11-05", 138, 140, 130, 132, 80],
  ]);
  const result = computeVolumeProfile(candles, baseConfig());

  it("объёмы корзин и дельта сходятся с ручным эталоном", () => {
    expect(result.status).toBe("ok");
    expect(result.totalVolume).toBe(500);
    expect(result.bins.map((b) => [b.priceLow, b.priceHigh])).toEqual([[100, 110], [110, 120], [120, 130], [130, 140]]);
    expect(result.bins.map((b) => b.totalVol)).toEqual([50, 250, 120, 80]);
    expect(result.bins.map((b) => b.upVol)).toEqual([50, 50, 120, 0]);
    expect(result.bins.map((b) => b.downVol)).toEqual([0, 200, 0, 80]);
    expect(result.bins.map((b) => b.delta)).toEqual([50, -150, 120, -80]);
  });

  it("POC/VAH/VAL и Value Area", () => {
    expect(result.pocIndex).toBe(1);
    expect(result.poc).toBe(115);
    expect(result.val).toBe(110);
    expect(result.vah).toBe(130);
    expect(result.vaVolume).toBe(370);
    expect(result.vaShare).toBeCloseTo(0.74, 10);
    expect(result.bins.map((b) => b.inValueArea)).toEqual([false, true, true, false]);
    expect(result.fromDate).toBe("2026-11-02");
    expect(result.toDate).toBe("2026-11-05");
    expect(result.barCount).toBe(4);
  });
});

describe("volume-profile: Triangular CDF к typical price", () => {
  it("симметричный бар → [50, 150, 150, 50]", () => {
    const result = computeVolumeProfile(
      bars([["2026-11-02", 100, 140, 100, 120, 400]]),
      baseConfig({ distribution: "triangular" }),
    );
    expect(result.bins.map((b) => b.totalVol)).toEqual([50, 150, 150, 50]);
    expect(result.totalVolume).toBe(400);
  });

  it("скошенный бар → [50, 150, 100], poc = 115", () => {
    const result = computeVolumeProfile(
      bars([["2026-11-02", 100, 130, 100, 130, 300]]),
      baseConfig({ binning: { mode: "rows", rowCount: 3 }, distribution: "triangular" }),
    );
    const vols = result.bins.map((b) => b.totalVol);
    [50, 150, 100].forEach((expected, i) => expect(vols[i]).toBeCloseTo(expected, 9));
    expect(result.poc).toBe(115);
  });
});

describe("volume-profile: triCdf вырожденный край (мода ≈ low/high)", () => {
  it("мода у lower edge: CDF внутри (low, mode] → 0, а не 1", () => {
    const low = 100, high = 140, mode = low + 1e-13;
    const p = low + 5e-14; // low < p <= mode
    expect(triCdf(p, low, high, mode)).toBe(0);
    expect(triCdf(low, low, high, mode)).toBe(0);
  });

  it("мода у upper edge: CDF внутри (mode, high) → 1, а не 0", () => {
    const low = 100, high = 140, mode = high - 1e-13;
    const p = high - 5e-14; // mode < p < high
    expect(triCdf(p, low, high, mode)).toBe(1);
    expect(triCdf(high, low, high, mode)).toBe(1);
  });

  it("обычная симметричная мода: середина = 0.5", () => {
    expect(triCdf(120, 100, 140, 120)).toBeCloseTo(0.5, 12);
  });
});

describe("volume-profile: Polarity vs CLV на доджи", () => {
  const doji = bars([["2026-11-02", 115, 120, 100, 115, 100]]);
  const oneBin = (mode: VpConfig["deltaMode"]): VpConfig => baseConfig({
    binning: { mode: "rows", rowCount: 1 }, deltaMode: mode,
  });

  it("hydrated: полярность без prevClose → 50/50, CLV → 75/25", () => {
    const pol = computeVolumeProfile(doji, oneBin("polarity"));
    expect(pol.bins[0]!.upVol).toBe(50);
    expect(pol.bins[0]!.downVol).toBe(50);
    expect(pol.bins[0]!.delta).toBe(0);
    const clv = computeVolumeProfile(doji, oneBin("clv"));
    expect(clv.bins[0]!.upVol).toBe(75);
    expect(clv.bins[0]!.downVol).toBe(25);
    expect(clv.bins[0]!.delta).toBe(50);
  });

  it("hydrated: полярность с prevClose=110 → 100/0", () => {
    const prev = bars([
      ["2026-11-01", 110, 111, 109, 110, 0],
      ["2026-11-02", 115, 120, 100, 115, 100],
    ]);
    const result = computeVolumeProfile(prev, oneBin("polarity"));
    expect(result.bins[0]!.upVol).toBe(100);
    expect(result.bins[0]!.downVol).toBe(0);
  });
});

describe("volume-profile: tickSize и коалесценция", () => {
  it("[100.3, 102.7], tickSize=1 → 3 корзины, stepCoalesced=false", () => {
    const result = computeVolumeProfile(
      bars([["2026-11-02", 100.3, 102.7, 100.3, 102, 100]]),
      baseConfig({ binning: { mode: "ticks", tickSize: 1 } }),
    );
    expect(result.bins.map((b) => [b.priceLow, b.priceHigh])).toEqual([[100, 101], [101, 102], [102, 103]]);
    expect(result.effectiveStep).toBe(1);
    expect(result.stepCoalesced).toBe(false);
  });

  it("[0, 1000], tickSize=1 → effectiveStep=4, 250 корзин, stepCoalesced=true", () => {
    const result = computeVolumeProfile(
      bars([["2026-11-02", 0, 1000, 0, 1000, 1000]]),
      baseConfig({ binning: { mode: "ticks", tickSize: 1 } }),
    );
    expect(result.effectiveStep).toBe(4);
    expect(result.bins).toHaveLength(250);
    expect(result.stepCoalesced).toBe(true);
  });
});

describe("volume-profile: edge cases и инварианты", () => {
  it("пустой набор → empty", () => {
    const result = computeVolumeProfile([], baseConfig());
    expect(result.status).toBe("no_volume");
    expect(result.reason).toBe("empty");
    expect(result.bins).toEqual([]);
  });

  it("null/NaN/нулевой объём → zero_volume", () => {
    const candles: VpCandle[] = [
      { date: "2026-11-02", open: 1, high: 2, low: 1, close: 2, volume: null },
      { date: "2026-11-03", open: 1, high: 2, low: 1, close: 2, volume: NaN },
      { date: "2026-11-04", open: 1, high: 2, low: 1, close: 2, volume: 0 },
    ];
    const result = computeVolumeProfile(candles, baseConfig());
    expect(result.status).toBe("no_volume");
    expect(result.reason).toBe("zero_volume");
    expect(result.bins).toEqual([]);
  });

  it("плоский бар O=H=L=C=250 → 1 корзина, poc=val=vah=250, vaShare=1", () => {
    const result = computeVolumeProfile(
      bars([["2026-11-02", 250, 250, 250, 250, 1000]]),
      baseConfig({ binning: { mode: "rows", rowCount: 48 } }),
    );
    expect(result.status).toBe("ok");
    expect(result.bins).toHaveLength(1);
    expect(result.poc).toBe(250);
    expect(result.val).toBe(250);
    expect(result.vah).toBe(250);
    expect(result.vaShare).toBe(1);
    expect(result.totalVolume).toBe(1000);
  });

  it("перепутанные L > H нормализуются без отрицательных весов", () => {
    const result = computeVolumeProfile(
      bars([["2026-11-02", 100, 100, 120, 110, 100]]),
      baseConfig(),
    );
    expect(result.status).toBe("ok");
    expect(result.bins.every((b) => b.totalVol >= 0)).toBe(true);
    expect(result.totalVolume).toBe(100);
    expect(result.priceMin).toBe(100);
    expect(result.priceMax).toBe(120);
  });

  it("на 500 свечах: масса сохраняется, val <= poc <= vah, vaShare >= vaPct/100", () => {
    const candles: VpCandle[] = [];
    let price = 100;
    for (let i = 0; i < 500; i += 1) {
      const open = price;
      const delta = Math.sin(i / 7) * 3 + Math.cos(i / 13) * 2;
      price = Math.max(50, price + delta);
      const close = price;
      const high = Math.max(open, close) + 1.5;
      const low = Math.min(open, close) - 1.5;
      const date = new Date(Date.UTC(2024, 0, 1) + i * 86_400_000).toISOString().slice(0, 10);
      candles.push({ date, open, high, low, close, volume: 1000 + (i % 17) * 50 });
    }
    const config = baseConfig({ binning: { mode: "rows", rowCount: 48 }, distribution: "triangular", deltaMode: "clv", valueAreaPct: 70 });
    const result = computeVolumeProfile(candles, config);
    const sumBins = result.bins.reduce((sum, b) => sum + b.totalVol, 0);
    const totalVol = candles.reduce((sum, c) => sum + (c.volume ?? 0), 0);
    expect(Math.abs(sumBins - totalVol)).toBeLessThan(1e-6);
    expect(result.totalVolume).toBe(totalVol);
    expect(result.val!).toBeLessThanOrEqual(result.poc!);
    expect(result.poc!).toBeLessThanOrEqual(result.vah!);
    expect(result.vaShare).toBeGreaterThanOrEqual(0.7 - 1e-12);
  });
});

describe("volume-profile: SVP сессии и таймзоны", () => {
  it("3 месяца → 3 независимых профиля", () => {
    const candles = bars([
      ["2026-10-05", 100, 110, 100, 105, 100],
      ["2026-10-20", 105, 115, 105, 110, 200],
      ["2026-11-03", 110, 120, 110, 115, 150],
      ["2026-12-07", 115, 125, 115, 120, 250],
      ["2026-12-15", 120, 130, 120, 125, 350],
    ]);
    const result = computeSessionProfiles(candles, baseConfig(), "month", "Europe/Moscow");
    expect(result.map((r) => r.sessionKey)).toEqual(["2026-10", "2026-11", "2026-12"]);
    expect(result.map((r) => r.profile.totalVolume)).toEqual([300, 150, 600]);
    expect(result.map((r) => r.profile.barCount)).toEqual([2, 1, 2]);
  });

  it("кварталы и годы", () => {
    const candles = bars([
      ["2026-01-10", 100, 110, 100, 105, 100],
      ["2026-04-10", 100, 110, 100, 105, 100],
      ["2026-12-20", 100, 110, 100, 105, 100],
      ["2027-01-05", 100, 110, 100, 105, 100],
    ]);
    expect(splitSessionRanges(candles, "quarter").map((r) => r.sessionKey)).toEqual(["2026-Q1", "2026-Q2", "2026-Q4", "2027-Q1"]);
    expect(splitSessionRanges(candles, "year").map((r) => r.sessionKey)).toEqual(["2026", "2027"]);
  });

  it("бар 21:30 UTC: Europe/Moscow → следующий день (00:30 MSK), UTC → текущий", () => {
    const ts = Date.parse("2026-11-18T21:30:00Z") / 1000;
    const candle: VpCandle = { date: "2026-11-18", time: ts, open: 1, high: 2, low: 1, close: 2, volume: 10 };
    expect(getSessionKey(candle, "day", "Europe/Moscow")).toBe("2026-11-19");
    expect(getSessionKey(candle, "day", "UTC")).toBe("2026-11-18");
    expect(getSessionKey(candle, "month", "Europe/Moscow")).toBe("2026-11");
  });

  it("смены MOEX: 10:00–18:59 основная, 19:00–23:59 вечерняя (MSK)", () => {
    const mainTs = Date.parse("2026-11-18T12:00:00+03:00") / 1000;
    const eveningTs = Date.parse("2026-11-18T21:00:00+03:00") / 1000;
    const mainCandle: VpCandle = { date: "2026-11-18", time: mainTs, open: 1, high: 2, low: 1, close: 2, volume: 10 };
    const eveCandle: VpCandle = { date: "2026-11-18", time: eveningTs, open: 1, high: 2, low: 1, close: 2, volume: 10 };
    expect(getSessionKey(mainCandle, "moex_main", "Europe/Moscow")).toBe("2026-11-18 main");
    expect(getSessionKey(eveCandle, "moex_main", "Europe/Moscow")).toBe("2026-11-18 evening");
    expect(getSessionKey(mainCandle, "moex_evening", "Europe/Moscow")).toBe("2026-11-18 main");
    expect(getSessionKey(eveCandle, "moex_evening", "Europe/Moscow")).toBe("2026-11-18 evening");
  });
});

describe("volume-profile: срезы по датам и границы бакетов", () => {
  const candles = bars([
    ["2026-11-02", 1, 2, 1, 2, 10],
    ["2026-11-03", 1, 2, 1, 2, 10],
    ["2026-11-04", 1, 2, 1, 2, 10],
    ["2026-11-05", 1, 2, 1, 2, 10],
  ]);

  it("границы включительные, null = открытая сторона", () => {
    expect(sliceCandlesByDateRange(candles, "2026-11-03", "2026-11-04").map((c) => c.date)).toEqual(["2026-11-03", "2026-11-04"]);
    expect(sliceCandlesByDateRange(candles, "2026-11-04", null).map((c) => c.date)).toEqual(["2026-11-04", "2026-11-05"]);
    expect(sliceCandlesByDateRange(candles, null, "2026-11-03").map((c) => c.date)).toEqual(["2026-11-02", "2026-11-03"]);
    expect(sliceCandlesByDateRange(candles, "2026-12-01", null)).toEqual([]);
    expect(sliceCandlesByDateRange([], null, null)).toEqual([]);
  });

  it("конец бакета W/M/Y", () => {
    expect(vpBucketEndDate("2026-11-02", "W")).toBe("2026-11-08");
    expect(vpBucketEndDate("2026-11-01", "M")).toBe("2026-11-30");
    expect(vpBucketEndDate("2026-02-01", "M")).toBe("2026-02-28");
    expect(vpBucketEndDate("2026-01-01", "Y")).toBe("2026-12-31");
    expect(vpBucketEndDate("2026-11-02", "D")).toBe("2026-11-02");
  });
});
