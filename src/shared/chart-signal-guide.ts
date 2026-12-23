/**
 * @fileoverview Движок сигналов «Графика»: веса/роли осей, взвешенный баланс
 * (честный потолок ±100 %), режим риска по волатильности и сводный отчёт.
 * Функции оценки осей — в chart-signal-axes.ts, правила — в chart-confluence.ts.
 */

import type { Candle, IndicatorPoint, RsPoint } from "./indicators";
import type { AtrProPoint, RsiProPoint, VolumeProPoint } from "./indicators-pro";
import type { ObvICalcResult } from "./obv-icalc";
import { AXIS_LABELS, CHART_VERDICT_INTERPRETATIONS, CHART_WATCH_NEXT_TEXT, chartVerdictCodeOf, type AxisId, type ChartVerdictCode } from "./chart-indicator-guide-text";
import type { BollingerPoint, DonchianPoint, MansfieldRsPoint, SupertrendPoint } from "./chart-trend-indicators";
import {
  evaluateAxisStates as evaluateAxisStatesImpl,
  lastDistAtr,
  lastValue,
  volatilityRegimeOf,
} from "./chart-signal-axes";
import { buildConfluenceContext, evaluateConfluence, isExtremeOverheat, overallVerdict, type ConfluenceInsight } from "./chart-confluence";

/** Уровень отмены идеи из последнего валидного Pro Supertrend. */
export function stopLevelOf(supertrend: SupertrendPoint[] | undefined, close: number): StopLevel | null {
  const st = supertrend?.at(-1);
  if (!st || st.value === null || close <= 0) return null;
  return { price: st.value, pct: ((st.value - close) / close) * 100, dir: st.dir };
}

export type AxisTone = "bullish" | "bearish" | "neutral" | "caution" | "unavailable";

export interface AxisState {
  id: AxisId;
  toggleId: string;
  tone: AxisTone;
  title: string;
  detail: string;
  /** Вес оси в сводке (направленная сумма = 85). */
  weightPct: number;
  /** primary — счётчик баланса, filter — смягчённый счётчик, modifier — вне знаменателя. */
  role: "primary" | "filter" | "modifier";
}

/** Веса осей: направленные 85 (Тренд 40 / Импульс 20 / RS 15 / Объём 10) + Волатильность 0. */
export const AXIS_WEIGHTS: Record<AxisId, number> = {
  trend: 40, momentum: 20, volatility: 0, rs: 15, volume: 10,
  // «macro» в сводке не участвует (mkAxis("macro") не вызывается) — вес 0 для полноты типа.
  macro: 0,
};

export type InsightKind = "confirm" | "opportunity" | "warning" | "conflict";

export interface SignalReport {
  verdict: "bullish" | "bearish" | "caution" | "neutral";
  verdictText: string;
  /** Код вердикта для интерпретаций (аддитивно, логика вердиктов не тронута). */
  verdictCode: ChartVerdictCode;
  /** One-line интерпретация «что это значит» (спека signal-layers-copy §2.5). */
  verdictInterpretation: string;
  /** «Что смотреть дальше» по блокам панели (спека §2.6). */
  watchNext: { verdict: string; insights: string; axes: string };
  axes: AxisState[];
  insights: ConfluenceInsight[];
  availableAxes: number;
  /** Взвешенный баланс направленных осей −100..+100 (честный потолок ±100 %). */
  weightedScorePct: number;
  /** Режим риска по волатильности (volatility — modifier, вне знаменателя баланса). */
  volatilityRegime: VolatilityRegime;
  /** Уровень отмены идеи из Pro Supertrend (null = ST выключен или прогрев). */
  stopLevel: StopLevel | null;
  donchianPosPct: number | null;
  isSqueeze: boolean;
  mansfieldPct: number | null;
}

/** Режим риска по волатильности. */
export type VolatilityRegime = "squeeze" | "normal" | "stretched" | "storm" | "unavailable";

/** Метки режима для панели «Сигналы» (сборка view-model — в .ts, не в .vue). */
export const VOLATILITY_REGIME_LABELS: Record<VolatilityRegime, string> = {
  squeeze: "Сжатие", normal: "Норма", stretched: "Растянута", storm: "Шторм", unavailable: "—",
};

export interface SignalInputs {
  candles: Candle[];
  ema20: IndicatorPoint[];
  sma50: IndicatorPoint[];
  sma200: IndicatorPoint[];
  rsi: RsiProPoint[];
  atr: AtrProPoint[];
  volume: VolumeProPoint[];
  /** null = тикер без объёма. */
  obv: ObvICalcResult | null;
  rs: RsPoint[];
  supertrend?: SupertrendPoint[];
  donchian?: DonchianPoint[];
  bb?: BollingerPoint[];
  mansfieldRs?: MansfieldRsPoint[];
}

export interface StopLevel { price: number; pct: number; dir: 1 | -1 }

const FLAT_SLOPE_ATR = 0.08;
const FLAT_SPREAD_ATR = 0.6;
const FLAT_SLOPE_BARS = 5;

/** ATR-нормированный детектор боковика: одинаково точен для RGBI и BTC. */
export function isFlatMarket(ema20: IndicatorPoint[], sma50: IndicatorPoint[], robustAtr: number | null, index: number): boolean {
  const emaNow = ema20[index]?.value;
  const emaPast = ema20[index - FLAT_SLOPE_BARS]?.value;
  const sma50Now = sma50[index]?.value;
  if (emaNow === null || emaNow === undefined || emaPast === null || emaPast === undefined) return false;
  if (sma50Now === null || sma50Now === undefined || robustAtr === null || robustAtr <= 0) return false;
  const slopeAtr = Math.abs(emaNow - emaPast) / (FLAT_SLOPE_BARS * robustAtr);
  const spreadAtr = Math.abs(emaNow - sma50Now) / robustAtr;
  return slopeAtr < FLAT_SLOPE_ATR && spreadAtr < FLAT_SPREAD_ATR;
}

/** Оценка всех 5 осей (реализация в chart-signal-axes.ts). */
export function evaluateAxisStates(inputs: SignalInputs): AxisState[] {
  return evaluateAxisStatesImpl(inputs);
}

/**
 * Взвешенный баланс направленных осей −100..+100 (fix A01/F10): знаменатель = сумма
 * весов осей с role !== "modifier" И tone !== "unavailable". neutral/caution направленных
 * осей остаются в знаменателе; volatility (modifier, вес 0) исключена — честный потолок ±100 %.
 */
export function weightedScorePct(axes: AxisState[]): number {
  const counted = axes.filter((a) => a.role !== "modifier" && a.tone !== "unavailable");
  const availWeight = counted.reduce((a, x) => a + x.weightPct, 0);
  if (availWeight <= 0) return 0;
  const sign = (tone: AxisTone): number => (tone === "bullish" ? 1 : tone === "bearish" ? -1 : 0);
  const raw = counted.reduce((a, x) => a + sign(x.tone) * x.weightPct, 0);
  return Math.round((raw / availWeight) * 100);
}

/** Полный отчёт «Сигналов»: оси + связки + вердикт. */
export function buildSignalReport(inputs: SignalInputs): SignalReport {
  const axes = evaluateAxisStates(inputs);
  const ctx = inputs.candles.length > 0 ? buildConfluenceContext(inputs, axes) : null;
  const insights = ctx ? evaluateConfluence(ctx) : [];
  const { verdict, verdictText, availableAxes } = overallVerdict(axes, insights, ctx ? isExtremeOverheat(ctx) : false);
  const verdictCode = chartVerdictCodeOf(verdict, verdictText);
  const close = inputs.candles.at(-1)?.close ?? 0;
  const distAtr = lastDistAtr(close, lastValue(inputs.ema20), inputs.atr.at(-1));
  const stopLevel = stopLevelOf(inputs.supertrend, close);
  const isSqueeze = inputs.bb?.at(-1)?.isSqueeze ?? false;
  const hasConflict = insights.some((i) => i.kind === "conflict" || i.kind === "warning");
  return {
    verdict, verdictText, verdictCode,
    verdictInterpretation: CHART_VERDICT_INTERPRETATIONS[verdictCode],
    watchNext: {
      verdict: stopLevel ? CHART_WATCH_NEXT_TEXT.verdictStop : CHART_WATCH_NEXT_TEXT.verdictNoStop,
      insights: isSqueeze
        ? CHART_WATCH_NEXT_TEXT.squeeze
        : hasConflict
          ? CHART_WATCH_NEXT_TEXT.conflict
          : CHART_WATCH_NEXT_TEXT.agreement,
      axes: CHART_WATCH_NEXT_TEXT.axes,
    },
    axes, insights, availableAxes, weightedScorePct: weightedScorePct(axes),
    volatilityRegime: volatilityRegimeOf(inputs.bb?.at(-1), inputs.atr.at(-1), distAtr),
    stopLevel,
    donchianPosPct: inputs.donchian?.at(-1)?.posPct ?? null,
    isSqueeze,
    mansfieldPct: inputs.mansfieldRs?.at(-1)?.mansfieldPct ?? null,
  };
}

/** До 3 наиболее важных карточек связок/конфликтов (порядок = приоритет). */

export { AXIS_LABELS };
export { lastDistAtr };
