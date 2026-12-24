import { describe, expect, it } from "vitest";
import type { VolumeProPoint } from "../indicators-pro";
import { applyLiveVolumeOverride, getRvolPeriodForTf } from "../volume-rvol";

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
