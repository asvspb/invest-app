/**
 * @fileoverview Движок сигналов «Графика»: оценка 5 осей (Cardwell RSI, ATR-боковик,
 * RVOL, Clean OBV) + 7 меж-индикаторных правил + сводный вердикт. Чистые функции.
 */

import type { Candle, IndicatorPoint, RsPoint } from "./indicators";
import type { AtrProPoint, RsiProPoint, VolumeProPoint } from "./indicators-pro";
import type { ObvICalcResult } from "./obv-icalc";
import { AXIS_LABELS, type AxisId } from "./chart-indicator-guide-text";
import type { BollingerPoint, DonchianPoint, MansfieldRsPoint, SupertrendPoint } from "./chart-trend-indicators";

/** Уровень отмены идеи из последнего валидного Pro Supertrend. */
export function stopLevelOf(supertrend: SupertrendPoint[] | undefined, close: number): StopLevel | null {
  const st = supertrend?.at(-1);
  if (!st || st.value === null || close <= 0) return null;
  return { price: st.value, pct: ((st.value - close) / close) * 100, dir: st.dir };
}
import { buildConfluenceContext, evaluateConfluence, overallVerdict, type ConfluenceInsight } from "./chart-confluence";

export type AxisTone = "bullish" | "bearish" | "neutral" | "caution" | "unavailable";

export interface AxisState {
  id: AxisId;
  toggleId: string;
  tone: AxisTone;
  title: string;
  detail: string;
  /** Вес оси в сводке (сумма весов = 100). */
  weightPct: number;
  /** Объём — вторичный фильтр (10%), остальные — первичные оси. */
  role: "primary" | "filter";
}

/** Веса 5 осей (Тренд 40 / Импульс 20 / Волатильность 15 / RS 15 / Объём 10). */
export const AXIS_WEIGHTS: Record<AxisId, number> = {
  trend: 40, momentum: 20, volatility: 15, rs: 15, volume: 10,
};

const AXIS_ROLE: Record<AxisId, "primary" | "filter"> = {
  trend: "primary", momentum: "primary", volatility: "primary", rs: "primary", volume: "filter",
};

export type InsightKind = "confirm" | "opportunity" | "warning" | "conflict";

export interface SignalReport {
  verdict: "bullish" | "bearish" | "caution" | "neutral";
  verdictText: string;
  axes: AxisState[];
  insights: ConfluenceInsight[];
  availableAxes: number;
  /** Взвешенный баланс осей −100..+100 (веса 40/20/15/15/10, ренормализация по доступным). */
  weightedScorePct: number;
  /** Уровень отмены идеи из Pro Supertrend (null = ST выключен или прогрев). */
  stopLevel: StopLevel | null;
  donchianPosPct: number | null;
  isSqueeze: boolean;
  mansfieldPct: number | null;
}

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
const DIST_ATR_STRETCH = 2.0;
const VOL_RANK_STORM = 85;
const VOL_RANK_SQUEEZE = 15;
const RS_DELTA_WINDOW = 20;
const RS_DELTA_STRONG = 2;

/** Последнее не-null значение ряда. */
function lastValue(points: IndicatorPoint[]): number | null {
  for (let i = points.length - 1; i >= 0; i -= 1) {
    const v = points[i]?.value;
    if (v !== null && v !== undefined) return v;
  }
  return null;
}

function last(points: Candle[]): Candle {
  return points[points.length - 1]!;
}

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

function trendAxis(candles: Candle[], ema20: IndicatorPoint[], sma50: IndicatorPoint[], sma200: IndicatorPoint[], robustAtr: number | null): AxisState {
  const t = candles.length - 1;
  const base: AxisState = { id: "trend", toggleId: "sma200", weightPct: AXIS_WEIGHTS.trend, role: "primary", tone: "unavailable", title: "Недостаточно данных", detail: "Нужно минимум 20 баров истории" };
  if (t < 20) return base;
  const close = last(candles).close;
  const ema = lastValue(ema20);
  const sma50v = lastValue(sma50);
  const sma200v = lastValue(sma200);
  const flat = isFlatMarket(ema20, sma50, robustAtr, t);
  if (flat) return { id: "trend", toggleId: "sma200", weightPct: AXIS_WEIGHTS.trend, role: AXIS_ROLE.trend, tone: "neutral", title: "Боковик / плоский тренд", detail: "EMA 20 и SMA 50 сплелись в пределах 0,6 ATR" };
  if (sma200v !== null) {
    if (close > sma200v && ema !== null && sma50v !== null && ema > sma50v && close >= ema)
      return { id: "trend", toggleId: "sma200", weightPct: AXIS_WEIGHTS.trend, role: AXIS_ROLE.trend, tone: "bullish", title: "Устойчивый рост", detail: `+${(((close - sma200v) / sma200v) * 100).toFixed(1)} % к SMA 200` };
    if (close > sma200v && ema !== null && close < ema)
      return { id: "trend", toggleId: "sma200", weightPct: AXIS_WEIGHTS.trend, role: AXIS_ROLE.trend, tone: "caution", title: "Откат в растущем тренде", detail: "Цена ниже EMA 20, но над SMA 200" };
    if (close <= sma200v && ema !== null && sma50v !== null && ema < sma50v && close <= ema)
      return { id: "trend", toggleId: "sma200", weightPct: AXIS_WEIGHTS.trend, role: AXIS_ROLE.trend, tone: "bearish", title: "Нисходящий тренд", detail: `−${(((sma200v - close) / sma200v) * 100).toFixed(1)} % к SMA 200` };
    return { id: "trend", toggleId: "sma200", weightPct: AXIS_WEIGHTS.trend, role: AXIS_ROLE.trend, tone: "neutral", title: "Переходная фаза / отскок", detail: "Средние не согласованы" };
  }
  const note = " (по EMA20/SMA50, для SMA200 мало баров)";
  if (ema !== null && sma50v !== null && ema > sma50v && close >= ema)
    return { id: "trend", toggleId: "sma200", weightPct: AXIS_WEIGHTS.trend, role: AXIS_ROLE.trend, tone: "bullish", title: "Рост по EMA20/SMA50" + note, detail: "Цена над EMA 20 и SMA 50" };
  if (ema !== null && sma50v !== null && ema < sma50v && close <= ema)
    return { id: "trend", toggleId: "sma200", weightPct: AXIS_WEIGHTS.trend, role: AXIS_ROLE.trend, tone: "bearish", title: "Снижение по EMA20/SMA50" + note, detail: "Цена под EMA 20 и SMA 50" };
  return { id: "trend", toggleId: "sma200", weightPct: AXIS_WEIGHTS.trend, role: AXIS_ROLE.trend, tone: "neutral", title: "Переходная фаза" + note, detail: "Средние не согласованы" };
}

function volatilityAxis(close: number, atr: AtrProPoint[], ema: number | null): AxisState {
  const lastAtr = atr.at(-1);
  const robustAtr = lastAtr?.robustAtr ?? null;
  if (robustAtr === null || !lastAtr) return { id: "volatility", toggleId: "atr", weightPct: AXIS_WEIGHTS.volatility, role: AXIS_ROLE.volatility, tone: "unavailable", title: "Недостаточно данных", detail: "ATR требует накопленной истории" };
  const volRank = lastAtr.volRank;
  const atrPct = lastAtr.atrPct ?? 0;
  const pctText = volRank !== null ? `P${Math.round(volRank)}` : "P—";
  const detailBase = `ATR ${atrPct.toFixed(1)} % (${pctText})`;
  const distAtr = ema !== null && robustAtr > 0 ? (close - ema) / robustAtr : 0;
  if (distAtr > DIST_ATR_STRETCH) return { id: "volatility", toggleId: "atr", weightPct: AXIS_WEIGHTS.volatility, role: AXIS_ROLE.volatility, tone: "caution", title: "Цена растянута вверх", detail: `+${distAtr.toFixed(1)} ATR от EMA 20 · ${detailBase}` };
  if (distAtr < -DIST_ATR_STRETCH) return { id: "volatility", toggleId: "atr", weightPct: AXIS_WEIGHTS.volatility, role: AXIS_ROLE.volatility, tone: "caution", title: "Сильный отрыв вниз", detail: `−${Math.abs(distAtr).toFixed(1)} ATR от EMA 20 · ${detailBase}` };
  if (volRank !== null && volRank > VOL_RANK_STORM) return { id: "volatility", toggleId: "atr", weightPct: AXIS_WEIGHTS.volatility, role: AXIS_ROLE.volatility, tone: "caution", title: "Штормовая волатильность", detail: `размах в верхних 15 % за полгода · ${detailBase} — размер позиции лучше уменьшить` };
  if (volRank !== null && volRank < VOL_RANK_SQUEEZE) return { id: "volatility", toggleId: "atr", weightPct: AXIS_WEIGHTS.volatility, role: AXIS_ROLE.volatility, tone: "neutral", title: "Сжатие волатильности", detail: `${detailBase} · спокойная пружина — часто предшествует сильному движению` };
  return { id: "volatility", toggleId: "atr", weightPct: AXIS_WEIGHTS.volatility, role: AXIS_ROLE.volatility, tone: "neutral", title: "Спокойный диапазон", detail: distAtr !== 0 ? `${distAtr > 0 ? "+" : ""}${distAtr.toFixed(1)} ATR от EMA 20 · ${detailBase}` : detailBase };
}

function momentumAxis(close: number, rsi: RsiProPoint[], sma200v: number | null, ema: number | null, sma50v: number | null): AxisState {
  const lastRsi = rsi.at(-1);
  const value = lastRsi?.value ?? null;
  if (value === null || !lastRsi) return { id: "momentum", toggleId: "rsi", weightPct: AXIS_WEIGHTS.momentum, role: AXIS_ROLE.momentum, tone: "unavailable", title: "Недостаточно данных", detail: "RSI 14 требует 15+ баров" };
  const slope = lastRsi.slope ?? 0;
  const slopeText = slope > 0 ? "ускоряется вверх" : slope < 0 ? "затухает" : "ровный";
  const bullMode = sma200v !== null ? close > sma200v : (ema !== null && sma50v !== null && ema > sma50v);
  const bearMode = sma200v !== null ? close < sma200v && (ema === null || sma50v === null || ema < sma50v) : (ema !== null && sma50v !== null && ema < sma50v);
  const withSlope = (tone: AxisTone, title: string, zone: string): AxisState =>
    ({ id: "momentum", toggleId: "rsi", weightPct: AXIS_WEIGHTS.momentum, role: AXIS_ROLE.momentum, tone, title, detail: `${zone} · RSI ${slope > 0 ? ">" : slope < 0 ? "<" : "="} EMA9 (${slopeText})` });
  if (bullMode) {
    if (value >= 75) return withSlope("caution", "Перекупленность в росте", "бычий режим зон 40–80");
    if (value >= 55) return withSlope("bullish", "Сильный импульс", "бычий режим зон 40–80");
    if (value >= 40) return withSlope("neutral", "Здоровый откат", "зона поддержки 40–55 в бычьем режиме");
    return withSlope("bearish", "Слабость импульса", "бычий режим зон 40–80");
  }
  if (bearMode) {
    if (value >= 58) return withSlope("caution", "У потолка отскока", "медвежий режим зон 20–60 — рост против тренда");
    if (value >= 30) return withSlope("bearish", "Давление продаж", "медвежий режим зон 20–60");
    return withSlope("caution", "Перепроданность", "медвежий режим зон 20–60 — перепроданность может длиться долго");
  }
  if (value >= 70) return withSlope("caution", "Перекупленность (классика)", "нейтральный режим 30/70");
  if (value <= 30) return withSlope("caution", "Перепроданность (классика)", "нейтральный режим 30/70");
  return withSlope("neutral", value >= 40 && value <= 60 ? "Нейтральный импульс" : value > 60 ? "Умеренный подъём" : "Умеренное ослабление", "нейтральный режим 30/70");
}

function volumeAxis(obv: ObvICalcResult | null, volume: VolumeProPoint[]): AxisState {
  if (obv === null || obv.points.length === 0) return { id: "volume", toggleId: "obv", weightPct: AXIS_WEIGHTS.volume, role: "filter", tone: "unavailable", title: "Нет данных об объёме", detail: "Оценка строится по цене, тренду, RSI и ATR%" };
  const point = obv.points.at(-1)!;
  const rvol = volume.at(-1)?.rvol ?? null;
  const rvolText = rvol !== null ? ` · RVOL ×${rvol.toFixed(1)}` : "";
  const cappedText = point.isCapped ? " · Аномальный объём последнего бара сглажен фильтром ×3" : "";
  if (point.ma !== null && point.value > point.ma && point.zScore > 0.5)
    return { id: "volume", toggleId: "obv", weightPct: AXIS_WEIGHTS.volume, role: "filter", tone: "bullish", title: "Приток объёма", detail: `z = +${point.zScore.toFixed(2)}σ${rvolText}${cappedText}` };
  if (point.ma !== null && point.value < point.ma && point.zScore < -0.5)
    return { id: "volume", toggleId: "obv", weightPct: AXIS_WEIGHTS.volume, role: "filter", tone: "bearish", title: "Отток объёма", detail: `z = −${Math.abs(point.zScore).toFixed(2)}σ${rvolText}${cappedText}` };
  return { id: "volume", toggleId: "obv", weightPct: AXIS_WEIGHTS.volume, role: "filter", tone: "neutral", title: "Баланс объёмов", detail: `z = ${point.zScore.toFixed(2)}σ${rvolText}${cappedText}` };
}

function rsAxis(rs: RsPoint[], mansfieldPct: number | null): AxisState {
  const unavailable: AxisState = { id: "rs", toggleId: "rs", weightPct: AXIS_WEIGHTS.rs, role: "primary", tone: "unavailable", title: "Нет пары к бенчмарку", detail: "RS строится для индексных инструментов" };
  // Классический путь: RS-пара IMOEX/RGBI за 20 баров.
  if (rs.length >= RS_DELTA_WINDOW + 1) {
    const lastRs = rs.at(-1)!.value;
    const ago = rs[rs.length - 1 - RS_DELTA_WINDOW]!.value;
    if (ago > 0) {
      const delta = (lastRs / ago - 1) * 100;
      if (delta > RS_DELTA_STRONG) return { id: "rs", toggleId: "rs", weightPct: AXIS_WEIGHTS.rs, role: AXIS_ROLE.rs, tone: "bullish", title: "Сильнее бенчмарка", detail: `RS +${delta.toFixed(1)} % за ${RS_DELTA_WINDOW} баров` };
      if (delta < -RS_DELTA_STRONG) return { id: "rs", toggleId: "rs", weightPct: AXIS_WEIGHTS.rs, role: AXIS_ROLE.rs, tone: "bearish", title: "Слабее бенчмарка", detail: `RS ${delta.toFixed(1)} % за ${RS_DELTA_WINDOW} баров` };
      return { id: "rs", toggleId: "rs", weightPct: AXIS_WEIGHTS.rs, role: AXIS_ROLE.rs, tone: "neutral", title: "Вровень с бенчмарком", detail: `RS ${delta >= 0 ? "+" : ""}${delta.toFixed(1)} % за ${RS_DELTA_WINDOW} баров` };
    }
  }
  // Mansfield-фолбэк: акции MOEX с ленивым IMOEX.
  if (mansfieldPct !== null) {
    if (mansfieldPct > 1) return { id: "rs", toggleId: "rs", weightPct: AXIS_WEIGHTS.rs, role: AXIS_ROLE.rs, tone: "bullish", title: "Обгоняет бенчмарк", detail: `Mansfield RS +${mansfieldPct.toFixed(1)} %` };
    if (mansfieldPct < -1) return { id: "rs", toggleId: "rs", weightPct: AXIS_WEIGHTS.rs, role: AXIS_ROLE.rs, tone: "bearish", title: "Отстаёт от бенчмарка", detail: `Mansfield RS ${mansfieldPct.toFixed(1)} %` };
    return { id: "rs", toggleId: "rs", weightPct: AXIS_WEIGHTS.rs, role: AXIS_ROLE.rs, tone: "neutral", title: "Вровень с бенчмарком", detail: `Mansfield RS ${mansfieldPct >= 0 ? "+" : ""}${mansfieldPct.toFixed(1)} %` };
  }
  return unavailable;
}

/** Оценка всех 5 осей. */
export function evaluateAxisStates(inputs: SignalInputs): AxisState[] {
  const { candles, ema20, sma50, sma200, rsi, atr, volume, obv, rs, mansfieldRs } = inputs;
  const close = candles.length > 0 ? last(candles).close : 0;
  const ema = lastValue(ema20);
  const sma50v = lastValue(sma50);
  const sma200v = lastValue(sma200);
  const robustAtr = atr.at(-1)?.robustAtr ?? null;
  return [
    trendAxis(candles, ema20, sma50, sma200, robustAtr),
    volatilityAxis(close, atr, ema),
    momentumAxis(close, rsi, sma200v, ema, sma50v),
    volumeAxis(obv, volume),
    rsAxis(rs, mansfieldRs?.at(-1)?.mansfieldPct ?? null),
  ];
}

/** Взвешенный скор −100..+100 с ренормализацией по доступным осям (веса AXIS_WEIGHTS). */
export function weightedScorePct(axes: AxisState[]): number {
  const counted = axes.filter((a) => a.tone !== "unavailable");
  const availWeight = counted.reduce((a, x) => a + x.weightPct, 0);
  if (availWeight <= 0) return 0;
  const sign = (tone: AxisTone): number => (tone === "bullish" ? 1 : tone === "bearish" ? -1 : 0);
  const raw = counted.reduce((a, x) => a + sign(x.tone) * x.weightPct, 0);
  return Math.round((raw / availWeight) * 100);
}

/** Полный отчёт «Сигналов»: оси + связки + вердикт. */
export function buildSignalReport(inputs: SignalInputs): SignalReport {
  const axes = evaluateAxisStates(inputs);
  const insights = inputs.candles.length > 0 ? evaluateConfluence(buildConfluenceContext(inputs, axes)) : [];
  const { verdict, verdictText, availableAxes } = overallVerdict(axes, insights);
  return {
    verdict, verdictText, axes, insights, availableAxes, weightedScorePct: weightedScorePct(axes),
    stopLevel: stopLevelOf(inputs.supertrend, inputs.candles.at(-1)?.close ?? 0),
    donchianPosPct: inputs.donchian?.at(-1)?.posPct ?? null,
    isSqueeze: inputs.bb?.at(-1)?.isSqueeze ?? false,
    mansfieldPct: inputs.mansfieldRs?.at(-1)?.mansfieldPct ?? null,
  };
}

/** До 3 наиболее важных карточек связок/конфликтов (порядок = приоритет). */

export { AXIS_LABELS };
