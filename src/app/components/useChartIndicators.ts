/**
 * @fileoverview Состояние индикаторов «Графика» (localStorage) + расчёт всех Pro-серий
 * и отчёта «Сигналов». Вынесено из ChartView.vue в рамках Этапа 1 (разгрузка).
 */

import { computed, ref, watch, type Ref } from "vue";
import { calculateEMA, calculateSMA, type Candle, type IndicatorPoint, type RsPoint } from "@shared/indicators";
import { atrPro, rsiPro, volumePro, type AtrProPoint, type RsiProPoint, type VolumeProPoint } from "@shared/indicators-pro";
import { calculateObvICalc, OBV_ICALC_DEFAULTS, type ObvICalcResult } from "@shared/obv-icalc";
import { buildSignalReport, type SignalReport } from "@shared/chart-signal-guide";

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
}

/** Мувинги выключены по умолчанию — решение владельца от 13.12.2026 (`18b79af`). */
export const DEFAULT_FLAGS: ChartIndicatorFlags = {
  ema20: false, sma50: false, sma200: false,
  volume: true, obv: false, rsi: false, atr: true, rs: true,
  obvFlowPct: false, obvClassic: false, obvVolCap: true, obvInvert: false,
};

const STORAGE_KEY = "invest.chart.indicators.v1";

function loadFlags(): ChartIndicatorFlags {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_FLAGS };
    const parsed = JSON.parse(raw) as Partial<ChartIndicatorFlags>;
    const merged = { ...DEFAULT_FLAGS };
    for (const key of Object.keys(DEFAULT_FLAGS) as Array<keyof ChartIndicatorFlags>) {
      if (typeof parsed[key] === "boolean") merged[key] = parsed[key] as boolean;
    }
    return merged;
  } catch {
    return { ...DEFAULT_FLAGS };
  }
}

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
  signalReport: Ref<SignalReport>;
}

/** Все Pro-ряды считаются на одном проходе по candles → < 5 мс на 1500 баров. */
export function useChartIndicators(candles: Ref<Candle[]>, rsPoints: Ref<RsPoint[]>, hasRsPeer: Ref<boolean>): ChartIndicatorsApi {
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
    const result = calculateObvICalc(candles.value, {
      ...OBV_ICALC_DEFAULTS,
      volCap: flags.value.obvVolCap,
      weight: flags.value.obvClassic ? "classic" : "hybrid",
      mode: flags.value.obvFlowPct ? "normalized" : "cumulative",
      invertSignals: flags.value.obvInvert,
    });
    return result.hasVolume ? result : null;
  });
  const rsi = computed(() => rsiPro(candles.value));
  const atr = computed(() => atrPro(candles.value));
  const volume = computed(() => volumePro(candles.value));

  const signalReport = computed(() => buildSignalReport({
    candles: candles.value,
    ema20: ema20.value,
    sma50: sma50.value,
    sma200: sma200.value,
    rsi: rsi.value,
    atr: atr.value,
    volume: volume.value,
    obv: obvICalc.value,
    rs: hasRsPeer.value ? rsPoints.value : [],
  }));

  return { flags, patch, ema20, sma50, sma200, obvICalc, rsi, atr, volume, signalReport };
}
