import { describe, expect, it } from "vitest";
import { DrawingsPrimitive } from "../components/chart-primitives";
import type { ShapeInput, ShapeVisual } from "../components/chart-drawing-render";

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
