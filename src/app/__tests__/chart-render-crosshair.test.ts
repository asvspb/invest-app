import { describe, expect, it } from "vitest";
import type { IChartApi, MouseEventParams, Time } from "lightweight-charts";
import { crosshairStateOf } from "../components/chart-render-crosshair";
import type { ChartSeries } from "../components/chart-theme";

const PANE_HEIGHT = 600;

function fakeChart(): IChartApi {
  return {
    panes: () => [{ getHeight: () => PANE_HEIGHT }],
    priceScale: () => ({ width: () => 52 }),
    timeScale: () => ({ height: () => 24 }),
  } as unknown as IChartApi;
}

function fakeSeries(type: "Line" | "Candlestick"): ChartSeries {
  return {
    seriesType: () => type,
    // Цена уровня курсора — заведомо не значение ряда (12.72 % против 16.00 % КС).
    coordinateToPrice: () => 12.72,
  } as unknown as ChartSeries;
}

function moveParam(opts: {
  point?: { x: number; y: number };
  time?: Time;
  data?: Array<[ChartSeries, { value: number } | null]>;
}): { param: MouseEventParams<Time>; seriesData: Map<ChartSeries, { value: number }> } {
  const seriesData = new Map<ChartSeries, { value: number }>();
  for (const [series, item] of opts.data ?? []) {
    if (item !== null) seriesData.set(series, item);
  }
  const param = {
    point: opts.point,
    time: opts.time,
    seriesData,
  } as unknown as MouseEventParams<Time>;
  return { param, seriesData };
}

describe("chart-render-crosshair: правая метка и дата", () => {
  it("линия (КС): справа — значение ряда на дату курсора, а не цена уровня Y", () => {
    const series = fakeSeries("Line");
    const { param } = moveParam({
      point: { x: 600, y: 300 }, time: "2024-05-27",
      data: [[series, { value: 16 }]],
    });
    const hit = crosshairStateOf(param, fakeChart(), series);
    expect(hit.date).toBe("2024-05-27");
    expect(hit.state?.price).toBe(16);
    expect(hit.state?.price).not.toBe(12.72);
  });

  it("свечи: справа — прежняя цена уровня курсора", () => {
    const series = fakeSeries("Candlestick");
    const { param } = moveParam({ point: { x: 600, y: 300 }, time: "2024-05-27", data: [] });
    const hit = crosshairStateOf(param, fakeChart(), series);
    expect(hit.state?.price).toBe(12.72);
  });

  it("линия: в разрыве (нет данных на дату) метка скрыта, дата остаётся", () => {
    const series = fakeSeries("Line");
    const { param } = moveParam({ point: { x: 600, y: 300 }, time: "2024-05-27", data: [[series, null]] });
    const hit = crosshairStateOf(param, fakeChart(), series);
    expect(hit.date).toBe("2024-05-27");
    expect(hit.state?.price).toBeNull();
  });

  it("курсор в нижней панели или вне графика: метка скрыта", () => {
    const series = fakeSeries("Line");
    const lower = moveParam({ point: { x: 600, y: PANE_HEIGHT + 10 }, time: "2024-05-27", data: [[series, { value: 16 }]] });
    expect(crosshairStateOf(lower.param, fakeChart(), series).state?.price).toBeNull();
    const out = moveParam({ time: "2024-05-27", data: [] });
    expect(crosshairStateOf(out.param, fakeChart(), series)).toEqual({ date: null, state: null });
  });
});
