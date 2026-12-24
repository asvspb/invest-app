/**
 * @fileoverview Оси «Сигналов» — функции оценки 5 осей (вынесено из chart-signal-guide.ts
 * ради бюджета < 300 строк; отклонение от списка файлов ТЗ задокументировано в отчёте).
 * Чистые функции: DOM не трогают.
 */

import type { Candle, IndicatorPoint, RsPoint } from "./indicators";
import { ATR_EPS, type AtrProPoint, type RsiProPoint, type VolumeProPoint } from "./indicators-pro";
import type { ObvICalcResult } from "./obv-icalc";
import type { AxisId } from "./chart-indicator-guide-text";
import type { BollingerPoint } from "./chart-trend-indicators";
import type { AxisState, AxisTone, SignalInputs, VolatilityRegime } from "./chart-signal-guide";
import { AXIS_WEIGHTS } from "./chart-signal-guide";
import { isFlatMarket } from "./chart-signal-guide";

/** toggleId оси → чекбокс слоя на графике. */
const TOGGLE_BY_AXIS: Record<AxisId, string> = {
  trend: "sma200", volatility: "atr", momentum: "rsi", volume: "obv", rs: "rs",
  // «macro» — ось только справочная (Ожидание КС), в отчёте Сигналов не строится.
  macro: "ksExpect",
};

const AXIS_ROLES: Record<AxisId, AxisState["role"]> = {
  trend: "primary", momentum: "primary", volatility: "modifier", rs: "primary", volume: "filter",
  macro: "modifier",
};

const DIST_ATR_STRETCH = 2.0;
const VOL_RANK_STORM = 85;
const VOL_RANK_SQUEEZE = 15;
const RS_DELTA_WINDOW = 20;
const RS_DELTA_STRONG = 2;
/** Порог flowZScore: выше — приток. */
const VOL_FLOW_BULL_Z = 0.5;
/** Порог flowZScore: ниже — отток. */
const VOL_FLOW_BEAR_Z = -0.5;

/** Последнее не-null значение ряда. */
export function lastValue(points: IndicatorPoint[]): number | null {
  for (let i = points.length - 1; i >= 0; i -= 1) {
    const v = points[i]?.value;
    if (v !== null && v !== undefined) return v;
  }
  return null;
}

/** Фабрика оси: вес и роль берутся из общих таблиц (никаких дублирующих литералов). */
function mkAxis(id: AxisId, tone: AxisTone, title: string, detail: string): AxisState {
  return { id, toggleId: TOGGLE_BY_AXIS[id], weightPct: AXIS_WEIGHTS[id], role: AXIS_ROLES[id], tone, title, detail };
}

/**
 * distAtr по floored effAtr (fix F-11): null, когда effAtr нет или ≤ 1e-12
 * (первый бар пробоя после Squeeze больше не даёт ложного перегрева).
 */
export function lastDistAtr(close: number, ema: number | null, lastAtr: AtrProPoint | undefined): number | null {
  const eff = lastAtr?.effAtr ?? null;
  return ema !== null && eff !== null && eff > ATR_EPS ? (close - ema) / eff : null;
}

/** Режим риска: squeeze / storm по volRank и сжатию, stretched по distAtr (fix A01). */
export function volatilityRegimeOf(bb: BollingerPoint | undefined, lastAtr: AtrProPoint | undefined, distAtr: number | null): VolatilityRegime {
  if (!lastAtr || lastAtr.effAtr === null) return "unavailable";
  const volRank = lastAtr.volRank;
  if ((bb?.isSqueeze ?? false) || (volRank !== null && volRank < VOL_RANK_SQUEEZE)) return "squeeze";
  if (volRank !== null && volRank > VOL_RANK_STORM) return "storm";
  if (distAtr !== null && Math.abs(distAtr) > DIST_ATR_STRETCH) return "stretched";
  return "normal";
}

function trendAxis(candles: Candle[], ema20: IndicatorPoint[], sma50: IndicatorPoint[], sma200: IndicatorPoint[], robustAtr: number | null): AxisState {
  const t = candles.length - 1;
  if (t < 20) return mkAxis("trend", "unavailable", "Недостаточно данных", "Нужно минимум 20 баров истории");
  const close = candles[t]!.close;
  const ema = lastValue(ema20);
  const sma50v = lastValue(sma50);
  const sma200v = lastValue(sma200);
  if (isFlatMarket(ema20, sma50, robustAtr, t))
    return mkAxis("trend", "neutral", "Боковик / плоский тренд", "EMA 20 и SMA 50 сплелись в пределах 0,6 ATR");
  if (sma200v !== null) {
    if (close > sma200v && ema !== null && sma50v !== null && ema > sma50v && close >= ema)
      return mkAxis("trend", "bullish", "Устойчивый рост", `+${(((close - sma200v) / sma200v) * 100).toFixed(1)} % к SMA 200`);
    if (close > sma200v && ema !== null && close < ema)
      return mkAxis("trend", "caution", "Откат в растущем тренде", "Цена ниже EMA 20, но над SMA 200");
    if (close <= sma200v && ema !== null && sma50v !== null && ema < sma50v && close <= ema)
      return mkAxis("trend", "bearish", "Нисходящий тренд", `−${(((sma200v - close) / sma200v) * 100).toFixed(1)} % к SMA 200`);
    return mkAxis("trend", "neutral", "Переходная фаза / отскок", "Средние не согласованы");
  }
  const note = " (по EMA20/SMA50, для SMA200 мало баров)";
  if (ema !== null && sma50v !== null && ema > sma50v && close >= ema)
    return mkAxis("trend", "bullish", "Рост по EMA20/SMA50" + note, "Цена над EMA 20 и SMA 50");
  if (ema !== null && sma50v !== null && ema < sma50v && close <= ema)
    return mkAxis("trend", "bearish", "Снижение по EMA20/SMA50" + note, "Цена под EMA 20 и SMA 50");
  return mkAxis("trend", "neutral", "Переходная фаза" + note, "Средние не согласованы");
}

function volatilityAxis(close: number, atr: AtrProPoint[], ema: number | null): AxisState {
  const lastAtr = atr.at(-1);
  if (!lastAtr || lastAtr.robustAtr === null)
    return mkAxis("volatility", "unavailable", "Недостаточно данных", "ATR требует накопленной истории");
  const volRank = lastAtr.volRank;
  const detailBase = `ATR ${(lastAtr.atrPct ?? 0).toFixed(1)} % (${volRank !== null ? `P${Math.round(volRank)}` : "P—"})`;
  const distAtr = lastDistAtr(close, ema, lastAtr);
  const distText = distAtr !== null ? `${distAtr > 0 ? "+" : distAtr < 0 ? "−" : ""}${Math.abs(distAtr).toFixed(1)} ATR от EMA 20 · ` : "";
  if (distAtr !== null && distAtr > DIST_ATR_STRETCH)
    return mkAxis("volatility", "caution", "Цена растянута вверх", `${distText}${detailBase}`);
  if (distAtr !== null && distAtr < -DIST_ATR_STRETCH)
    return mkAxis("volatility", "caution", "Сильный отрыв вниз", `${distText}${detailBase}`);
  if (volRank !== null && volRank > VOL_RANK_STORM)
    return mkAxis("volatility", "caution", "Штормовая волатильность", `размах в верхних 15 % за полгода · ${detailBase} — размер позиции лучше уменьшить`);
  if (volRank !== null && volRank < VOL_RANK_SQUEEZE)
    return mkAxis("volatility", "neutral", "Сжатие волатильности", `${detailBase} · спокойная пружина — часто предшествует сильному движению`);
  return mkAxis("volatility", "neutral", "Спокойный диапазон", `${distText}${detailBase}`);
}

/** Полуоткрытые интервалы Cardwell-RSI по режиму рынка (fix A16/F-21). */
function momentumAxis(close: number, rsi: RsiProPoint[], sma200v: number | null, ema: number | null, sma50v: number | null): AxisState {
  const lastRsi = rsi.at(-1);
  const value = lastRsi?.value ?? null;
  if (value === null || !lastRsi) return mkAxis("momentum", "unavailable", "Недостаточно данных", "RSI 14 требует 15+ баров");
  const slope = lastRsi.slope ?? 0;
  const slopeText = slope > 0 ? "ускоряется вверх" : slope < 0 ? "затухает" : "ровный";
  const bullMode = sma200v !== null ? close > sma200v : (ema !== null && sma50v !== null && ema > sma50v);
  const bearMode = sma200v !== null ? close < sma200v && (ema === null || sma50v === null || ema < sma50v) : (ema !== null && sma50v !== null && ema < sma50v);
  const withSlope = (tone: AxisTone, title: string, zone: string): AxisState =>
    mkAxis("momentum", tone, title, `${zone} · RSI ${slope > 0 ? ">" : slope < 0 ? "<" : "="} EMA9 (${slopeText})`);
  if (bullMode) {
    if (value >= 75) return withSlope("caution", "Перекупленность в росте", "бычий режим зон 40–80");
    if (value >= 55) return withSlope("bullish", "Сильный импульс", "бычий режим зон 40–80");
    if (value >= 40) return withSlope("neutral", "Здоровый откат", "зона поддержки 40–55 в бычьем режиме");
    return withSlope("bearish", "Слабость импульса", "бычий режим зон 40–80");
  }
  if (bearMode) {
    if (value >= 58) return withSlope("caution", "У потолка отскока", "медвежий режим зон 20–60 — рост против тренда");
    if (value > 30) return withSlope("bearish", "Давление продаж", "медвежий режим зон 20–60");
    return withSlope("caution", "Перепроданность", "медвежий режим зон 20–60 — перепроданность может длиться долго");
  }
  if (value >= 70 || value <= 30) return withSlope("caution", "Перекупленность/перепроданность (классика)", "нейтральный режим 30/70");
  if (value > 60) return withSlope("bullish", "Умеренный подъём", "нейтральный режим 30/70");
  if (value < 40) return withSlope("bearish", "Умеренное ослабление", "нейтральный режим 30/70");
  return withSlope("neutral", "Нейтральный импульс", "нейтральный режим 30/70");
}

/** Ось объёма читает стационарный flowZScore (не зависит от режима графика, fix A20). */
function volumeAxis(obv: ObvICalcResult | null, volume: VolumeProPoint[]): AxisState {
  if (obv === null || obv.points.length === 0)
    return mkAxis("volume", "unavailable", "Нет данных об объёме", "Оценка строится по цене, тренду, RSI и ATR%");
  const point = obv.points.at(-1)!;
  const volPoint = volume.at(-1);
  const volMissing = volPoint?.hasVolume === false;
  const rvol = volMissing ? null : volPoint?.rvol ?? null;
  let rvolText = volMissing ? " · объём н/д" : rvol !== null ? ` · RVOL ×${rvol.toFixed(1)}` : "";
  if (!volMissing && rvol !== null && volPoint?.isIncomplete) {
    if (volPoint.paceGuard) rvolText = ` · RVOL ×${rvol.toFixed(1)} (бар не закрыт)`;
    else if (volPoint.paceRvol !== null && volPoint.paceRvol !== undefined) {
      rvolText = ` · RVOL ×${rvol.toFixed(1)} (темп ~×${volPoint.paceRvol.toFixed(1)}, неполн.)`;
    } else rvolText = ` · RVOL ×${rvol.toFixed(1)} (неполн.)`;
  }
  const cappedText = point.isCapped ? " · Аномальный объём последнего бара сглажен фильтром ×3" : "";
  const z = point.flowZScore;
  const zText = `поток z = ${z === null ? "—" : z > 0 ? "+" : z < 0 ? "−" : ""}${z === null ? "" : Math.abs(z).toFixed(2)}σ${rvolText}${cappedText}`;
  if (z !== null && z > VOL_FLOW_BULL_Z) return mkAxis("volume", "bullish", "Приток объёма", zText);
  if (z !== null && z < VOL_FLOW_BEAR_Z) return mkAxis("volume", "bearish", "Отток объёма", zText);
  return mkAxis("volume", "neutral", "Баланс объёмов", zText);
}

/**
 * Единая 2×2 матрица оси RS (fix A06): mansfieldPct × rsDelta20.
 * Устойчивое лидерство/отставание требуют согласованности обоих, иначе neutral.
 */
function rsMatrix(mansfieldPct: number | null, rsDelta: number | null): AxisState {
  const deltaText = rsDelta !== null ? ` · RS ${rsDelta >= 0 ? "+" : ""}${rsDelta.toFixed(1)} % за ${RS_DELTA_WINDOW} баров` : "";
  const mansText = mansfieldPct !== null ? `Mansfield RS ${mansfieldPct >= 0 ? "+" : ""}${mansfieldPct.toFixed(1)} %` : "";
  if (mansfieldPct !== null) {
    if (mansfieldPct > RS_DELTA_STRONG && (rsDelta === null || rsDelta > 0))
      return mkAxis("rs", "bullish", "Устойчивое лидерство", `${mansText}${deltaText}`);
    if (mansfieldPct < -RS_DELTA_STRONG && (rsDelta === null || rsDelta < 0))
      return mkAxis("rs", "bearish", "Устойчивое отставание", `${mansText}${deltaText}`);
    if (mansfieldPct > RS_DELTA_STRONG)
      return mkAxis("rs", "neutral", "Лидерство ослабевает", `${mansText}${deltaText}`);
    if (mansfieldPct < -RS_DELTA_STRONG)
      return mkAxis("rs", "neutral", "Восстановление отставшего", `${mansText}${deltaText}`);
    return mkAxis("rs", "neutral", "Вровень с бенчмарком", `${mansText}${deltaText}`);
  }
  // Фолбэк: mansfieldPct ещё не готов (21..49 баров), но rsDelta20 есть.
  if (rsDelta !== null) {
    const note = " (прогрев SMA 50 Mansfield)";
    if (rsDelta > RS_DELTA_STRONG) return mkAxis("rs", "bullish", "Сильнее бенчмарка", `RS +${rsDelta.toFixed(1)} % за ${RS_DELTA_WINDOW} баров${note}`);
    if (rsDelta < -RS_DELTA_STRONG) return mkAxis("rs", "bearish", "Слабее бенчмарка", `RS ${rsDelta.toFixed(1)} % за ${RS_DELTA_WINDOW} баров${note}`);
    return mkAxis("rs", "neutral", "Вровень с бенчмарком", `RS ${rsDelta >= 0 ? "+" : ""}${rsDelta.toFixed(1)} % за ${RS_DELTA_WINDOW} баров${note}`);
  }
  return mkAxis("rs", "unavailable", "Нет пары к бенчмарку", "RS строится для индексных инструментов");
}

/** rsDelta20 из ряда RS: % изменения за 20 баров; null, когда истории меньше 21. */
function rsDelta20Of(rs: RsPoint[]): number | null {
  if (rs.length < RS_DELTA_WINDOW + 1) return null;
  const lastRs = rs.at(-1)!.value;
  const ago = rs[rs.length - 1 - RS_DELTA_WINDOW]!.value;
  return ago > 0 ? (lastRs / ago - 1) * 100 : null;
}

/** Оценка всех 5 осей «Сигналов». */
export function evaluateAxisStates(inputs: SignalInputs): AxisState[] {
  const { candles, ema20, sma50, sma200, rsi, atr, volume, obv, rs, mansfieldRs } = inputs;
  const close = candles.length > 0 ? candles[candles.length - 1]!.close : 0;
  const ema = lastValue(ema20);
  const sma50v = lastValue(sma50);
  const sma200v = lastValue(sma200);
  const robustAtr = atr.at(-1)?.robustAtr ?? null;
  return [
    trendAxis(candles, ema20, sma50, sma200, robustAtr),
    volatilityAxis(close, atr, ema),
    momentumAxis(close, rsi, sma200v, ema, sma50v),
    volumeAxis(obv, volume),
    rsMatrix(mansfieldRs?.at(-1)?.mansfieldPct ?? null, rsDelta20Of(rs)),
  ];
}
