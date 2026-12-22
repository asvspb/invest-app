import { afterEach, describe, expect, it, vi } from "vitest";
import type { IChartApi, Time } from "lightweight-charts";
import { CHART_VIEW_STORAGE_KEY, parseChartViewState } from "@shared/chart-view-state";
import { captureTimeRange, createChartViewSync, resolveLogicalRange, type LogicalSpan, type TimeScaleLike } from "../chart-view-sync";

/** Стаб шкалы с лишними датами DataLayer (RS/futureAxis): индексы сдвинуты на +5. */
function makeScale(dates: string[], prefixExtra = 5) {
  const index = new Map<string, number>();
  for (let i = 0; i < prefixExtra; i += 1) index.set(`2000-01-${String(i + 1).padStart(2, "0")}`, i);
  dates.forEach((d, i) => index.set(d, i + prefixExtra));
  let logical: LogicalSpan | null = null;
  let listener: (() => void) | null = null;
  const scale: TimeScaleLike & {
    setLogical(r: LogicalSpan | null): void;
    emit(): void;
    subscribeVisibleLogicalRangeChange(cb: () => void): void;
    unsubscribeVisibleLogicalRangeChange(cb: () => void): void;
  } = {
    getVisibleLogicalRange: () => logical,
    setVisibleLogicalRange: (r) => { logical = r; },
    timeToIndex: (t: Time) => index.get(String(t)) ?? null,
    setLogical: (r) => { logical = r; },
    emit: () => listener?.(),
    subscribeVisibleLogicalRangeChange: (cb) => { listener = cb; },
    unsubscribeVisibleLogicalRangeChange: (cb) => { if (listener === cb) listener = null; },
  };
  return scale;
}

const candleDates = Array.from({ length: 10 }, (_, i) => `2026-01-${String(i + 1).padStart(2, "0")}`);
const candles = candleDates.map((date) => ({ date }));
const candle = (i: number) => ({ date: candleDates[i]! });

describe("chart-view-sync: якоря и DataLayer", () => {
  it("смещённый DataLayer (+5 RS) + правое поле futureAxis восстанавливаются точно", () => {
    const scale = makeScale(candleDates);
    scale.setLogical({ from: 7.25, to: 54 }); // candles[2] = idx 7, last = idx 14, to = last + 40
    const captured = captureTimeRange(scale, candles);
    expect(captured).toEqual({ from: candle(2).date, to: candle(9).date, fromOffset: 0.25, toOffset: 40 });
    const resolved = resolveLogicalRange(scale, candles, captured!);
    expect(resolved).toEqual({ from: 7.25, to: 54 });
  });

  it("logical левее первого бара сохраняет отрицательное смещение", () => {
    const scale = makeScale(candleDates);
    scale.setLogical({ from: 3.5, to: 10.75 });
    const captured = captureTimeRange(scale, candles)!;
    expect(captured).toMatchObject({ from: candle(0).date, fromOffset: -1.5, to: candle(5).date, toOffset: 0.75 });
    expect(resolveLogicalRange(scale, candles, captured)).toEqual({ from: 3.5, to: 10.75 });
  });

  it("история вне сохранённого окна → null (а не 0..0)", () => {
    const scale = makeScale(candleDates);
    expect(resolveLogicalRange(scale, candles, { from: "2015-01-01", to: "2016-01-01" })).toBeNull();
  });

  it("окно шириной < 2 бара и слишком мало свечей → null", () => {
    const scale = makeScale(candleDates);
    expect(resolveLogicalRange(scale, candles, { from: candle(3).date, to: candle(3).date })).toBeNull();
    expect(captureTimeRange(scale, [{ date: candleDates[0]! }])).toBeNull();
  });
});

describe("chart-view-sync: контроллер и дебаунс", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function makeStorage() {
    const data = new Map<string, string>();
    return {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => { data.set(k, v); },
      removeItem: (k: string) => { data.delete(k); },
      clear: () => { data.clear(); },
      key: () => null,
      length: 0,
    } satisfies Storage;
  }

  it("смена контекста сначала сбрасывает незавершённый дебаунс под старый тикер", () => {
    vi.useFakeTimers();
    vi.stubGlobal("localStorage", makeStorage());
    const scale = makeScale(candleDates);
    const chart = {
      timeScale: () => scale,
    } as unknown as IChartApi;
    const container = { clientWidth: 1000 } as unknown as HTMLElement;
    const sync = createChartViewSync();
    sync.attach(chart, container);
    sync.setContext("IMOEX", "D", candles);
    scale.setLogical({ from: 7, to: 20 });
    scale.emit(); // schedule под IMOEX
    sync.setContext("SBER.TQBR", "D", candles); // flush старого контекста сразу
    const saved = parseChartViewState(localStorage.getItem(CHART_VIEW_STORAGE_KEY), null);
    expect(saved.byTicker.IMOEX?.ranges.D).toEqual({ from: candle(2).date, to: candle(9).date, toOffset: 6 });
    sync.dispose(chart);
  });

  it("clearCurrent отменяет дебаунс и не даёт таймеру перезаписать сброс", () => {
    vi.useFakeTimers();
    vi.stubGlobal("localStorage", makeStorage());
    const scale = makeScale(candleDates);
    const chart = { timeScale: () => scale } as unknown as IChartApi;
    const container = { clientWidth: 1000 } as unknown as HTMLElement;
    const sync = createChartViewSync();
    sync.attach(chart, container);
    sync.setContext("IMOEX", "D", candles);
    scale.setLogical({ from: 7, to: 20 });
    scale.emit();
    sync.clearCurrent();
    vi.advanceTimersByTime(500);
    expect(localStorage.getItem(CHART_VIEW_STORAGE_KEY)).toBeNull();
    sync.dispose(chart);
  });

  it("restoreOrFitCurrent восстанавливает сохранённый диапазон без fallback (не пишет fit)", () => {
    vi.useFakeTimers();
    const store = makeStorage();
    const initial = JSON.stringify({ version: 1, defaultTf: "D", byTicker: { IMOEX: { ranges: { D: { from: candle(2).date, to: candle(9).date } }, updatedAt: 1 } } });
    store.setItem(CHART_VIEW_STORAGE_KEY, initial);
    vi.stubGlobal("localStorage", store);
    const scale = makeScale(candleDates);
    const chart = { timeScale: () => scale } as unknown as IChartApi;
    const container = { clientWidth: 1000 } as unknown as HTMLElement;
    const sync = createChartViewSync();
    sync.attach(chart, container);
    sync.setContext("IMOEX", "D", candles);
    let fallbackCalls = 0;
    sync.restoreOrFitCurrent(() => { fallbackCalls += 1; scale.setLogical({ from: 1, to: 5 }); scale.emit(); });
    expect(fallbackCalls).toBe(0);
    expect(scale.getVisibleLogicalRange()).toEqual({ from: 7, to: 14 });
    vi.advanceTimersByTime(500);
    expect(localStorage.getItem(CHART_VIEW_STORAGE_KEY)).toBe(initial);
    sync.dispose(chart);
  });

  it("restoreOrFitCurrent без контекста зовёт fallback внутри runMuted и не сохраняет fit", () => {
    vi.useFakeTimers();
    vi.stubGlobal("localStorage", makeStorage());
    const scale = makeScale(candleDates);
    const chart = { timeScale: () => scale } as unknown as IChartApi;
    const container = { clientWidth: 1000 } as unknown as HTMLElement;
    const sync = createChartViewSync();
    sync.attach(chart, container);
    let fallbackCalls = 0;
    sync.restoreOrFitCurrent(() => { fallbackCalls += 1; scale.setLogical({ from: 1, to: 5 }); scale.emit(); });
    expect(fallbackCalls).toBe(1);
    vi.advanceTimersByTime(500);
    expect(localStorage.getItem(CHART_VIEW_STORAGE_KEY)).toBeNull();
    sync.dispose(chart);
  });
});
