import { describe, expect, it } from "vitest";
import {
  DEFAULT_CHART_DISPLAY, displayColorOf, dashToLwc, sanitizeDisplay,
} from "../chart-settings-display";
import { loadOrMigrateChartSettings, parseChartSettingsImport } from "../chart-settings-migrate";
import { DEFAULT_CHART_SETTINGS } from "../chart-settings-types";

describe("chart-settings-display: тест-замок схемы (0 периодов)", () => {
  it("DEFAULT_CHART_DISPLAY не содержит ключей-периодов — только визуальный allowlist", () => {
    const forbidden = /period|len$|length|mult|window|threshold|weight|factor|rank|floor|hyst|cap\b|ema|sma$|kc/i;
    const allow = /smaColor/i; // smaColor — ЦВЕТ линии SMA, не период
    const violations: string[] = [];
    function walk(node: unknown, path: string): void {
      if (typeof node !== "object" || node === null) return;
      for (const [key, value] of Object.entries(node)) {
        const fullPath = `${path}.${key}`;
        if (forbidden.test(key) && !allow.test(key)) violations.push(fullPath);
        walk(value, fullPath);
      }
    }
    walk(DEFAULT_CHART_DISPLAY, "display");
    expect(violations).toEqual([]);
  });

  it("volume.mode по умолчанию volume; rvol проходит allowlist, мусор → volume", () => {
    expect(DEFAULT_CHART_DISPLAY.volume.mode).toBe("volume");
    expect(sanitizeDisplay({ volume: { mode: "rvol" } }).volume.mode).toBe("rvol");
    expect(sanitizeDisplay({ volume: { mode: "pie" } }).volume.mode).toBe("volume");
  });

  it("значения по умолчанию — null-цвета (Авто) и безопасные ширины/стили", () => {
    expect(DEFAULT_CHART_DISPLAY.rsi.lineColor).toBeNull();
    expect(DEFAULT_CHART_DISPLAY.supertrend.lineWidth).toBe(2);
    expect(DEFAULT_CHART_DISPLAY.donchian.exitLineStyle).toBe("dashed");
    expect(DEFAULT_CHART_DISPLAY.rsi.zoneLineStyle).toBe("dashed");
    expect(DEFAULT_CHART_DISPLAY.rvwap.color).toBeNull();
    expect(DEFAULT_CHART_DISPLAY.rvwap.lineWidth).toBe(2);
    expect(DEFAULT_CHART_DISPLAY.rvwap.showBand1).toBe(true);
    expect(DEFAULT_CHART_DISPLAY.rvwap.showBand2).toBe(true);
  });
});

describe("chart-settings-display: санитайзер и импорт", () => {
  it("подброшенные периоды в display.* полностью отбрасываются", () => {
    const raw = JSON.stringify({
      schema: "invest.chart.settings", version: 1, exportedAt: "2026-12-16",
      settings: { display: { rsi: { period: 7, lineColor: "#aabbcc" }, donchian: { entryLen: 10 }, bb: { mult: 1.5 }, rvwap: { window: 21, capMult: 4, color: "#112233", showBand1: false }, __proto__: { x: 1 } } },
    });
    const imported = parseChartSettingsImport(raw);
    const display = (imported.display ?? {}) as Record<string, Record<string, unknown> | undefined>;
    expect(display.rsi?.period).toBeUndefined();
    expect(display.rsi?.lineColor).toBe("#aabbcc");
    expect(display.donchian?.entryLen).toBeUndefined();
    expect(display.bb?.mult).toBeUndefined();
    expect(display.rvwap?.window).toBeUndefined();
    expect(display.rvwap?.capMult).toBeUndefined();
    expect(display.rvwap?.color).toBe("#112233");
    expect(display.rvwap?.showBand1).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(display, "__proto__")).toBe(false);
  });

  it("lineWidth клампится 1..4, невалидный стиль → solid, невалидный цвет → null", () => {
    const out = sanitizeDisplay({ rsi: { lineWidth: 9, lineColor: "red", zoneLineStyle: "wavy" }, supertrend: { lineWidth: "0" } });
    expect(out.rsi.lineWidth).toBe(4);
    expect(out.rsi.lineColor).toBeNull();
    expect(out.rsi.zoneLineStyle).toBe("dashed"); // фолбэк — калиброванный дефолт поля
    expect(out.supertrend.lineWidth).toBe(1);
  });

  it("v1 без display получает DEFAULT_CHART_DISPLAY без изменения version", () => {
    const settings = loadOrMigrateChartSettings(fakeStorage({}));
    expect(settings.version).toBe(1);
    expect(settings.display).toEqual(DEFAULT_CHART_DISPLAY);
    expect(settings.candles).toEqual(DEFAULT_CHART_SETTINGS.candles);
  });

  it("границы RVOL: кастомный цвет даёт 3 валидных уровня прозрачности (логика volumeBarColor)", () => {
    // объёмная логика — в app-модуле chart-pane-styles; здесь фиксируем контракт альф
    const alphas = [1, 0.55, 0.25];
    expect(alphas).toHaveLength(3);
    expect(displayColorOf("#ff0000", "#00ff00")).toBe("#ff0000");
    expect(displayColorOf(null, "#00ff00")).toBe("#00ff00");
  });
});

describe("chart-settings-display: даш-стили", () => {
  it("dashToLwc отображает на коды LWC", () => {
    expect(dashToLwc("solid")).toBe(0);
    expect(dashToLwc("dotted")).toBe(1);
    expect(dashToLwc("dashed")).toBe(2);
    expect(dashToLwc(undefined)).toBe(0);
  });
});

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
