import { describe, expect, it } from "vitest";
import {
  analyzeChannelTrend,
  channelTrendGradient,
  resolveChannelTrendColor,
  selectChannelColor,
  type ChannelPalette,
} from "@shared/channel-trend";
import type { DrawingPoint } from "@shared/chart-geometry";

const LIGHT: ChannelPalette = {
  muted: "#64748b", flat: "#b45309", up: "#15803d", down: "#dc2626",
};
const DARK: ChannelPalette = {
  muted: "#94a3b8", flat: "#fbbf24", up: "#4ade80", down: "#fca5a5",
};

/** ISO date `days` after 2026-01-05 (calendar days, UTC). */
function day(days: number): string {
  return new Date(Date.UTC(2026, 0, 5 + days)).toISOString().slice(0, 10);
}

function pair(startPrice: number, endPrice: number, days: number): DrawingPoint[] {
  return [
    { time: day(0), price: startPrice },
    { time: day(days), price: endPrice },
  ];
}

function hslOf(hex: string): { s: number; l: number } {
  const r = Number.parseInt(hex.slice(1, 3), 16) / 255;
  const g = Number.parseInt(hex.slice(3, 5), 16) / 255;
  const b = Number.parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { s: 0, l };
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  return { s, l };
}

describe("analyzeChannelTrend", () => {
  it("×2 за год → рост, 45°, factor 0", () => {
    const trend = analyzeChannelTrend(pair(100, 200, 365));
    expect(trend?.state).toBe("up");
    expect(trend?.angleDeg).toBeCloseTo(45, 6);
    expect(trend?.factor).toBe(0);
  });

  it("×2 за 10 лет → те же 45°, factor 1", () => {
    const trend = analyzeChannelTrend(pair(100, 200, 3650));
    expect(trend?.angleDeg).toBeCloseTo(45, 6);
    expect(trend?.factor).toBe(1);
  });

  it("×0,5 → падение с точной симметрией −45°", () => {
    const trend = analyzeChannelTrend(pair(200, 100, 2000));
    expect(trend?.state).toBe("down");
    expect(trend?.angleDeg).toBeCloseTo(-45, 6);
  });

  it("+1 % за 10 лет → флет", () => {
    const trend = analyzeChannelTrend(pair(100, 101, 3650));
    expect(trend?.state).toBe("flat");
    expect(Math.abs(trend?.angleDeg ?? 90)).toBeLessThan(2);
  });

  it("обратный порядок точек даёт тот же результат", () => {
    const forward = analyzeChannelTrend(pair(100, 200, 1000));
    const backward = analyzeChannelTrend([...pair(100, 200, 1000)].reverse());
    expect(backward).toEqual(forward);
  });

  it("не зависит от таймфрейма: считается только по точкам", () => {
    const trend = analyzeChannelTrend(pair(100, 150, 800));
    expect(trend?.angleDeg).toBeCloseTo(
      Math.atan(Math.log2(1.5)) * (180 / Math.PI), 6,
    );
    expect(trend?.periodDays).toBe(800);
  });

  it("factor: 364 → 0, 366 → > 0, 3650 → 1; монотонность", () => {
    expect(analyzeChannelTrend(pair(100, 200, 364))?.factor).toBe(0);
    expect(analyzeChannelTrend(pair(100, 200, 366))?.factor).toBeGreaterThan(0);
    expect(analyzeChannelTrend(pair(100, 200, 3650))?.factor).toBe(1);
    const factors = [100, 500, 1000, 2000, 3650, 5000].map(
      (days) => analyzeChannelTrend(pair(100, 200, days))?.factor ?? -1,
    );
    for (let i = 1; i < factors.length; i += 1) {
      expect(factors[i]!).toBeGreaterThanOrEqual(factors[i - 1]!);
    }
  });

  it("вырожденные каналы → null (без NaN)", () => {
    expect(analyzeChannelTrend(pair(100, 200, 0))).toBeNull();
    expect(analyzeChannelTrend([{ time: "2026-13-40", price: 100 }, { time: day(10), price: 200 }])).toBeNull();
    expect(analyzeChannelTrend(pair(100, 0, 100))).toBeNull();
    expect(analyzeChannelTrend(pair(100, Number.NaN, 100))).toBeNull();
    expect(analyzeChannelTrend([])).toBeNull();
    expect(analyzeChannelTrend([{ time: day(0), price: 100 }])).toBeNull();
  });
});

describe("градиент", () => {
  it("0° → 0, 45° → 1", () => {
    expect(channelTrendGradient(analyzeChannelTrend(pair(100, 100, 500))!)).toBe(0);
    expect(channelTrendGradient(analyzeChannelTrend(pair(100, 200, 500))!)).toBe(1);
  });
});

describe("resolveChannelTrendColor", () => {
  it("короткий канал (< года) → серый", () => {
    const trend = analyzeChannelTrend(pair(100, 200, 364))!;
    expect(resolveChannelTrendColor(trend, LIGHT)).toBe("#64748b");
  });

  it("насыщенность и яркость не выше 80 % в обеих темах", () => {
    for (const palette of [LIGHT, DARK]) {
      for (const points of [pair(100, 200, 3650), pair(200, 100, 3650), pair(100, 100, 3650)]) {
        const trend = analyzeChannelTrend(points)!;
        const hex = resolveChannelTrendColor(trend, palette)!;
        const { s, l } = hslOf(hex);
        expect(s).toBeLessThanOrEqual(0.8 + 1e-6);
        expect(l).toBeLessThanOrEqual(0.8 + 1e-6);
      }
    }
  });

  it("градиент: флет → жёлтый, предельный рост → зелёный, падение → красный", () => {
    const flat = resolveChannelTrendColor(analyzeChannelTrend(pair(100, 100, 3650))!, LIGHT)!;
    const up = resolveChannelTrendColor(analyzeChannelTrend(pair(100, 200, 3650))!, LIGHT)!;
    const down = resolveChannelTrendColor(analyzeChannelTrend(pair(200, 100, 3650))!, LIGHT)!;
    expect(flat).not.toBe(up);
    expect(flat).not.toBe(down);
    expect(up).not.toBe(down);
    expect(up).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("нечитаемые цвета токенов → null", () => {
    const broken: ChannelPalette = { muted: "transparent", flat: "#fff", up: "#000", down: "#123" };
    expect(resolveChannelTrendColor(analyzeChannelTrend(pair(100, 200, 3650))!, broken)).toBeNull();
  });
});

describe("selectChannelColor", () => {
  it("ручной цвет перекрывает авто-индикацию", () => {
    expect(selectChannelColor(pair(100, 200, 3650), "#ff0000", LIGHT)).toBe("#ff0000");
  });

  it("без ручного цвета — авто-цвет тренда", () => {
    const auto = selectChannelColor(pair(100, 200, 3650), null, LIGHT);
    expect(auto).toBe(resolveChannelTrendColor(analyzeChannelTrend(pair(100, 200, 3650))!, LIGHT));
  });

  it("вырожденный канал без ручного цвета → null (нейтральный серый в рендере)", () => {
    expect(selectChannelColor(pair(100, 200, 0), null, LIGHT)).toBeNull();
  });
});
