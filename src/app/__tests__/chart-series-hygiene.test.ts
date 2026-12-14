import { describe, expect, it } from "vitest";
import type { IChartApi } from "lightweight-charts";
import { syncOverlays } from "../components/chart-render-panes";
import type { ChartSeries, OverlayKey, OverlaySlot } from "../components/chart-theme";

interface FakeSeries {
  data: unknown[];
  visible: boolean;
  setData(data: unknown[]): void;
  applyOptions(options: { visible?: boolean }): void;
}

function fakeSeries(): FakeSeries {
  return {
    data: [],
    visible: true,
    setData(data: unknown[]): void { this.data = data; },
    applyOptions(options: { visible?: boolean }): void {
      if (options.visible !== undefined) this.visible = options.visible;
    },
  };
}

describe("syncOverlays — гигиена выключенных серий (пакет D)", () => {
  it("выключенный оверлей: сначала данные чистятся, потом серия прячется", () => {
    const series = fakeSeries();
    const chart = { addSeries: () => fakeSeries() } as unknown as IChartApi;
    const slots = new Map<OverlayKey, OverlaySlot>();
    slots.set("ema20", { key: "ema20", series: series as unknown as ChartSeries, loaded: false });

    const points = [{ date: "2026-01-05", value: 10 }, { date: "2026-01-06", value: 11 }];
    syncOverlays(chart, slots, [{ key: "ema20", points }], false);
    expect(series.data).toHaveLength(2);
    expect(series.visible).toBe(true);

    // Индикатор выключен — в шкале времени не должно остаться дат прошлого тикера.
    syncOverlays(chart, slots, [], false);
    expect(series.data).toEqual([]);
    expect(series.visible).toBe(false);
    expect(slots.get("ema20")?.loaded).toBe(false);

    // Повторное включение заново наполняет серию.
    syncOverlays(chart, slots, [{ key: "ema20", points }], false);
    expect(series.data).toHaveLength(2);
    expect(series.visible).toBe(true);
  });

  it("повторное включение заново наполняет серию данными", () => {
    const series = fakeSeries();
    const chart = { addSeries: () => fakeSeries() } as unknown as IChartApi;
    const slots = new Map<OverlayKey, OverlaySlot>();
    slots.set("sma50", { key: "sma50", series: series as unknown as ChartSeries, loaded: false });

    const points = [{ date: "2026-01-05", value: 10 }];
    syncOverlays(chart, slots, [{ key: "sma50", points }], false);
    expect(series.data).toHaveLength(1);
    expect(series.visible).toBe(true);
  });
});
