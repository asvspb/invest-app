/**
 * @fileoverview Состояние индикаторов «Графика» (localStorage) + расчёт всех Pro-серий
 * и отчёта «Сигналов». Вынесено из ChartView.vue в рамках Этапа 1 (разгрузка).
 */

import { computed, ref, watch, type Ref } from "vue";
import { calculateEMA, calculateSMA, type Candle, type IndicatorPoint, type RsPoint } from "@shared/indicators";
import { atrPro, rsiPro, volumePro, type AtrProPoint, type RsiProPoint, type VolumeProPoint } from "@shared/indicators-pro";
import { calculateObvICalc, OBV_ICALC_DEFAULTS, type ObvICalcResult } from "@shared/obv-icalc";
import { buildSignalReport, type SignalReport } from "@shared/chart-signal-guide";
import { useChartSettings } from "./useChartSettings";
import { bollingerSqueezePro, donchianPro, mansfieldRs, supertrendPro, type BollingerPoint, type DonchianPoint, type MansfieldRsPoint, type SupertrendPoint } from "@shared/chart-trend-indicators";
import { getRvwapWindowForTf, rollingVwapPro, RVWAP_WINDOW_PRESETS, type RvwapPoint, type RvwapWindowPreset } from "@shared/chart-rvwap";
import type { ChartTimeframe } from "@shared/candles-aggregate";
import { computeAutoFib, needsAutoFibLiveUpdate, type AutoFibCandle, type AutoFibResult } from "@shared/chart-auto-fib";
import { useChartMacroPanes, type ChartMacroPanesApi } from "./useChartMacroPanes";
import { useChartKsCycle, type ChartKsCycleApi } from "./useChartKsCycle";
import { applyLiveVolumeOverride, applyRvolPace, getRvolPeriodForTf, type LiveVolumeOverride } from "@shared/volume-rvol";
import type { ChartLiveQuote } from "./useChartQuotes";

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
  /** Панель «Ключевая ставка ЦБ (к MA200)»: KEYRATE минус SMA 200. */
  keyRate: boolean;
  /** Панель «Наклон КБД 10Y−2Y (к MA200)»: SYN:ZCYC_10Y2Y минус SMA 200. */
  zcycSlope: boolean;
  /** Инверсия zcycSlope (close → −close до SMA200): эквивалент 2Y−10Y, укручение = плюс. */
  zcycSlopeInvert: boolean;
  /** Панель «Цикл КС (1→2→3)»: композитный каскад КБД → ожидания → RGBI. */
  ksCycle: boolean;
  /** Авто-«Фибоначчи»: уровни коррекции по ATH/ATL отображаемого ряда. */
  autoFib: boolean;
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
  rvwap: false, rvwapWindow: 63, ksExpect: false, keyRate: false, zcycSlope: false, zcycSlopeInvert: false, rsMode: "mansfield",
  ksCycle: false,
  autoFib: false,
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
  /** Универсальный конвейер макро-гистограмм (Ожидание КС / КС ЦБ / Наклон КБД). */
  macro: ChartMacroPanesApi;
  /** Композитный «Цикл КС (1→2→3)»: ленивые ряды, выравнивание, живой тик RGBI. */
  ksCycle: ChartKsCycleApi;
  /** Живой тик: display-only оверлей объёма последнего бара (без записи в историю). */
  onVolumeLiveTick(quote: ChartLiveQuote): void;
  /** Авто-«Фибоначчи»: сетка уровней по ATH/ATL (null = выключен/плоский ряд). */
  autoFib: Ref<AutoFibResult | null>;
  /** Живой тик авто-«Фибоначчи»: O(1)-гард пробоя ATH/ATL (сброс — сменой candles/tf). */
  onAutoFibLiveTick(quote: ChartLiveQuote): void;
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
  const liveOverride = ref<LiveVolumeOverride | null>(null);
  const paceNow = ref(new Date());
  watch([candles, tf], () => { liveOverride.value = null; paceNow.value = new Date(); autoFibEpoch.value = 0; });
  const volume = computed(() => applyRvolPace(
    applyLiveVolumeOverride(volumePro(candles.value, getRvolPeriodForTf(tf.value)), liveOverride.value, tf.value),
    tf.value, paceNow.value,
  ));
  function onVolumeLiveTick(quote: ChartLiveQuote): void {
    if (!Number.isFinite(quote.open) || !Number.isFinite(quote.close)) return;
    paceNow.value = new Date();
    liveOverride.value = { date: quote.date, volume: quote.liveVolume, isUp: quote.close >= quote.open };
  }
  // Лениво: 0 нагрузки, пока слой выключен; окно адаптируется к ТФ (D/W/M/Y).
  const rvwap = computed<RvwapPoint[] | null>(() => {
    if (!flags.value.rvwap) return null;
    return rollingVwapPro(candles.value, {
      windowBars: getRvwapWindowForTf(flags.value.rvwapWindow, tf.value),
      atrSeries: atr.value,
      sma200Series: sma200.value,
    });
  });

  // Авто-«Фибоначчи»: пересчёт только при смене candles/tf/флага или пробое ATH/ATL (epoch).
  const autoFibEpoch = ref(0);
  const autoFib = computed<AutoFibResult | null>(() => {
    void autoFibEpoch.value;
    if (!flags.value.autoFib) return null;
    return computeAutoFib(candles.value);
  });
  /** O(1)-гард живого тика: эпоха растёт только когда бар пробил ATH или ATL (TD-50). */
  function onAutoFibLiveTick(quote: ChartLiveQuote): void {
    if (!flags.value.autoFib) return;
    const bar: AutoFibCandle = { date: quote.date, high: quote.high, low: quote.low };
    if (!needsAutoFibLiveUpdate(autoFib.value, bar)) return;
    autoFibEpoch.value += 1;
  }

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

  // ——— Макро-гистограммы «к MA200»: ленивый фетч и выравнивание делегированы ———
  const macro = useChartMacroPanes(flags, candles, tf);
  // ——— Композитный «Цикл КС (1→2→3)»: ленивая загрузка + живой тик RGBI ———
  const ksCycle = useChartKsCycle(flags, candles, tf);

  return { flags, patch, ema20, sma50, sma200, obvICalc, rsi, atr, volume, rvwap, supertrend, donchian, bb, mansfield, signalReport, signalVerdict, macro, ksCycle, onVolumeLiveTick, autoFib, onAutoFibLiveTick };
}
