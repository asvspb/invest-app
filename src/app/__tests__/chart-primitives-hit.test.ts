import { describe, expect, it, vi } from "vitest";
import type { SeriesAttachedParameter, Time } from "lightweight-charts";
import { DrawingsPrimitive } from "../components/chart-primitives";
import { drawShape, type ShapeInput, type ShapeVisual } from "../components/chart-drawing-render";

const channelShape = (id: string): ShapeInput => ({
  id,
  tool: "channel",
  points: [
    { time: "2026-01-01", price: 10 },
    { time: "2026-01-05", price: 10 },
    { time: "2026-01-01", price: 20 },
  ],
});

const channelVisual = (
  id: string,
  a: { x: number; y: number },
  b: { x: number; y: number },
  s0: { x: number; y: number },
  s1: { x: number; y: number },
): ShapeVisual => ({
  id,
  tool: "channel",
  xy: [a, b, { x: 0, y: 0 }],
  collapsed: false,
  channelShifted: [s0, s1],
});

describe("DrawingsPrimitive.hitShape: вложенные каналы", () => {
  it("малый канал внутри большого перехватывает клик (topmost / последний нарисованный)", () => {
    const primitive = new DrawingsPrimitive();
    const big = channelVisual("big", { x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 100 }, { x: 100, y: 100 });
    const small = channelVisual("small", { x: 40, y: 40 }, { x: 60, y: 40 }, { x: 40, y: 60 }, { x: 60, y: 60 });
    primitive.setShapes([channelShape("big"), channelShape("small")]);
    primitive.visuals = [big, small];

    expect(primitive.hitShape(50, 50)).toBe("small");
    expect(primitive.hitShape(50, 40)).toBe("small");
    expect(primitive.hitShape(10, 10)).toBe("big");
  });

  it("preview (id \"\") не участвует в hit-тесте", () => {
    const primitive = new DrawingsPrimitive();
    const preview = channelVisual("", { x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 100 }, { x: 100, y: 100 });
    const big = channelVisual("big", { x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 100 }, { x: 100, y: 100 });
    primitive.setShapes([channelShape("big")]);
    primitive.visuals = [big, preview];

    expect(primitive.hitShape(50, 50)).toBe("big");
  });
});

const fibShape = (id: string, p1: number, p2: number): ShapeInput => ({
  id,
  tool: "fib",
  points: [
    { time: "2026-01-01", price: p1 },
    { time: "2026-01-05", price: p2 },
  ],
});

function primitiveWithSeries(priceToCoordinate: (price: number) => number | null): DrawingsPrimitive {
  const primitive = new DrawingsPrimitive();
  primitive.param = {
    series: { priceToCoordinate },
    chart: {},
    requestUpdate: (): void => {},
  } as unknown as SeriesAttachedParameter<Time>;
  return primitive;
}

/** Линейное отображение цена → Y (инвертированное, как у LWC). */
const priceY = (price: number): number => -price * 10;

describe("DrawingsPrimitive.hitShape: fib в отрицательной цене (allowNegative = true)", () => {
  const primitive = primitiveWithSeries(priceY);
  primitive.setShapes([fibShape("fib-neg", 2, -4)], true);
  primitive.visuals = [{
    id: "fib-neg",
    tool: "fib",
    xy: [{ x: 100, y: -20 }, { x: 100, y: 40 }, { x: 100, y: 40 }],
    collapsed: false,
  }];

  it("клик по ленте на уровне 0 (price = −4, y = 40) возвращает id", () => {
    expect(primitive.hitShape(100, 40)).toBe("fib-neg");
  });

  it("клик по подписи слева на отрицательном уровне (price = −1, y = 10) возвращает id", () => {
    expect(primitive.hitShape(100 - 6 - 50, 10)).toBe("fib-neg");
  });

  it("вне уровней и ленты → null", () => {
    expect(primitive.hitShape(100 - 6 - 50, 23)).toBeNull();
  });
});

describe("DrawingsPrimitive.hitShape: allowNegative = false — отрицательное расширение не перехватывает клик", () => {
  it("уровень 2.618 (price = −142.7) отфильтрован", () => {
    const primitive = primitiveWithSeries((p) => 300 - p * 0.5);
    primitive.setShapes([fibShape("fib-pos", 100, 250)]);
    primitive.visuals = [{
      id: "fib-pos",
      tool: "fib",
      xy: [{ x: 100, y: 250 }, { x: 100, y: 175 }, { x: 100, y: 175 }],
      collapsed: false,
    }];
    expect(primitive.hitShape(100, 371.4)).toBeNull();
    expect(primitive.hitShape(100 - 6 - 50, 371.4)).toBeNull();
  });
});

describe("drawShape: подписи уровней Fib в отрицательной цене", () => {
  // readToken читает CSS-переменные; в node-окружении даём детерминированный hex.
  vi.stubGlobal("document", { documentElement: {} });
  vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "#123456" }));
  function collectFillText(): { calls: string[]; context: CanvasRenderingContext2D } {
    const calls: string[] = [];
    const gradient = { addColorStop: (): void => {} };
    const context = {
      save: (): void => {},
      restore: (): void => {},
      beginPath: (): void => {},
      closePath: (): void => {},
      moveTo: (): void => {},
      lineTo: (): void => {},
      stroke: (): void => {},
      fill: (): void => {},
      arc: (): void => {},
      fillRect: (): void => {},
      fillText: (text: string): void => { calls.push(text); },
      setLineDash: (): void => {},
      createLinearGradient: () => gradient,
    } as unknown as CanvasRenderingContext2D;
    return { calls, context };
  }

  const colors = {
    line: "#123456", fill: "#123456", handle: "#123456",
    selected: "#123456", text: "#123456",
  };

  it("отрицательный уровень подписывается типографским минусом «(−3.55)»", () => {
    const { calls, context } = collectFillText();
    drawShape(
      context,
      { id: "f", tool: "fib", xy: [{ x: 100, y: -10 }, { x: 100, y: 35.5 }, { x: 100, y: 35.5 }], collapsed: false },
      fibShape("f", 1.0, -3.55),
      colors, null, priceY,
    );
    expect(calls.some((text) => text.includes("(−3.55)"))).toBe(true);
  });

  it("околонулевой уровень (−0.0004) форматируется как «0,5 (0.00)», без «-0.00»", () => {
    const { calls, context } = collectFillText();
    drawShape(
      context,
      { id: "f", tool: "fib", xy: [{ x: 100, y: -10 }, { x: 100, y: 10.008 }, { x: 100, y: 10.008 }], collapsed: false },
      fibShape("f", 1.0, -1.0008),
      colors, null, priceY,
    );
    expect(calls.some((text) => text === "0,5 (0.00)")).toBe(true);
    expect(calls.some((text) => text.includes("-0.00"))).toBe(false);
  });
});
