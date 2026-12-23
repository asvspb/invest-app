import { describe, expect, it } from "vitest";
import {
  ERROR_TEXT, allowNegativePrice, pointFromEvent, type LocalPoint,
} from "../components/chart-drawing-helpers";
import type { ChartRenderApi } from "../components/useChartRender";
import type { ChartTimeframe } from "@shared/candles-aggregate";

const BAR_DATES = ["2026-01-01", "2026-01-05", "2026-01-10"];
const TF: ChartTimeframe = "D";
const POINT: LocalPoint = { x: 100, y: 50 };

/** coordinateToTime всегда "2026-01-05" (внутри данных), timeToCoordinate → null (без проекции). */
function makeApi(price: number | null): ChartRenderApi {
  return {
    chart: {
      timeScale: () => ({
        coordinateToTime: () => "2026-01-05",
        timeToCoordinate: () => null,
      }),
    },
    series: { coordinateToPrice: () => price },
  } as unknown as ChartRenderApi;
}

describe("pointFromEvent: allowNegative = false (дефолт)", () => {
  it("отрицательная цена → null", () => {
    expect(pointFromEvent(makeApi(-3.5), POINT, BAR_DATES, TF)).toBeNull();
  });

  it("цена 0 → null", () => {
    expect(pointFromEvent(makeApi(0), POINT, BAR_DATES, TF)).toBeNull();
  });

  it("NaN → null", () => {
    expect(pointFromEvent(makeApi(Number.NaN), POINT, BAR_DATES, TF)).toBeNull();
  });

  it("положительная цена → { time, price }", () => {
    expect(pointFromEvent(makeApi(100), POINT, BAR_DATES, TF)).toEqual({ time: "2026-01-05", price: 100 });
  });
});

describe("pointFromEvent: allowNegative = true (SYN:ZCYC_10Y2Y)", () => {
  it("отрицательная цена допускается", () => {
    expect(pointFromEvent(makeApi(-3.5), POINT, BAR_DATES, TF, true)).toEqual({ time: "2026-01-05", price: -3.5 });
  });

  it("цена 0 допускается", () => {
    expect(pointFromEvent(makeApi(0), POINT, BAR_DATES, TF, true)).toEqual({ time: "2026-01-05", price: 0 });
  });

  it("NaN / −Infinity по-прежнему → null", () => {
    expect(pointFromEvent(makeApi(Number.NaN), POINT, BAR_DATES, TF, true)).toBeNull();
    expect(pointFromEvent(makeApi(Number.NEGATIVE_INFINITY), POINT, BAR_DATES, TF, true)).toBeNull();
  });
});

describe("SSOT-флаг и текст ошибки", () => {
  it("allowNegativePrice = isSyntheticNegativeAllowed", () => {
    expect(allowNegativePrice("SYN:ZCYC_10Y2Y")).toBe(true);
    expect(allowNegativePrice("IMOEX")).toBe(false);
  });

  it("ERROR_TEXT.place нейтрален для обоих классов тикеров", () => {
    expect(ERROR_TEXT.place).toBe(
      "точка не поставлена: кликайте в основном поле графика (для ценовых рядов — выше нуля)",
    );
  });
});
