/**
 * @fileoverview Жизненный цикл Volume Profile на «Графике»: подписка на
 * visibleLogicalRangeChange, rAF/50ms коалесценция, memo-кэш раскладки,
 * sub-bar D-свечи на W/M/Y (ленивая загрузка), живой тик (TD-50 — только
 * setState/requestUpdate, без setData и записи в БД).
 */

import { onUnmounted, ref, shallowRef, watch, type Ref, type ShallowRef } from "vue";
import type { ChartVolumeProfileSettings, VpFixedRange } from "@shared/chart-settings-vp";
import { DEFAULT_CHART_VP } from "@shared/chart-settings-vp";
import type { VpCandle } from "@shared/volume-profile-types";
import type { ChartTimeframe } from "@shared/candles-aggregate";
import type { Candle } from "@shared/indicators";
import type { LiveQuote } from "@shared/quote-merge";
import { VolumeProfilePrimitive } from "./chart-vp-primitive";
import { domThemeNow, resolveVolumeProfileColors } from "./chart-theme";
import { FETCH_TIMEOUT_MS } from "./chart-fetch";
import { applyLiveDailyQuote, getVpDaily, loadVpDaily } from "./chart-vp-daily";
import {
  EMPTY_VP_LAYOUT, buildFrvpLayout, buildSvpLayout, buildVpvrLayout, liveTickAffectsVp,
  vpLegendOf, type VpLayout, type VpLegendInfo,
} from "./chart-vp-layout";
import type { ChartRenderApi } from "./useChartRender";

const LARGE_SERIES_BARS = 2000;
const LARGE_DEBOUNCE_MS = 50;

export interface UseChartVolumeProfileInput {
  api: ShallowRef<ChartRenderApi | null>;
  candles: Ref<Candle[]>;
  tf: Ref<ChartTimeframe>;
  ticker: Ref<string>;
  settings: Ref<ChartVolumeProfileSettings>;
  /** Даты промежуточных кликов FRVP-пикера (подсвечиваются линиями). */
  pickerDates?: Ref<string[]>;
  /** Автофиксация видимого диапазона при переключении на FRVP без диапазона. */
  onFixedRange?: (range: VpFixedRange) => void;
}

export interface UseChartVolumeProfileResult {
  primitive: VolumeProfilePrimitive;
  legend: Ref<VpLegendInfo>;
  onLiveTick(ticker: string, quote: LiveQuote): void;
  refreshTheme(): void;
}

export function useChartVolumeProfile(input: UseChartVolumeProfileInput): UseChartVolumeProfileResult {
  const primitive = new VolumeProfilePrimitive();
  const legend = ref<VpLegendInfo>({ status: "off", text: "" });
  const dailyRef = shallowRef<VpCandle[]>([]);
  let dailyTicker = "";
  let liveVersion = 0;
  let forceNext = false;
  let layout: VpLayout = EMPTY_VP_LAYOUT;
  let lastKey = "";
  let rafId: number | null = null;
  let timerId: ReturnType<typeof setTimeout> | null = null;
  let boundChart: ChartRenderApi["chart"] | null = null;
  let dailyCtl: AbortController | null = null;
  let liveQuote: LiveQuote | null = null;

  const settings = (): ChartVolumeProfileSettings => input.settings.value ?? DEFAULT_CHART_VP;
  const pickerDates = (): string[] => input.pickerDates?.value ?? [];

  function applyState(current: ChartVolumeProfileSettings, nextLayout: VpLayout): void {
    layout = nextLayout;
    primitive.setState({
      settings: current,
      colors: resolveVolumeProfileColors(domThemeNow(), current),
      layout: nextLayout,
    });
  }

  function memoKey(current: ChartVolumeProfileSettings, startIdx: number, endIdx: number, force: boolean): string {
    const all = input.candles.value;
    const daily = dailyTicker === input.ticker.value ? dailyRef.value : [];
    const config = JSON.stringify([
      current.mode, current.binningMode, current.rowCount, current.tickSize, current.distribution,
      current.deltaMode, current.valueAreaPct, current.placement, current.widthPct, current.opacity,
      current.displayMode, current.showPoc, current.showValueAreaLines, current.showAxisLabels,
      current.sessionPeriod, current.timezone, current.fixedRange, current.upColor, current.downColor,
      current.pocColor, current.vaColor, pickerDates(), force, liveVersion,
    ]);
    const from = all[startIdx]?.date ?? "";
    const to = all[endIdx]?.date ?? "";
    const dailyKey = `${daily.length}|${daily[daily.length - 1]?.date ?? ""}`;
    return `${input.ticker.value}|${input.tf.value}|${all.length}|${from}|${to}|${startIdx}|${endIdx}|${dailyKey}|${config}`;
  }

  function recompute(force: boolean): void {
    const current = settings();
    if (!current.enabled) {
      lastKey = "";
      applyState(current, EMPTY_VP_LAYOUT);
      legend.value = { status: "off", text: "" };
      return;
    }
    const apiVal = input.api.value;
    const all = input.candles.value as VpCandle[];
    if (!apiVal || all.length === 0) {
      applyState(current, EMPTY_VP_LAYOUT);
      legend.value = vpLegendOf(EMPTY_VP_LAYOUT, current.mode);
      return;
    }
    const range = apiVal.chart.timeScale().getVisibleLogicalRange();
    const n = all.length;
    const startIdx = range ? Math.max(0, Math.floor(range.from)) : 0;
    const endIdx = range ? Math.min(n - 1, Math.ceil(range.to)) : n - 1;
    const visible = startIdx <= endIdx ? all.slice(startIdx, endIdx + 1) : [];
    let effective = current;
    if (current.mode === "frvp" && !current.fixedRange && visible.length > 0 && input.onFixedRange) {
      const from = visible[0]!.date;
      const to = visible[visible.length - 1]!.date;
      const auto: VpFixedRange = from <= to ? { fromDate: from, toDate: to } : { fromDate: to, toDate: from };
      effective = { ...current, fixedRange: auto };
      input.onFixedRange(auto);
    }
    const key = memoKey(effective, startIdx, endIdx, force);
    if (key === lastKey) return;
    lastKey = key;
    const dailyBase = dailyTicker === input.ticker.value ? dailyRef.value : [];
    const daily = liveQuote && dailyBase.length > 0 ? applyLiveDailyQuote(dailyBase, liveQuote) : dailyBase;
    const built = effective.mode === "vpvr"
      ? buildVpvrLayout(visible, daily, input.tf.value, effective)
      : effective.mode === "frvp"
        ? buildFrvpLayout(all, daily, input.tf.value, effective, pickerDates())
        : buildSvpLayout(visible, daily, input.tf.value, effective);
    const nextLayout: VpLayout = { segments: built.segments, pickerDates: pickerDates() };
    applyState(effective, nextLayout);
    legend.value = vpLegendOf(nextLayout, effective.mode);
  }

  function runScheduled(): void {
    rafId = null;
    timerId = null;
    recompute(forceNext);
    forceNext = false;
  }

  function schedule(): void {
    if (rafId !== null || timerId !== null) return;
    if (input.candles.value.length > LARGE_SERIES_BARS) {
      timerId = setTimeout(runScheduled, LARGE_DEBOUNCE_MS);
      return;
    }
    rafId = requestAnimationFrame(runScheduled);
  }

  function bindChart(next: ChartRenderApi["chart"] | null): void {
    if (boundChart) boundChart.timeScale().unsubscribeVisibleLogicalRangeChange(schedule);
    boundChart = next;
    if (boundChart) boundChart.timeScale().subscribeVisibleLogicalRangeChange(schedule);
  }

  async function ensureDaily(ticker: string): Promise<void> {
    dailyCtl?.abort();
    if (!settings().enabled || input.tf.value === "D" || !ticker) { dailyRef.value = []; dailyTicker = ""; return; }
    const cached = getVpDaily(ticker);
    if (cached && cached.length > 0) { dailyRef.value = cached; dailyTicker = ticker; schedule(); return; }
    const ctl = new AbortController();
    dailyCtl = ctl;
    const timer = setTimeout(() => ctl.abort(), FETCH_TIMEOUT_MS);
    try {
      const rows = await loadVpDaily(ticker, ctl.signal);
      if (ctl.signal.aborted || ticker !== input.ticker.value) return;
      if (rows.length > 0) { dailyRef.value = rows; dailyTicker = ticker; schedule(); }
    } finally {
      clearTimeout(timer);
    }
  }

  function refreshTheme(): void {
    forceNext = true;
    schedule();
  }

  function onLiveTick(ticker: string, quote: LiveQuote): void {
    if (ticker !== input.ticker.value || !settings().enabled) return;
    const apiVal = input.api.value;
    const n = input.candles.value.length;
    let visibleIncludesLast = true;
    if (apiVal) {
      const range = apiVal.chart.timeScale().getVisibleLogicalRange();
      visibleIncludesLast = !range || range.to >= n - 1;
    }
    if (!liveTickAffectsVp(layout, settings().mode, settings(), quote.date, visibleIncludesLast)) return;
    liveQuote = quote;
    liveVersion += 1;
    schedule();
  }

  watch(input.api, (val) => { bindChart(val?.chart ?? null); schedule(); }, { immediate: true });
  watch(input.candles, () => { liveQuote = null; schedule(); });
  watch(input.tf, () => { liveQuote = null; schedule(); void ensureDaily(input.ticker.value); });
  watch(input.ticker, () => {
    dailyRef.value = []; dailyTicker = ""; liveQuote = null; schedule(); void ensureDaily(input.ticker.value);
  }, { immediate: true });
  watch(input.settings, schedule, { deep: true });
  watch(() => settings().enabled, () => { void ensureDaily(input.ticker.value); });
  watch(pickerDates, schedule);

  onUnmounted(() => {
    bindChart(null);
    dailyCtl?.abort();
    if (rafId !== null) cancelAnimationFrame(rafId);
    if (timerId !== null) clearTimeout(timerId);
    rafId = null;
    timerId = null;
  });

  return { primitive, legend, onLiveTick, refreshTheme };
}
