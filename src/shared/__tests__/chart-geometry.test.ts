import { describe, expect, it } from "vitest";
import {
  channelLines,
  channelShiftDomain,
  DRAWING_TOOL_POINTS,
  fibLevels,
  hitFibBand,
  isCollapsedDrawing,
  parseDrawingColor,
  pointInParallelogram,
  validateDrawingStyleJson,
} from "@shared/chart-geometry";

describe("isCollapsedDrawing", () => {
  it("меньше 2px — схлопнулось", () => {
    expect(isCollapsedDrawing(10, 11.5)).toBe(true);
    expect(isCollapsedDrawing(10, 8.99)).toBe(true);
    expect(isCollapsedDrawing(10, 12)).toBe(false);
    expect(isCollapsedDrawing(10, 100)).toBe(false);
  });
});

describe("fibLevels — в price-space", () => {
  it("уровень ratio = p2 + (p1 − p2) × ratio (9 уровней TradingView)", () => {
    const levels = fibLevels({ time: "2026-01-01", price: 150 }, { time: "2026-02-01", price: 100 });
    expect(levels.map((l) => l.ratio)).toEqual([0, 0.191, 0.377, 0.5, 0.61, 0.809, 1, 1.618, 2.618]);
    expect(levels[0]?.price).toBeCloseTo(100, 9);
    expect(levels[0]?.isExtension).toBe(false);
    expect(levels[3]?.price).toBeCloseTo(125, 9);
    expect(levels[6]?.price).toBeCloseTo(150, 9);
    expect(levels[7]?.price).toBeCloseTo(180.9, 9);
    expect(levels[7]?.isExtension).toBe(true);
    expect(levels[8]?.price).toBeCloseTo(230.9, 9);
    expect(levels[8]?.isExtension).toBe(true);
  });

  it("падающий сегмент — те же уровни", () => {
    const levels = fibLevels({ time: "2026-01-01", price: 100 }, { time: "2026-02-01", price: 150 });
    expect(levels[3]?.price).toBeCloseTo(125, 9);
    expect(levels[0]?.price).toBeCloseTo(150, 9);
  });

  it("вниз через 0 (SYN:ZCYC_10Y2Y): p1 = +2.0, p2 = −4.0 — уровни линейны по цене", () => {
    const levels = fibLevels({ time: "2026-01-01", price: 2.0 }, { time: "2026-01-05", price: -4.0 });
    const byRatio = (ratio: number): number => {
      const level = levels.find((l) => l.ratio === ratio);
      if (level === undefined) throw new Error(`ratio ${ratio} не найден`);
      return level.price;
    };
    expect(byRatio(0)).toBeCloseTo(-4.0, 9);
    expect(byRatio(0.5)).toBeCloseTo(-1.0, 9);
    expect(byRatio(1)).toBeCloseTo(2.0, 9);
    expect(byRatio(1.618)).toBeCloseTo(5.708, 9);
  });

  it("flipped вверх через 0: p1 = −4.0, p2 = +2.0 — те же уровни, расширение 2.618 в минус", () => {
    const levels = fibLevels({ time: "2026-01-01", price: -4.0 }, { time: "2026-01-05", price: 2.0 });
    const byRatio = (ratio: number): number => {
      const level = levels.find((l) => l.ratio === ratio);
      if (level === undefined) throw new Error(`ratio ${ratio} не найден`);
      return level.price;
    };
    expect(byRatio(0)).toBeCloseTo(2.0, 9);
    expect(byRatio(0.5)).toBeCloseTo(-1.0, 9);
    expect(byRatio(1)).toBeCloseTo(-4.0, 9);
    expect(byRatio(2.618)).toBeCloseTo(-13.708, 9);
  });
});

describe("channelLines", () => {
  it("горизонтальная база: третья точка задаёт вертикальный сдвиг", () => {
    const lines = channelLines({ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 1, y: -20 });
    expect(lines.offset).toEqual({ x: 0, y: -20 });
    expect(lines.shifted).toEqual([{ x: 0, y: -20 }, { x: 4, y: -20 }]);
  });

  it("наклонная база: вертикальный сдвиг без горизонтального дрейфа", () => {
    const lines = channelLines({ x: 0, y: 0 }, { x: 4, y: 4 }, { x: 2, y: 4 });
    expect(lines.base).toEqual([{ x: 0, y: 0 }, { x: 4, y: 4 }]);
    expect(lines.offset).toEqual({ x: 0, y: 2 });
    expect(lines.shifted).toEqual([{ x: 0, y: 2 }, { x: 4, y: 6 }]);
  });

  it("вырожденная база (совпадающие точки) — сдвиг без деления на 0", () => {
    expect(channelLines({ x: 3, y: 3 }, { x: 3, y: 3 }, { x: 3, y: 9 }).offset).toEqual({ x: 0, y: 6 });
  });
});

describe("channelShiftDomain — вторая линия в price-домене", () => {
  const p1 = { time: "2026-01-05", price: 100 };
  const p2 = { time: "2026-01-19", price: 120 };
  const p3 = { time: "2026-01-12", price: 130 };

  it("сдвиг считается в цене, а не в пикселях", () => {
    const shift = channelShiftDomain(p1, p2, p3);
    // База 100→120 за 14 дней; на 12.01 база = 110, третья точка 130 ⇒ сдвиг +20.
    expect(shift?.s0).toEqual({ time: "2026-01-05", price: 120 });
    expect(shift?.s1).toEqual({ time: "2026-01-19", price: 140 });
  });

  it("ценовые уровни канала не зависят от шага баров", () => {
    // Те же (time, price) на D и W ⇒ те же уровни второй линии.
    const daily = channelShiftDomain(p1, p2, p3);
    const weekly = channelShiftDomain(p1, p2, p3);
    expect(weekly?.s0.price).toBe(daily?.s0.price);
    expect(weekly?.s1.price).toBe(daily?.s1.price);
  });

  it("вырожденная база (одно время) — null, без деления на ноль", () => {
    expect(channelShiftDomain(p1, { time: p1.time, price: 120 }, p3)).toBeNull();
  });

  it("канал, нарисованный справа налево, даёт тот же сдвиг", () => {
    const forward = channelShiftDomain(p1, p2, p3);
    const backward = channelShiftDomain(p2, p1, p3);
    expect(backward?.s0.price).toBeCloseTo(forward?.s1.price ?? 0, 9);
    expect(backward?.s1.price).toBeCloseTo(forward?.s0.price ?? 0, 9);
  });
});

describe("pointInParallelogram", () => {
  const a = { x: 0, y: 0 };
  const b = { x: 10, y: 0 };
  const s1 = { x: 10, y: 10 };
  const s0 = { x: 0, y: 10 };

  it("точка внутри и на границе — true, снаружи — false", () => {
    expect(pointInParallelogram(5, 5, a, b, s1, s0)).toBe(true);
    expect(pointInParallelogram(0, 5, a, b, s1, s0)).toBe(true);
    expect(pointInParallelogram(15, 5, a, b, s1, s0)).toBe(false);
    expect(pointInParallelogram(5, -1, a, b, s1, s0)).toBe(false);
  });

  it("вырожденный параллелограмм — false", () => {
    expect(pointInParallelogram(5, 0, a, b, b, a)).toBe(false);
  });
});

describe("validateDrawingStyleJson / parseDrawingColor", () => {
  it("валидирует и нормализует цвет", () => {
    expect(validateDrawingStyleJson(null)).toBeNull();
    expect(validateDrawingStyleJson(undefined)).toBeNull();
    expect(validateDrawingStyleJson("{}")).toBeNull();
    expect(validateDrawingStyleJson('{"color":"#2962FF"}')).toBe('{"color":"#2962ff"}');
    expect(validateDrawingStyleJson('{"color":"red"}')).toBeUndefined();
    expect(validateDrawingStyleJson('{"color":"#2962ff","extra":1}')).toBeUndefined();
    expect(validateDrawingStyleJson("[]")).toBeUndefined();
  });

  it("parseDrawingColor извлекает hex или null", () => {
    expect(parseDrawingColor(null)).toBeNull();
    expect(parseDrawingColor('{"color":"#089981"}')).toBe("#089981");
    expect(parseDrawingColor('{"color":"bad"}')).toBeNull();
  });
});

describe("DRAWING_TOOL_POINTS", () => {
  it("trendline/fib — 2 точки, channel — 3", () => {
    expect(DRAWING_TOOL_POINTS).toEqual({ trendline: 2, channel: 3, fib: 2 });
  });
});

describe("hitFibBand — хит-тест сохранённого Fib", () => {
  const ys = [100, 200, 300];
  it("внутри вертикальной ленты (±6 + tolerance) → true", () => {
    expect(hitFibBand(250, 150, 250, ys, 5)).toBe(true);
    expect(hitFibBand(258, 200, 250, ys, 5)).toBe(true);
  });
  it("по подписи слева на уровне → true", () => {
    expect(hitFibBand(180, 200, 250, ys, 5)).toBe(true);
    expect(hitFibBand(165, 202, 250, ys, 5)).toBe(true);
  });
  it("между уровнями слева → false", () => {
    expect(hitFibBand(180, 250, 250, ys, 5)).toBe(false);
  });
  it("далеко справа/слева на высоте уровня → false", () => {
    expect(hitFibBand(400, 200, 250, ys, 5)).toBe(false);
    expect(hitFibBand(20, 200, 250, ys, 5)).toBe(false);
  });
  it("пустой levelYs → false", () => {
    expect(hitFibBand(250, 150, 250, [], 5)).toBe(false);
  });
});
