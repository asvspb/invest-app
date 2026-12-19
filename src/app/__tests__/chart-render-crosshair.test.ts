import { describe, expect, it } from "vitest";
import type { IChartApi, MouseEventParams, Time } from "lightweight-charts";
import { crosshairStateOf } from "../components/chart-render-crosshair";
import type { ChartSeries } from "../components/chart-theme";

const PANE_HEIGHT = 400;
const PRICE_SCALE_WIDTH = 64;
const TIME_SCALE_HEIGHT = 28;

function fakeChart(paneHeight = PANE_HEIGHT): IChartApi {
  return {
    panes: () => [{ getHeight: () => paneHeight }],
    priceScale: () => ({ width: () => PRICE_SCALE_WIDTH }),
    timeScale: () => ({ height: () => TIME_SCALE_HEIGHT }),
  } as unknown as IChartApi;
}

interface SeriesOpts {
  type?: "Line" | "Candlestick";
  priceToCoord?: (value: number) => number | null;
  coordToPrice?: (y: number) => number | null;
}

function fakeSeries(opts: SeriesOpts = {}): ChartSeries {
  return {
    seriesType: () => opts.type ?? "Line",
    priceToCoordinate: opts.priceToCoord ?? (() => null),
    // Цена уровня курсора — заведомо не значение ряда (12.72 % против 15.00 % КС).
    coordinateToPrice: opts.coordToPrice ?? (() => 12.72),
  } as unknown as ChartSeries;
}

type Item = { value?: number } | { open: number; high: number; low: number; close: number } | null;

function moveParam(opts: {
  point?: { x: number; y: number };
  time?: Time;
  paneIndex?: number;
  data?: Array<[ChartSeries, Item]>;
}): MouseEventParams<Time> {
  const seriesData = new Map<ChartSeries, unknown>();
  for (const [series, item] of opts.data ?? []) {
    if (item !== null) seriesData.set(series, item);
  }
  return {
    point: opts.point, time: opts.time, paneIndex: opts.paneIndex, seriesData,
  } as unknown as MouseEventParams<Time>;
}

describe("chart-render-crosshair: привязка метки к точке ряда (line)", () => {
  it("T1. линия: курсор высоко (y=120), значение 15 на y=260 → y=260, price=15, наша горизонталь", () => {
    const series = fakeSeries({ priceToCoord: (v) => (v === 15 ? 260 : null) });
    const param = moveParam({
      point: { x: 300, y: 120 }, time: "2026-04-15", paneIndex: 0, data: [[series, { value: 15 }]],
    });
    const hit = crosshairStateOf(param, fakeChart(), series, "line");
    expect(hit.date).toBe("2026-04-15");
    expect(hit.state).toMatchObject({
      x: 300, y: 260, price: 15, date: "2026-04-15", showHorzLine: true,
      priceScaleWidth: PRICE_SCALE_WIDTH, timeScaleHeight: TIME_SCALE_HEIGHT,
    });
    expect(hit.state?.y).not.toBe(120);
  });

  it("T2. линия: курсор ниже графика (y=350), значение 21 выше (y=40) → y=40, price=21", () => {
    const series = fakeSeries({ priceToCoord: (v) => (v === 21 ? 40 : null) });
    const param = moveParam({ point: { x: 200, y: 350 }, time: "2026-04-15", data: [[series, { value: 21 }]] });
    const hit = crosshairStateOf(param, fakeChart(), series, "line");
    expect(hit.state).toMatchObject({ y: 40, price: 21, showHorzLine: true });
  });

  it("T3. линия: значение ровно на границах pane 0 (0 и 400) — валидно", () => {
    const top = fakeSeries({ priceToCoord: (v) => (v === 15 ? 0 : null) });
    const bottom = fakeSeries({ priceToCoord: (v) => (v === 4 ? PANE_HEIGHT : null) });
    const pTop = moveParam({ point: { x: 100, y: 200 }, time: "2026-04-15", data: [[top, { value: 15 }]] });
    const pBottom = moveParam({ point: { x: 100, y: 200 }, time: "2026-04-15", data: [[bottom, { value: 4 }]] });
    expect(crosshairStateOf(pTop, fakeChart(), top, "line").state).toMatchObject({ y: 0, price: 15, showHorzLine: true });
    expect(crosshairStateOf(pBottom, fakeChart(), bottom, "line").state)
      .toMatchObject({ y: PANE_HEIGHT, price: 4, showHorzLine: true });
  });

  it("T4. линия: значение ушло выше pane 0 (y=-12) → метка и горизонталь скрыты, дата остаётся", () => {
    const series = fakeSeries({ priceToCoord: () => -12 });
    const param = moveParam({ point: { x: 300, y: 120 }, time: "2026-04-15", data: [[series, { value: 25 }]] });
    const hit = crosshairStateOf(param, fakeChart(), series, "line");
    expect(hit.state).toMatchObject({ y: null, price: null, showHorzLine: false, date: "2026-04-15" });
  });

  it("T5. линия: значение ушло ниже pane 0 (y=415 при 400) → скрыто, дата остаётся", () => {
    const series = fakeSeries({ priceToCoord: () => 415 });
    const param = moveParam({ point: { x: 300, y: 120 }, time: "2026-04-15", data: [[series, { value: 4 }]] });
    expect(crosshairStateOf(param, fakeChart(), series, "line").state)
      .toMatchObject({ y: null, price: null, showHorzLine: false, date: "2026-04-15" });
  });

  it("T6. линия: priceToCoordinate вернул null (пустая шкала) → скрыто, дата остаётся", () => {
    const series = fakeSeries({ priceToCoord: () => null });
    const param = moveParam({ point: { x: 300, y: 120 }, time: "2026-04-15", data: [[series, { value: 15 }]] });
    expect(crosshairStateOf(param, fakeChart(), series, "line").state)
      .toMatchObject({ y: null, price: null, showHorzLine: false, date: "2026-04-15" });
  });

  it("T7. линия: разрыв / будущая ось (нет значения на дату) → вертикаль и дата есть, метка скрыта", () => {
    const series = fakeSeries({ priceToCoord: () => 100 });
    const gap = moveParam({ point: { x: 300, y: 120 }, time: "2028-06-15", data: [[series, null]] });
    const future = moveParam({ point: { x: 300, y: 120 }, time: "2028-06-15" });
    for (const param of [gap, future]) {
      expect(crosshairStateOf(param, fakeChart(), series, "line").state)
        .toMatchObject({ y: null, price: null, showHorzLine: false, date: "2028-06-15" });
    }
    const noValue = moveParam({ point: { x: 300, y: 120 }, time: "2028-06-15", data: [[series, {}]] });
    expect(crosshairStateOf(noValue, fakeChart(), series, "line").state?.price).toBeNull();
  });

  it("T8. линия: курсор за пределами данных (time undefined) → null (оверлей скрыт)", () => {
    const series = fakeSeries({ priceToCoord: () => 100 });
    const param = moveParam({ point: { x: 780, y: 120 }, time: undefined });
    expect(crosshairStateOf(param, fakeChart(), series, "line")).toEqual({ date: null, state: null });
  });

  it("T9. линия: курсор в нижней панели (paneIndex 1) → главные метка/горизонталь скрыты, дата есть", () => {
    const series = fakeSeries({ priceToCoord: () => 100 });
    const param = moveParam({
      point: { x: 300, y: 40 }, time: "2026-04-15", paneIndex: 1, data: [[series, { value: 15 }]],
    });
    expect(crosshairStateOf(param, fakeChart(), series, "line").state)
      .toMatchObject({ y: null, price: null, showHorzLine: false, date: "2026-04-15" });
  });

  it("T10. point undefined (курсор ушёл с холста) → null", () => {
    const series = fakeSeries();
    expect(crosshairStateOf(moveParam({ time: "2026-04-15" }), fakeChart(), series, "line"))
      .toEqual({ date: null, state: null });
  });

  it("T11. регрессия свечей: цена уровня курсора, нативная горизонталь, значение close не подставляется", () => {
    const series = fakeSeries({ type: "Candlestick", coordToPrice: (y) => (y === 120 ? 2850.5 : null) });
    const param = moveParam({
      point: { x: 300, y: 120 }, time: "2026-04-15",
      data: [[series, { open: 2800, high: 2900, low: 2750, close: 2700 }]],
    });
    expect(crosshairStateOf(param, fakeChart(), series, "ohlc").state).toMatchObject({
      y: 120, price: 2850.5, showHorzLine: false, date: "2026-04-15",
    });
  });

  it("T12. линия без paneIndex (старые стабы / единая панель) работает как pane 0", () => {
    const series = fakeSeries({ priceToCoord: (v) => (v === 16 ? 180 : null) });
    const param = moveParam({ point: { x: 100, y: 300 }, time: "2026-04-15", data: [[series, { value: 16 }]] });
    expect(crosshairStateOf(param, fakeChart(), series, "line").state)
      .toMatchObject({ y: 180, price: 16, showHorzLine: true });
  });

  it("T13. свечи в нижней панели (paneIndex 1): цена уровня курсора не показывается", () => {
    const series = fakeSeries({ type: "Candlestick", coordToPrice: () => 2850.5 });
    const param = moveParam({ point: { x: 300, y: 40 }, time: "2026-04-15", paneIndex: 1 });
    expect(crosshairStateOf(param, fakeChart(), series, "ohlc").state).toMatchObject({ price: null, showHorzLine: false });
  });
});
