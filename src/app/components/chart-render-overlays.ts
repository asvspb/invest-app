/**
 * @fileoverview Ценовые оверлеи Этапа 2 на pane 0: Pro Supertrend (2 серии с
 * WhitespaceData-разрывом), Pro Donchian 55/20 (3 линии), Pro BB (2 линии).
 * Показ/скрытие — series.applyOptions({ visible }) на всегда видимой панели 0.
 */

import { LineSeries, type IChartApi, type ISeriesApi, type Time } from "lightweight-charts";
import type { BollingerPoint, DonchianPoint, SupertrendPoint } from "@shared/chart-trend-indicators";
import type { RvwapPoint } from "@shared/chart-rvwap";
import type { AutoFibResult } from "@shared/chart-auto-fib";
import { createRvwapOverlay, type RvwapHandle } from "./chart-render-rvwap";
import { AutoFibPrimitive } from "./chart-auto-fib-primitive";

export interface Stage2OverlayData {
  supertrend: SupertrendPoint[] | null;
  donchian: DonchianPoint[] | null;
  bb: BollingerPoint[] | null;
  rvwap: RvwapPoint[] | null;
  /** Авто-«Фибоначчи» (null = выключен); рисуется примитивом на mainSeries. */
  autoFib: AutoFibResult | null;
}

type Line = ISeriesApi<"Line">;

const ST_BULL = "--color-success";
const ST_BEAR = "--color-danger";
const DC_ENTRY = "--color-fetch";
const DC_EXIT = "--color-warning";
const BB_BAND = "--color-primary";

import { currentDisplay, displayColor, dashToLwcStyle } from "./chart-pane-styles";
import type { ChartSeries } from "./chart-theme";

/** Создание серий один раз при первом включении; далее — только visible. */
function ensure(chart: IChartApi, store: Line[], count: number): void {
  if (store.length > 0) return;
  for (let i = 0; i < count; i += 1) {
    store.push(chart.addSeries(LineSeries, { lineWidth: 1, priceLineVisible: false, visible: false, crosshairMarkerVisible: false }, 0));
  }
}

export interface Stage2Handle {
  apply(data: Stage2OverlayData, dataChanged: boolean, series: ChartSeries | null): void;
  applyTheme(): void;
  dispose(chart: IChartApi): void;
}

/** Владение AutoFibPrimitive: attach на текущую mainSeries, тема читается на каждом apply. */
function createAutoFibHandle() {
  const primitive = new AutoFibPrimitive();
  let attachedTo: ChartSeries | null = null;
  return {
    sync(result: AutoFibResult | null, series: ChartSeries | null): void {
      if (attachedTo && attachedTo !== series) { attachedTo.detachPrimitive(primitive); attachedTo = null; }
      if (series && !attachedTo) { series.attachPrimitive(primitive); attachedTo = series; }
      primitive.setState(result);
    },
    detach(): void {
      if (attachedTo) attachedTo.detachPrimitive(primitive);
      attachedTo = null;
    },
  };
}

export function createStage2Overlays(chart: IChartApi): Stage2Handle {
  const st: Line[] = [];
  const dc: Line[] = [];
  const bb: Line[] = [];
  let lastSt: SupertrendPoint[] | null = null;
  let lastDc: DonchianPoint[] | null = null;
  let lastBb: BollingerPoint[] | null = null;
  let rvHandle: RvwapHandle | null = null;
  const autoFib = createAutoFibHandle();

  function applySupertrend(points: SupertrendPoint[] | null, dataChanged: boolean): void {
    if (points && st.length === 0) ensure(chart, st, 2);
    if (!points) {
      // Выключенный индикатор: сначала чистим данные (иначе шкала времени хранит
      // даты прошлого тикера/TF), потом прячем серии.
      st.forEach((s) => { s.setData([]); s.applyOptions({ visible: false }); });
      lastSt = null;
      return;
    }
    st.forEach((s) => s.applyOptions({ visible: true }));
    if (points === lastSt && !dataChanged) return;
    lastSt = points;
    const display = currentDisplay();
    const bull = displayColor(display.supertrend.bullColor, ST_BULL);
    const bear = displayColor(display.supertrend.bearColor, ST_BEAR);
    st[0]!.applyOptions({ color: bull, lineWidth: display.supertrend.lineWidth as 1 | 2 | 3 | 4 });
    st[1]!.applyOptions({ color: bear, lineWidth: display.supertrend.lineWidth as 1 | 2 | 3 | 4 });
    st[0]!.setData(points.flatMap((p) => (p.value !== null && p.dir === 1 ? [{ time: p.date as Time, value: p.value }] : [{ time: p.date as Time }])));
    st[1]!.setData(points.flatMap((p) => (p.value !== null && p.dir === -1 ? [{ time: p.date as Time, value: p.value }] : [{ time: p.date as Time }])));
  }

  function applyDonchian(points: DonchianPoint[] | null, dataChanged: boolean): void {
    if (points && dc.length === 0) ensure(chart, dc, 3);
    if (!points) {
      dc.forEach((s) => { s.setData([]); s.applyOptions({ visible: false }); });
      lastDc = null;
      return;
    }
    dc.forEach((s) => s.applyOptions({ visible: true }));
    if (points === lastDc && !dataChanged) return;
    lastDc = points;
    const display = currentDisplay();
    const entry = displayColor(display.donchian.entryColor, DC_ENTRY);
    const exitCol = displayColor(display.donchian.exitColor, DC_EXIT);
    dc[0]!.applyOptions({ color: entry, lineWidth: display.donchian.lineWidth as 1 | 2 | 3 | 4 });
    dc[1]!.applyOptions({ color: entry, lineWidth: display.donchian.lineWidth as 1 | 2 | 3 | 4 });
    dc[2]!.applyOptions({ color: exitCol, lineWidth: display.donchian.lineWidth as 1 | 2 | 3 | 4, lineStyle: dashToLwcStyle(display.donchian.exitLineStyle) });
    dc[0]!.setData(points.flatMap((p) => (p.entryHigh !== null ? [{ time: p.date as Time, value: p.entryHigh }] : [{ time: p.date as Time }])));
    dc[1]!.setData(points.flatMap((p) => (p.entryLow !== null ? [{ time: p.date as Time, value: p.entryLow }] : [{ time: p.date as Time }])));
    // Выходная линия: exitLow в бычьем режиме, exitHigh в медвежьем (по последнему ST-dir).
    dc[2]!.setData(points.flatMap((p) => {
      const value = p.exitLow ?? p.exitHigh;
      return value !== null ? [{ time: p.date as Time, value }] : [{ time: p.date as Time }];
    }));
  }

  function applyBb(points: BollingerPoint[] | null, dataChanged: boolean): void {
    if (points && bb.length === 0) ensure(chart, bb, 2);
    if (!points) {
      bb.forEach((s) => { s.setData([]); s.applyOptions({ visible: false }); });
      lastBb = null;
      return;
    }
    bb.forEach((s) => s.applyOptions({ visible: true }));
    if (points === lastBb && !dataChanged) return;
    lastBb = points;
    const display = currentDisplay();
    const color = displayColor(display.bb.lineColor, BB_BAND);
    bb[0]!.applyOptions({ color, lineWidth: display.bb.lineWidth as 1 | 2 | 3 | 4 });
    bb[1]!.applyOptions({ color, lineWidth: display.bb.lineWidth as 1 | 2 | 3 | 4 });
    bb[0]!.setData(points.flatMap((p) => (p.upper !== null ? [{ time: p.date as Time, value: p.upper }] : [{ time: p.date as Time }])));
    bb[1]!.setData(points.flatMap((p) => (p.lower !== null ? [{ time: p.date as Time, value: p.lower }] : [{ time: p.date as Time }])));
  }

  return {
    apply(data, dataChanged, series): void {
      applySupertrend(data.supertrend, dataChanged);
      applyDonchian(data.donchian, dataChanged);
      applyBb(data.bb, dataChanged);
      if (!rvHandle && data.rvwap) rvHandle = createRvwapOverlay(chart);
      rvHandle?.apply(data.rvwap, dataChanged);
      autoFib.sync(data.autoFib, series);
    },
    applyTheme(): void {
      // Цвета переустанавливаются в apply*() при каждом render — на смену темы
      // достаточно триггера render (theme:changed → перерисовка).
    },
    dispose(ch): void {
      for (const s of [...st, ...dc, ...bb]) ch.removeSeries(s);
      st.length = 0;
      dc.length = 0;
      bb.length = 0;
      rvHandle?.dispose(ch);
      rvHandle = null;
      autoFib.detach();
    },
  };
}
