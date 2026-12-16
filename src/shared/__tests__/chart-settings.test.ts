import { describe, expect, it } from "vitest";
import {
  buildDrawingCreateStyleJson, loadOrMigrateChartSettings, parseChartSettingsImport,
} from "../chart-settings-migrate";
import { DEFAULT_CHART_SETTINGS, type ChartSettings } from "../chart-settings-types";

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

describe("chart-settings: ленивая миграция старых ключей", () => {
  it("переносит candle/ma/indicators/backtest в v1, не удаляя старые ключи", () => {
    const legacy = {
      "chart-candle-style": JSON.stringify({ upColor: "#123456", downColor: "#654321" }),
      "chart-ma-styles": JSON.stringify({ ema20: { color: "#2962ff", lineWidth: 3 } }),
      "invest.chart.indicators.v1": JSON.stringify({ volume: true, rsMode: "classic", unrelated: 1 }),
      "invest.chart.backtest.v1": JSON.stringify({ cashYieldPct: 14.5 }),
    };
    const storage = fakeStorage(legacy);
    const settings = loadOrMigrateChartSettings(storage);
    expect(settings.candles.upColor).toBe("#123456");
    expect(settings.ma.ema20.color).toBe("#2962ff");
    expect(settings.ma.ema20.lineWidth).toBe(3);
    expect(settings.indicators.rsMode).toBe("classic");
    expect(settings.backtest.cashYieldPct).toBeCloseTo(14.5);
    expect(storage.getItem("chart-candle-style")).not.toBeNull();
  });

  it("идемпотентен: повторный запуск не меняет значения", () => {
    const storage = fakeStorage({
      [DEFAULT_KEY]: JSON.stringify({ ...DEFAULT_CHART_SETTINGS, candles: { ...DEFAULT_CHART_SETTINGS.candles, upColor: "#aabbcc" } }),
    });
    const once = loadOrMigrateChartSettings(storage);
    const twice = loadOrMigrateChartSettings(storage);
    expect(twice.candles.upColor).toBe(once.candles.upColor);
  });

  it("битый JSON legacy-ключа не роняет загрузку", () => {
    const settings = loadOrMigrateChartSettings(fakeStorage({ "chart-candle-style": "{not json" }));
    expect(settings.candles).toEqual(DEFAULT_CHART_SETTINGS.candles);
    expect(settings.ma.ema20).toEqual(DEFAULT_CHART_SETTINGS.ma.ema20);
  });
});

const DEFAULT_KEY = "invest.chart.settings.v1";

describe("chart-settings: санитайзеры", () => {
  it("невалидный hex → null, lineWidth clamp 1..4, palette fallback auto", () => {
    const storage = fakeStorage({
      [DEFAULT_KEY]: JSON.stringify({
        candles: { upColor: "red", palette: "neon" },
        ma: { ema20: { lineWidth: 9 } },
      }),
    });
    const settings = loadOrMigrateChartSettings(storage);
    expect(settings.candles.upColor).toBeNull();
    expect(settings.candles.palette).toBe("auto");
    expect(settings.ma.ema20.lineWidth).toBe(4);
    expect(settings.ma.ema20.color).toBeNull();
  });
});

describe("chart-settings: buildDrawingCreateStyleJson", () => {
  it("color null → style_json null (канал «Авто (тренд)»)", () => {
    expect(buildDrawingCreateStyleJson("channel", { ...DEFAULT_CHART_SETTINGS })).toBeNull();
  });

  it("валидный цвет + заливка канала проходят серверный whitelist-формат", () => {
    const settings: ChartSettings = {
      ...DEFAULT_CHART_SETTINGS,
      drawings: { ...DEFAULT_CHART_SETTINGS.drawings, channel: { color: "#2962ff", lineWidth: 3, fillOpacity: 0.2 } },
    };
    const json = buildDrawingCreateStyleJson("channel", settings);
    expect(json).toBe(JSON.stringify({ color: "#2962ff", fillOpacity: 0.2 }));
    expect(JSON.parse(json!)).toEqual({ color: "#2962ff", fillOpacity: 0.2 });
  });
});

describe("chart-settings: экспорт/импорт", () => {
  it("round-trip: экспорт → импорт возвращает секции", () => {
    const settings: ChartSettings = {
      ...DEFAULT_CHART_SETTINGS,
      candles: { ...DEFAULT_CHART_SETTINGS.candles, upColor: "#112233" },
    };
    const raw = JSON.stringify({ schema: "invest.chart.settings", version: 1, exportedAt: "2026-12-16", settings });
    const imported = parseChartSettingsImport(raw);
    expect((imported.candles as { upColor: string }).upColor).toBe("#112233");
  });

  it("чужой schema/версия и prototype-pollution отклоняются", () => {
    expect(() => parseChartSettingsImport(JSON.stringify({ schema: "other", version: 1, settings: {} }))).toThrow();
    // prototype pollution: ключ вырезается (без throw — секция просто пуста)
    expect(parseChartSettingsImport('{"schema":"invest.chart.settings","version":1,"settings":{"__proto__":{"x":1}}}')).toEqual({});
  });

  it("лимит 64 КБ", () => {
    expect(() => parseChartSettingsImport("x".repeat(64 * 1024 + 1))).toThrow();
  });
});
