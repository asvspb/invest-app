import { describe, expect, it } from "vitest";
import { DEFAULT_CHART_VP, sanitizeVolumeProfile } from "../chart-settings-vp";
import { loadOrMigrateChartSettings, parseChartSettingsImport } from "../chart-settings-migrate";
import { DEFAULT_CHART_SETTINGS } from "../chart-settings-types";

function fakeStorage(items: Record<string, string>): Storage {
  const map = new Map(Object.entries(items));
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
    clear: () => map.clear(),
    key: () => null,
    get length() { return map.size; },
  };
}

describe("chart-settings-vp: мягкая миграция и дефолты", () => {
  it("v1 без volumeProfile получает DEFAULT_CHART_VP без смены version", () => {
    const settings = loadOrMigrateChartSettings(fakeStorage({}));
    expect(settings.version).toBe(1);
    expect(settings.volumeProfile).toEqual(DEFAULT_CHART_VP);
    expect(settings.volumeProfile?.enabled).toBe(false);
    expect(settings.candles).toEqual(DEFAULT_CHART_SETTINGS.candles);
  });

  it("существующий v1 с volumeProfile сохраняет валидные значения", () => {
    const storage = fakeStorage({
      "invest.chart.settings.v1": JSON.stringify({
        volumeProfile: { enabled: true, mode: "svp", rowCount: 64, valueAreaPct: 80, opacity: 0.6, upColor: "#AABBCC" },
      }),
    });
    const settings = loadOrMigrateChartSettings(storage);
    expect(settings.volumeProfile?.enabled).toBe(true);
    expect(settings.volumeProfile?.mode).toBe("svp");
    expect(settings.volumeProfile?.rowCount).toBe(64);
    expect(settings.volumeProfile?.valueAreaPct).toBe(80);
    expect(settings.volumeProfile?.opacity).toBe(0.6);
    expect(settings.volumeProfile?.upColor).toBe("#aabbcc");
  });
});

describe("chart-settings-vp: клампы и allowlist", () => {
  it("клампы границ: rowCount 8..200, VA 50..95, width 10..50, opacity 0.15..0.85", () => {
    const low = sanitizeVolumeProfile({ rowCount: 1, valueAreaPct: 1, widthPct: 1, opacity: 0 });
    expect(low.rowCount).toBe(8);
    expect(low.valueAreaPct).toBe(50);
    expect(low.widthPct).toBe(10);
    expect(low.opacity).toBe(0.15);
    const high = sanitizeVolumeProfile({ rowCount: 999, valueAreaPct: 100, widthPct: 99, opacity: 2 });
    expect(high.rowCount).toBe(200);
    expect(high.valueAreaPct).toBe(95);
    expect(high.widthPct).toBe(50);
    expect(high.opacity).toBe(0.85);
  });

  it("невалидные enum/hex/tick → дефолты", () => {
    const out = sanitizeVolumeProfile({
      mode: "neon", binningMode: "x", distribution: "gauss", displayMode: "pie", deltaMode: "x",
      valueAreaPct: "abc", placement: "top", sessionPeriod: "week", timezone: "Mars",
      upColor: "red", downColor: "#12345", tickSize: -1,
    });
    expect(out.mode).toBe("vpvr");
    expect(out.binningMode).toBe("rows");
    expect(out.distribution).toBe("uniform");
    expect(out.displayMode).toBe("upDown");
    expect(out.deltaMode).toBe("polarity");
    expect(out.valueAreaPct).toBe(70);
    expect(out.placement).toBe("right");
    expect(out.sessionPeriod).toBe("month");
    expect(out.timezone).toBe("Europe/Moscow");
    expect(out.upColor).toBeNull();
    expect(out.downColor).toBeNull();
    expect(out.tickSize).toBeNull();
  });

  it("fixedRange: валидные ISO-даты, порядок нормализуется, мусор → null", () => {
    expect(sanitizeVolumeProfile({ fixedRange: { fromDate: "2026-11-10", toDate: "2026-11-01" } }).fixedRange)
      .toEqual({ fromDate: "2026-11-01", toDate: "2026-11-10" });
    expect(sanitizeVolumeProfile({ fixedRange: { fromDate: "2026-13-40", toDate: "2026-11-01" } }).fixedRange).toBeNull();
    expect(sanitizeVolumeProfile({ fixedRange: "2026-11-01" }).fixedRange).toBeNull();
  });
});

describe("chart-settings-vp: экспорт/импорт и защита от prototype pollution", () => {
  it("round-trip JSON сохраняет секцию volumeProfile", () => {
    const settings = { ...DEFAULT_CHART_SETTINGS, volumeProfile: { ...DEFAULT_CHART_VP, enabled: true, rowCount: 96, displayMode: "delta" as const } };
    const raw = JSON.stringify({ schema: "invest.chart.settings", version: 1, exportedAt: "2026-12-24", settings });
    const imported = parseChartSettingsImport(raw);
    const vp = imported.volumeProfile as Record<string, unknown>;
    expect(vp.enabled).toBe(true);
    expect(vp.rowCount).toBe(96);
    expect(vp.displayMode).toBe("delta");
  });

  it("__proto__/constructor блокируются и не попадают в результат", () => {
    const raw = JSON.stringify({
      schema: "invest.chart.settings", version: 1,
      settings: { volumeProfile: { __proto__: { polluted: true }, constructor: { x: 1 }, prototype: { y: 2 }, enabled: true } },
    });
    const imported = parseChartSettingsImport(raw);
    const vp = imported.volumeProfile as Record<string, unknown>;
    expect(vp.enabled).toBe(true);
    expect(Object.prototype.hasOwnProperty.call(vp, "polluted")).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});
