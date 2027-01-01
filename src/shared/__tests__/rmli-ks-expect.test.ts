import { describe, expect, it } from "vitest";
import type { Candle } from "../indicators";
import { buildRmliKsExpectSummary } from "../rmli-ks-expect";

function mkSeries(n: number, close: number): Candle[] {
  return Array.from({ length: n }, (_, i) => ({
    date: `2026-01-${String((i % 28) + 1).padStart(2, "0")}`,
    open: close,
    high: close,
    low: close,
    close,
  }));
}

describe("rmli-ks-expect", () => {
  it("easing when spread < -0.5 pp and calculates implied 1y rate", () => {
    const res = buildRmliKsExpectSummary({
      keyRate: 16,
      ksCandles: mkSeries(205, -1.2),
      blocks: [{ id: "C", z: -0.99 }, { id: "F", z: -1.43 }],
    });
    expect(res.regime).toBe("easing");
    expect(res.spreadPp).toBeCloseTo(-1.2, 6);
    expect(res.impliedRate1y).toBeCloseTo(14.8, 6);
    expect(res.histPp).toBe(0);
    expect(res.macroBias).toBe("pressure");
  });

  it("neutral inside [-0.5, +0.5] pp band", () => {
    const res = buildRmliKsExpectSummary({
      keyRate: 16,
      ksCandles: mkSeries(10, -0.3),
      blocks: [{ id: "C", z: -0.5 }, { id: "F", z: 0.5 }],
    });
    expect(res.regime).toBe("neutral");
    expect(res.histPp).toBeNull();
    expect(res.macroBias).toBe("mixed");
  });

  it("tightening when spread > +0.5 pp and cool macro bias", () => {
    const res = buildRmliKsExpectSummary({
      keyRate: 14,
      ksCandles: mkSeries(10, 0.8),
      blocks: [{ id: "C", z: 0.6 }, { id: "F", z: 0.4 }],
    });
    expect(res.regime).toBe("tightening");
    expect(res.impliedRate1y).toBeCloseTo(14.8, 6);
    expect(res.macroBias).toBe("cool");
  });

  it("unavailable on empty series and missing blocks", () => {
    const res = buildRmliKsExpectSummary({ keyRate: null, ksCandles: [], blocks: [] });
    expect(res.regime).toBe("unavailable");
    expect(res.impliedRate1y).toBeNull();
    expect(res.macroBias).toBe("unavailable");
  });
});
