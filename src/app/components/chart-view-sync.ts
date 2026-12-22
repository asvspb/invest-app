/**
 * @fileoverview Связка LWC ↔ сохранённое окно «Графика»: якоря по датам через
 * timeToIndex (иммунно к DataLayer: RS, futureAxis), смещения в барах для
 * правого отступа, runMuted от эха своих setVisibleLogicalRange.
 */

import type { IChartApi, Time } from "lightweight-charts";
import type { ChartTimeframe } from "@shared/candles-aggregate";
import { MIN_VISIBLE_BARS, type TickerTimeRange } from "@shared/chart-view-state";
import {
  attachChartViewStorage, cancelPendingRange, clearSavedRange, detachChartViewStorage,
  flushPendingRange, getSavedTickerRange, scheduleTickerRange,
} from "./chart-view-storage";
export interface LogicalSpan { from: number; to: number; }
export interface TimeScaleLike {
  getVisibleLogicalRange(): LogicalSpan | null;
  setVisibleLogicalRange(range: LogicalSpan): void;
  timeToIndex(time: Time, findNearest?: boolean): number | null;
}
export interface CandleDate { readonly date: string; }
const round2 = (value: number): number => {
  const rounded = Number(value.toFixed(2));
  return rounded === 0 ? 0 : rounded;
};
function anchorAt(
  scale: TimeScaleLike,
  candles: readonly CandleDate[],
  target: number,
  firstIdx: number,
  lastIdx: number,
): { date: string; offset: number } | null {
  const first = candles[0];
  const last = candles[candles.length - 1];
  if (!first || !last) return null;
  if (target <= firstIdx) return { date: first.date, offset: round2(target - firstIdx) };
  if (target >= lastIdx) return { date: last.date, offset: round2(target - lastIdx) };
  let lo = 0, hi = candles.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const idx = scale.timeToIndex(candles[mid]!.date as Time, true);
    if (idx === null) return null;
    if (idx <= target) lo = mid; else hi = mid - 1;
  }
  const idx = scale.timeToIndex(candles[lo]!.date as Time, true);
  if (idx === null) return null;
  return { date: candles[lo]!.date, offset: round2(target - idx) };
}
/** Видимое логическое окно → якорные даты + смещения (устойчиво к DataLayer). */
export function captureTimeRange(scale: TimeScaleLike, candles: readonly CandleDate[]): TickerTimeRange | null {
  if (candles.length < 2) return null;
  const logical = scale.getVisibleLogicalRange();
  if (!logical || !Number.isFinite(logical.from) || !Number.isFinite(logical.to)) return null;
  if (logical.to - logical.from < MIN_VISIBLE_BARS) return null;
  const firstIdx = scale.timeToIndex(candles[0]!.date as Time, true);
  const lastIdx = scale.timeToIndex(candles[candles.length - 1]!.date as Time, true);
  if (firstIdx === null || lastIdx === null) return null;
  const fromAnchor = anchorAt(scale, candles, logical.from, firstIdx, lastIdx);
  const toAnchor = anchorAt(scale, candles, logical.to, firstIdx, lastIdx);
  if (!fromAnchor || !toAnchor || fromAnchor.date > toAnchor.date) return null;
  const range: TickerTimeRange = { from: fromAnchor.date, to: toAnchor.date };
  if (fromAnchor.offset !== 0) range.fromOffset = fromAnchor.offset;
  if (toAnchor.offset !== 0) range.toOffset = toAnchor.offset;
  return range;
}
/** Сохранённое окно → логический диапазон; вне истории или < 2 баров → null. */
export function resolveLogicalRange(
  scale: TimeScaleLike,
  candles: readonly CandleDate[],
  saved: TickerTimeRange,
): LogicalSpan | null {
  if (candles.length < 2) return null;
  const firstDate = candles[0]!.date;
  const lastDate = candles[candles.length - 1]!.date;
  if (saved.to < firstDate || saved.from > lastDate) return null;
  const fromIdx = scale.timeToIndex(saved.from as Time, true);
  const toIdx = scale.timeToIndex(saved.to as Time, true);
  if (fromIdx === null || toIdx === null) return null;
  const from = fromIdx + (saved.fromOffset ?? 0);
  const to = toIdx + (saved.toOffset ?? 0);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to - from < MIN_VISIBLE_BARS) return null;
  return { from, to };
}
export interface ChartViewSync {
  attach(chart: IChartApi, container: HTMLElement): void;
  runMuted<T>(fn: () => T): T;
  setContext(ticker: string, tf: ChartTimeframe, candles: readonly CandleDate[]): void;
  restoreOrFit(chart: IChartApi, ticker: string | undefined, tf: ChartTimeframe, candles: readonly CandleDate[], fallbackFit: () => void): void;
  restoreOrFitCurrent(fallbackFit: () => void): void;
  clearCurrent(): void;
  dispose(chart: IChartApi | null): void;
}
export function createChartViewSync(): ChartViewSync {
  let depth = 0;
  let programmaticFrame = false;
  let ctx: { ticker: string; tf: ChartTimeframe; candles: readonly CandleDate[] } | null = null;
  let attachedChart: IChartApi | null = null;
  let attachedEl: HTMLElement | null = null;
  const onRangeChange = (): void => {
    if (depth > 0 || programmaticFrame || !ctx || ctx.candles.length < 2 || !attachedChart || !attachedEl) return;
    if (attachedEl.clientWidth === 0) return;
    const captured = captureTimeRange(attachedChart.timeScale(), ctx.candles);
    if (captured) scheduleTickerRange(ctx.ticker, ctx.tf, captured);
  };
  function runMuted<T>(fn: () => T): T {
    depth += 1;
    programmaticFrame = true;
    try { return fn(); } finally {
      depth -= 1;
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => { programmaticFrame = false; });
      else programmaticFrame = false;
    }
  }
  function attach(chart: IChartApi, container: HTMLElement): void {
    attachedChart = chart;
    attachedEl = container;
    chart.timeScale().subscribeVisibleLogicalRangeChange(onRangeChange);
    attachChartViewStorage();
  }
  function setContext(ticker: string, tf: ChartTimeframe, candles: readonly CandleDate[]): void {
    const active = ticker !== "" && candles.length >= 2;
    if (ctx && (!active || ctx.ticker !== ticker || ctx.tf !== tf)) flushPendingRange();
    ctx = active ? { ticker, tf, candles } : null;
  }
  function restoreOrFit(chart: IChartApi, ticker: string | undefined, tf: ChartTimeframe, candles: readonly CandleDate[], fallbackFit: () => void): void {
    const saved = ticker ? getSavedTickerRange(ticker, tf) : null;
    const resolved = saved ? resolveLogicalRange(chart.timeScale(), candles, saved) : null;
    runMuted(() => {
      if (resolved) chart.timeScale().setVisibleLogicalRange(resolved);
      else fallbackFit();
    });
  }
  function restoreOrFitCurrent(fallbackFit: () => void): void {
    if (attachedChart && ctx && ctx.candles.length >= 2) {
      restoreOrFit(attachedChart, ctx.ticker, ctx.tf, ctx.candles, fallbackFit);
    } else {
      runMuted(fallbackFit);
    }
  }
  function clearCurrent(): void {
    if (ctx) clearSavedRange(ctx.ticker, ctx.tf);
    else cancelPendingRange();
  }
  function dispose(chart: IChartApi | null): void {
    flushPendingRange();
    const target = chart ?? attachedChart;
    if (target && target === attachedChart) {
      target.timeScale().unsubscribeVisibleLogicalRangeChange(onRangeChange);
      attachedChart = null;
      attachedEl = null;
    }
    detachChartViewStorage();
    ctx = null;
  }
  return { attach, runMuted, setContext, restoreOrFit, restoreOrFitCurrent, clearCurrent, dispose };
}
