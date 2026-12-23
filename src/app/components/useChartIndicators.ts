/**
 * @fileoverview Состояние индикаторов «Графика» (localStorage) + расчёт всех Pro-серий
 * и отчёта «Сигналов». Вынесено из ChartView.vue в рамках Этапа 1 (разгрузка).
 */

import { computed, onUnmounted, ref, watch, type Ref } from "vue";
import { calculateEMA, calculateSMA, type Candle, type IndicatorPoint, type RsPoint } from "@shared/indicators";
import { alignKsExpectHistogram, computeKsExpectHistogramDaily, type KsExpectHistPoint } from "@shared/ks-expect-indicator";
import { loadKsExpectDaily } from "./chart-fetch";
import { atrPro, rsiPro, volumePro, type AtrProPoint, type RsiProPoint, type VolumeProPoint } from "@shared/indicators-pro";
import { calculateObvICalc, OBV_ICALC_DEFAULTS, type ObvICalcResult } from "@shared/obv-icalc";
import { buildSignalReport, type SignalReport } from "@shared/chart-signal-guide";
import { useChartSettings } from "./useChartSettings";
import { bollingerSqueezePro, donchianPro, mansfieldRs, supertrendPro, type BollingerPoint, type DonchianPoint, type MansfieldRsPoint, type SupertrendPoint } from "@shared/chart-trend-indicators";
import { getRvwapWindowForTf, rollingVwapPro, RVWAP_WINDOW_PRESETS, type RvwapPoint, type RvwapWindowPreset } from "@shared/chart-rvwap";
import type { ChartTimeframe } from "@shared/candles-aggregate";

export interface ChartIndicatorFlags {
  ema20: boolean;
  sma50: boolean;
  sma200: boolean;
  volume: boolean;
  obv: boolean;
  rsi: boolean;
  atr: boolean;
  rs: boolean;
  /** «Поток %» (−100..+100) вместо накопительного OBV. */
  obvFlowPct: boolean;
  /** Classic OBV вместо Hybrid (50 % знак + 50 % CLV). */
  obvClassic: boolean;
  /** Lag-1 фильтр объёмных спайков ×3. */
  obvVolCap: boolean;
  /** Инверсия меток Bull/Bear у дивергенций. */
  obvInvert: boolean;
  supertrend: boolean;
  donchian: boolean;
  bb: boolean;
  rvwap: boolean;
  /** Панель «Ожидание КС (к MA200)»: SYN:KS_EXPECT_1Y минус SMA 200. */
  ksExpect: boolean;
  rvwapWindow: RvwapWindowPreset;
  /** Панель RS: Mansfield % (вокруг 0) или классический RS + SMA 50. */
  rsMode: "mansfield" | "classic";
}

/** Мувинги выключены по умолчанию — решение владельца от 13.12.2026 (`18b79af`). */
export const DEFAULT_FLAGS: ChartIndicatorFlags = {
  ema20: false, sma50: false, sma200: false,
  volume: true, obv: false, rsi: false, atr: true, rs: true,
  obvFlowPct: false, obvClassic: false, obvVolCap: true, obvInvert: false,
  supertrend: false, donchian: false, bb: false,
  rvwap: false, rvwapWindow: 63, ksExpect: false, rsMode: "mansfield",
};

const STORAGE_KEY = "invest.chart.indicators.v1";

function loadFlags(): ChartIndicatorFlags {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_FLAGS };
    const parsed = JSON.parse(raw) as Partial<ChartIndicatorFlags>;
    const merged = { ...DEFAULT_FLAGS };
    for (const key of Object.keys(DEFAULT_FLAGS) as Array<keyof ChartIndicatorFlags>) {
      const value = parsed[key];
      if (typeof value === "boolean" && key !== "rsMode" && key !== "rvwapWindow") merged[key] = value as boolean;
      else if (key === "rsMode" && (value === "mansfield" || value === "classic")) merged.rsMode = value;
      else if (key === "rvwapWindow" && typeof value === "number"
        && (RVWAP_WINDOW_PRESETS as number[]).includes(value)) merged.rvwapWindow = value as RvwapWindowPreset;
    }
    return merged;
  } catch {
    return { ...DEFAULT_FLAGS };
  }
}

export type SignalVerdict = "bullish" | "bearish" | "caution" | "neutral";

export interface ChartIndicatorsApi {
  flags: Ref<ChartIndicatorFlags>;
  patch(patch: Partial<ChartIndicatorFlags>): void;
  ema20: Ref<IndicatorPoint[]>;
  sma50: Ref<IndicatorPoint[]>;
  sma200: Ref<IndicatorPoint[]>;
  obvICalc: Ref<ObvICalcResult | null>;
  rsi: Ref<RsiProPoint[]>;
  atr: Ref<AtrProPoint[]>;
  volume: Ref<VolumeProPoint[]>;
  supertrend: Ref<SupertrendPoint[]>;
  donchian: Ref<DonchianPoint[]>;
  bb: Ref<BollingerPoint[]>;
  rvwap: Ref<RvwapPoint[] | null>;
  mansfield: Ref<MansfieldRsPoint[]>;
  /** Полный отчёт — синхронно только при открытой панели «Сигналов», иначе null. */
  signalReport: Ref<SignalReport | null>;
  /** Точка на кнопке «Сигналы»: фоновый вердикт при закрытой панели. */
  signalVerdict: Ref<SignalVerdict | null>;
  /** Выровненная на бары тикера гистограмма «Ожидание КС» (пустой ряд = выключено). */
  ksExpect: Ref<KsExpectHistPoint[]>;
  /** Панель включена, но ряд SYN:KS_EXPECT_1Y пуст (сбой сети/нет покрытия). */
  ksExpectUnavailable: Ref<boolean>;
  /** Принудительная перезагрузка ряда «Ожидание КС» (кнопка «Обновить»). */
  refreshKsExpect(): Promise<void>;
}

/** Все Pro-ряды считаются на одном проходе по candles → < 5 мс на 1500 баров. */
export function useChartIndicators(
  candles: Ref<Candle[]>,
  rsPoints: Ref<RsPoint[]>,
  hasRsPeer: Ref<boolean>,
  benchCandles: Ref<Candle[]>,
  signalPanelOpen: Ref<boolean>,
  tf: Ref<ChartTimeframe>,
): ChartIndicatorsApi {
  const chartSettings = useChartSettings();
  const flags = ref<ChartIndicatorFlags>(loadFlags());
  watch(flags, (value) => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(value)); } catch { /* приватный режим — выбор живёт до перезагрузки */ }
  }, { deep: true });

  function patch(next: Partial<ChartIndicatorFlags>): void {
    flags.value = { ...flags.value, ...next };
  }

  const ema20 = computed(() => calculateEMA(candles.value, 20));
  const sma50 = computed(() => calculateSMA(candles.value, 50));
  const sma200 = computed(() => calculateSMA(candles.value, 200));
  const obvICalc = computed<ObvICalcResult | null>(() => {
    const obvSettings = chartSettings.settings.value.signals.obv;
    const result = calculateObvICalc(candles.value, {
      ...OBV_ICALC_DEFAULTS,
      ...obvSettings,
      volCap: flags.value.obvVolCap,
      weight: flags.value.obvClassic ? "classic" : "hybrid",
      mode: flags.value.obvFlowPct ? "normalized" : "cumulative",
      invertSignals: flags.value.obvInvert,
    });
    return result.hasVolume ? result : null;
  });
  // Единый robustAtr: donchian/bb/supertrend переиспользуют ряд вместо повторного atrPro.
  const robustAtr = computed(() => atr.value.map((a) => a.robustAtr));
  const supertrend = computed(() => supertrendPro(candles.value, {}, robustAtr.value));
  const donchian = computed(() => donchianPro(candles.value, 55, 20, robustAtr.value));
  const bb = computed(() => bollingerSqueezePro(candles.value, 20, 2.0, 1.5, 120, robustAtr.value));
  const mansfield = computed(() => (benchCandles.value.length > 0 ? mansfieldRs(candles.value, benchCandles.value) : []));
  const rsi = computed(() => rsiPro(candles.value));
  const atr = computed(() => atrPro(candles.value));
  const volume = computed(() => volumePro(candles.value));
  // Лениво: 0 нагрузки, пока слой выключен; окно адаптируется к ТФ (D/W/M/Y).
  const rvwap = computed<RvwapPoint[] | null>(() => {
    if (!flags.value.rvwap) return null;
    return rollingVwapPro(candles.value, {
      windowBars: getRvwapWindowForTf(flags.value.rvwapWindow, tf.value),
      atrSeries: atr.value,
      sma200Series: sma200.value,
    });
  });

  const signalReport = computed<SignalReport | null>(() => {
    if (!signalPanelOpen.value) return null; // 0 нагрузки в кадре смены тикера
    return buildSignalReport({
      candles: candles.value,
      ema20: ema20.value,
      sma50: sma50.value,
      sma200: sma200.value,
      rsi: rsi.value,
      atr: atr.value,
      volume: volume.value,
      obv: obvICalc.value,
      rs: hasRsPeer.value ? rsPoints.value : [],
      supertrend: supertrend.value,
      donchian: donchian.value,
      bb: bb.value,
      mansfieldRs: mansfield.value,
    });
  });

  // Точка-verdict на кнопке «Сигналы»: при закрытой панели — отменяемый фоновый расчёт.
  const signalVerdict = ref<SignalVerdict | null>(null);
  let idleToken = 0;
  let idleHandle: number | null = null;
  const scheduleIdle = (run: () => void): void => {
    const w = window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
    if (typeof w.requestIdleCallback === "function") idleHandle = w.requestIdleCallback(run, { timeout: 600 });
    else idleHandle = window.setTimeout(run, 150) as unknown as number;
  };
  const cancelIdle = (handle: number | null): void => {
    const w = window as unknown as { cancelIdleCallback?: (handle: number) => void };
    if (typeof w.cancelIdleCallback === "function" && handle !== null) w.cancelIdleCallback(handle);
    else if (handle !== null) window.clearTimeout(handle);
  };
  const verdictKey = computed(() =>
    `${candles.value.length}|${candles.value.at(-1)?.date ?? ""}`); // live-тики того же бара не дёргают фон
  watch([verdictKey, signalPanelOpen], ([, open]) => {
    cancelIdle(idleHandle);
    idleHandle = null;
    if (open) return; // при открытой панели вердикт синхронизируется из signalReport
    signalVerdict.value = null;
    if (candles.value.length === 0) return;
    const token = ++idleToken;
    scheduleIdle(() => {
      if (token !== idleToken || signalPanelOpen.value) return;
      const report = buildSignalReport({
        candles: candles.value,
        ema20: ema20.value,
        sma50: sma50.value,
        sma200: sma200.value,
        rsi: rsi.value,
        atr: atr.value,
        volume: volume.value,
        obv: obvICalc.value,
        rs: hasRsPeer.value ? rsPoints.value : [],
        supertrend: supertrend.value,
        donchian: donchian.value,
        bb: bb.value,
        mansfieldRs: mansfield.value,
      });
      signalVerdict.value = report.verdict;
    });
  }, { immediate: true });

  watch(signalReport, (report) => {
    if (signalPanelOpen.value) signalVerdict.value = report?.verdict ?? null;
  });

  // ——— Панель «Ожидание КС (к MA200)»: ленивая загрузка SYN:KS_EXPECT_1Y (D) ———
  const ksExpectDaily = ref<Candle[]>([]);
  const ksExpectLoaded = ref(false);
  let ksCtl: AbortController | null = null;
  async function loadKsExpect(force = false): Promise<void> {
    ksCtl?.abort();
    const ctl = new AbortController();
    ksCtl = ctl;
    const rows = await loadKsExpectDaily(ctl.signal, force);
    if (ctl.signal.aborted) return;
    ksExpectDaily.value = rows;
    ksExpectLoaded.value = true;
  }
  watch(() => flags.value.ksExpect, (on) => {
    if (on && ksExpectDaily.value.length === 0) void loadKsExpect(false);
  }, { immediate: true });
  onUnmounted(() => { ksCtl?.abort(); });
  // Дневная гистограмма считается один раз на загруженный ряд (не на смену тикера/ТФ).
  const ksExpectDailyHist = computed(() => computeKsExpectHistogramDaily(ksExpectDaily.value));
  const ksExpect = computed(() => (flags.value.ksExpect
    ? alignKsExpectHistogram(candles.value, ksExpectDailyHist.value, tf.value) : []));
  const ksExpectUnavailable = computed(() =>
    flags.value.ksExpect && ksExpectLoaded.value && ksExpectDaily.value.length === 0);

  return { flags, patch, ema20, sma50, sma200, obvICalc, rsi, atr, volume, rvwap, supertrend, donchian, bb, mansfield, signalReport, signalVerdict, ksExpect, ksExpectUnavailable, refreshKsExpect: () => loadKsExpect(true) };
}
