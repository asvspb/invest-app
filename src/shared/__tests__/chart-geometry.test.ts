import { describe, expect, it } from "vitest";
import {
  channelLines,
  DRAWING_TOOL_POINTS,
  fibLevels,
  fractionalLogical,
  logicalToDate,
  isCollapsedDrawing,
  parseDrawingColor,
  pointInParallelogram,
  validateDrawingStyleJson,
} from "@shared/chart-geometry";

// Дневные бары 2026-01-05 (пн) … 2026-01-16 (пт), подряд.
const DAYS = Array.from({ length: 12 }, (_, i) =>
  new Date(Date.UTC(2026, 0, 5 + i)).toISOString().slice(0, 10));
const WEEKS = ["2026-01-05", "2026-01-12", "2026-01-19"];

describe("fractionalLogical", () => {
  it("точное совпадение с баром → целый индекс", () => {
    expect(fractionalLogical(DAYS, "2026-01-05")).toBe(0);
    expect(fractionalLogical(DAYS, "2026-01-16")).toBe(11);
    expect(fractionalLogical(DAYS, "2026-01-10")).toBe(5);
  });

  it("дата между барами → линейная интерполяция (среда на W)", () => {
    // Среда 07.01 между недельными барами 05.01 и 12.01: 2/7 недели.
    expect(fractionalLogical(WEEKS, "2026-01-07")).toBeCloseTo(2 / 7, 9);
  });

  it("правее последнего бара → экстраполяция средним шагом", () => {
    // Шаг недель 7 дней; 26.01 на 7 дней после последнего бара.
    expect(fractionalLogical(WEEKS, "2026-01-26")).toBeCloseTo(3, 9);
    expect(fractionalLogical(WEEKS, "2026-01-22")).toBeCloseTo(2 + 3 / 7, 9);
  });

  it("левее первого бара → отрицательный индекс по тому же шагу", () => {
    expect(fractionalLogical(WEEKS, "2025-12-29")).toBeCloseTo(-1, 9);
    expect(fractionalLogical(WEEKS, "2026-01-02")).toBeCloseTo(-3 / 7, 9);
  });

  it("вырожденные ряды не дают NaN", () => {
    expect(fractionalLogical([], "2026-01-07")).toBe(0);
    expect(fractionalLogical(["2026-01-07"], "2026-01-09")).toBe(0);
    expect(fractionalLogical(["2026-01-07", "2026-01-07"], "2026-01-09")).toBe(0);
  });
});

describe("logicalToDate — обратная проекция", () => {
  it("целый и дробный индекс → дата", () => {
    expect(logicalToDate(DAYS, 3)).toBe("2026-01-08");
    expect(logicalToDate(WEEKS, 1 + 4 / 7)).toBe("2026-01-16");
    expect(logicalToDate(WEEKS, 2 + 2 / 7)).toBe("2026-01-21");
  });

  it("за границами ряда → экстраполяция и null на пустом", () => {
    expect(logicalToDate(WEEKS, 3)).toBe("2026-01-26");
    expect(logicalToDate(WEEKS, -1)).toBe("2025-12-29");
    expect(logicalToDate([], 1)).toBeNull();
    expect(logicalToDate(["2026-01-07"], 2)).toBe("2026-01-09");
  });

  it("round-trip с fractionalLogical внутри ряда", () => {
    expect(logicalToDate(DAYS, fractionalLogical(DAYS, "2026-01-11"))).toBe("2026-01-11");
  });
});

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
