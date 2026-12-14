/**
 * @fileoverview OBV-iCalc — расширенный OBV (порт Pine-скрипта «Pro Clean OBV»):
 * lag-1 фильтр объёмных спайков, взвешивание свечи (Hybrid/CLV/Body/классика),
 * 4 режима накопления, сглаживание с полосами Боллинджера и Z-score,
 * динамическая окраска режима и неперерисовывающиеся дивергенции.
 * Чистые функции: DOM не трогают.
 */

import { median, OBV_MIN_VOLUME_SHARE, type Candle } from "./indicators";
import { emaSeries, smaSeries, smoothSeries, stdevSeries, type MaSeriesKind } from "./ma-series";
import { findDivergences } from "./obv-divergences";

/** Период EMA потока (flowPct). */
const FLOW_EMA_PERIOD = 50;
/** Период EMA/stdev для стационарного z-score потока. */
const FLOW_Z_PERIOD = 20;
/** ε-порги для делений в потоковом блоке. */
const FLOW_EPS = 1e-12;
/** Пол flowStd для flowZScore (1 п.п. на шкале [−100, +100]): микро-хвост stdev
 * не должен делить суббазисный дрейф на аналитический предел ≈ 1.84 (ревью Этапа A). */
const FLOW_STD_FLOOR = 1.0;

export type ObvICalcWeight = "hybrid" | "clv" | "body" | "classic";
export type ObvICalcMode = "cumulative" | "ema" | "normalized" | "rolling";
export type ObvICalcMa = MaSeriesKind;
/** Режим относительно MA/полос: для окраски линии и статус-метки. */
export type ObvICalcRegime = "breakout-up" | "breakout-down" | "up" | "down" | "neutral";

export interface ObvICalcParams {
  volCap: boolean;
  /** Период базы объёма (медиана/Clean SMA по предыдущим очищенным барам). */
  volCapPeriod: number;
  /** Потолок объёма = база × множитель. */
  volCapMult: number;
  /** Окно режимов EMA-Decayed / Normalized / Rolling и EMA-весов. */
  window: number;
  weight: ObvICalcWeight;
  mode: ObvICalcMode;
  ma: ObvICalcMa;
  maLen: number;
  /** Ширина полос Боллинджера в ст. отклонениях. */
  bbMult: number;
  /** Инверсия сигналов: найденные Bear-дивергенции выдаются как Bull и наоборот. */
  invertSignals?: boolean;
}

/** Настройка «среднесрок / дивергенции» из рекомендаций скрипта. */
// shortcut: параметры (веса/режим/сглаживание) зашиты в дефолты, UI настроек нет → docs/tech-debt.md (TD-51)
export const OBV_ICALC_DEFAULTS: ObvICalcParams = {
  volCap: true,
  volCapPeriod: 20,
  volCapMult: 3,
  window: 100,
  weight: "hybrid",
  mode: "cumulative",
  ma: "ema",
  maLen: 20,
  bbMult: 2,
};

export interface ObvICalcPoint {
  date: string;
  value: number;
  regime: ObvICalcRegime;
  ma: number | null;
  bbUpper: number | null;
  bbLower: number | null;
  zScore: number;
  /** Стационарный поток: EMA50(step)/EMA50(cleanVol) × 100, ∈ [−100, +100]. */
  flowPct: number;
  /** EMA(flowPct, 20); null до посева. */
  flowMa: number | null;
  /** Популяционное stdev(flowPct, 20); null до посева. */
  flowStd: number | null;
  /** (flowPct − flowMa)/max(flowStd, FLOW_STD_FLOOR); null при stdev ≤ 1e-12. Не зависит от режима графика. */
  flowZScore: number | null;
  /** true = объём бара срезан Lag-1 фильтром спайков. */
  isCapped: boolean;
  cleanVol: number;
}

export interface ObvICalcDivergence {
  date: string;
  kind: "bull" | "bear";
}

export interface ObvICalcResult {
  points: ObvICalcPoint[];
  /** false = объёмов нет или покрытие ниже порога (панель не показываем). */
  hasVolume: boolean;
  /** Число баров, на которых сработал фильтр спайков, в окне базы. */
  spikes: number;
  divergences: ObvICalcDivergence[];
}

const SIGN = { UP: 1, DOWN: -1, FLAT: 0 } as const;
const HYBRID_CLV_SHARE = 0.5;

// Публичный ре-экспорт: внешние потребители и тесты импортируют из obv-icalc.
export { findDivergences };

/** Лаг-1 фильтр: база считается строго по предыдущим уже очищенным барам. */
export function cleanVolumes(candles: Candle[], params: ObvICalcParams): { clean: number[]; capped: boolean[] } {
  const clean: number[] = [];
  const capped: boolean[] = [];
  const expandSum = { total: 0 };
  for (const candle of candles) {
    const raw = candle.volume && candle.volume > 0 ? candle.volume : 0;
    const start = Math.max(0, clean.length - params.volCapPeriod);
    const baseSlice = clean.slice(start);
    const smaVol = baseSlice.length > 0 ? baseSlice.reduce((a, b) => a + b, 0) / baseSlice.length : 0;
    const medVol = baseSlice.length > 0 ? median(baseSlice) : 0;
    const expandAvg = clean.length > 0 ? expandSum.total / clean.length : 0;
    const base = params.volCap && (medVol > 0 || smaVol > 0)
      ? medVol > 0 ? medVol : smaVol
      : expandAvg;
    const maxVol = base * params.volCapMult;
    const isCapped = params.volCap && base > 0 && raw > maxVol;
    const value = isCapped ? maxVol : raw;
    clean.push(value);
    capped.push(isCapped);
    expandSum.total += value;
  }
  return { clean, capped };
}

/** Вклад свечи: направление close-to-close и/или положение закрытия в диапазоне. */
export function barWeight(candle: Candle, prevClose: number | undefined, weight: ObvICalcWeight): number {
  const chg = prevClose === undefined ? 0 : candle.close - prevClose;
  const closeSign = chg > 0 ? SIGN.UP : chg < 0 ? SIGN.DOWN : SIGN.FLAT;
  const range = candle.high - candle.low;
  const clv = range > 0 ? ((candle.close - candle.low) - (candle.high - candle.close)) / range : closeSign;
  const bodyRatio = range > 0 ? (candle.close - candle.open) / range : 0;
  switch (weight) {
    case "clv": return clv;
    case "body": return bodyRatio;
    case "classic": return closeSign;
    default: return HYBRID_CLV_SHARE * closeSign + HYBRID_CLV_SHARE * clv;
  }
}

function accumulate(steps: number[], volumes: number[], params: ObvICalcParams): number[] {
  switch (params.mode) {
    case "ema": {
      const ema = emaSeries(steps, params.window);
      return ema.map((v) => (v === null ? 0 : v * params.window));
    }
    case "normalized": {
      const emaStep = emaSeries(steps, params.window);
      const emaVol = emaSeries(volumes, params.window);
      return emaStep.map((v, i) => {
        const vol = emaVol[i] ?? 0;
        return vol > 0 ? 100 * ((v ?? 0) / vol) : 0;
      });
    }
    case "rolling": {
      return smaSeries(steps, params.window).map((v) => (v === null ? 0 : (v ?? 0) * params.window));
    }
    default: {
      const out: number[] = [];
      let total = 0;
      for (const step of steps) { total += step; out.push(total); }
      return out;
    }
  }
}

/** Режим относительно MA и полос: пробой BB выше/ниже, иначе выше/ниже MA. */
function regimeOf(value: number, ma: number | null, bbUpper: number | null, bbLower: number | null): ObvICalcRegime {
  if (ma === null) return "neutral";
  if (bbUpper !== null && value > bbUpper) return "breakout-up";
  if (bbLower !== null && value < bbLower) return "breakout-down";
  return value >= ma ? "up" : "down";
}

/** Популяционное stdev (для стационарного z-score потока). */
function popStdev(values: number[]): number {
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return Math.sqrt(values.reduce((acc, v) => acc + (v - mean) ** 2, 0) / values.length);
}

/**
 * Стационарный поток (не зависит от визуального режима графика, fix F21/F-13):
 * flowPct = EMA50(step)/EMA50(cleanVol) × 100 ∈ [−100, +100];
 * flowMa = EMA20(flowPct) с посевом SMA по валидным точкам; flowStd = stdev(flowPct, 20).
 */
function flowStats(steps: number[], clean: number[]): { pct: number[]; ma: Array<number | null>; std: Array<number | null> } {
  const emaStep = emaSeries(steps, FLOW_EMA_PERIOD);
  const emaVol = emaSeries(clean, FLOW_EMA_PERIOD);
  const pct: number[] = [];
  const ok: boolean[] = [];
  for (let i = 0; i < steps.length; i += 1) {
    const stepEma = emaStep[i];
    const valid = stepEma !== null && (emaVol[i] ?? 0) > FLOW_EPS;
    ok.push(valid);
    const raw = valid ? ((stepEma! / (emaVol[i] ?? 0)) * 100) : 0;
    pct.push(Math.max(-100, Math.min(100, raw)));
  }
  const k = 2 / (FLOW_Z_PERIOD + 1);
  const ma: Array<number | null> = [];
  const std: Array<number | null> = [];
  const win: number[] = [];
  let seedSum = 0;
  let prev: number | null = null;
  for (let i = 0; i < pct.length; i += 1) {
    if (!ok[i]) { ma.push(null); std.push(null); continue; }
    const v = pct[i]!;
    win.push(v);
    seedSum += v;
    if (prev === null && win.length >= FLOW_Z_PERIOD) prev = seedSum / FLOW_Z_PERIOD;
    else if (prev !== null) prev = v * k + prev * (1 - k);
    ma.push(prev);
    std.push(win.length >= FLOW_Z_PERIOD ? popStdev(win.slice(-FLOW_Z_PERIOD)) : null);
  }
  return { pct, ma, std };
}

/** Полный расчёт OBV-iCalc; при отсутствии объёмов — hasVolume = false. */
export function calculateObvICalc(candles: Candle[], params: ObvICalcParams = OBV_ICALC_DEFAULTS): ObvICalcResult {
  const withVolume = candles.filter((c) => typeof c.volume === "number" && c.volume > 0).length;
  const hasVolume = candles.length > 0 && withVolume / candles.length >= OBV_MIN_VOLUME_SHARE;
  if (!hasVolume) return { points: [], hasVolume: false, spikes: 0, divergences: [] };

  const { clean, capped } = cleanVolumes(candles, params);
  const steps: number[] = [];
  for (let i = 0; i < candles.length; i += 1) {
    const candle = candles[i]!;
    steps.push(barWeight(candle, i > 0 ? candles[i - 1]?.close : undefined, params.weight) * (clean[i] ?? 0));
  }
  const obv = accumulate(steps, clean, params);
  const ma = smoothSeries(obv, clean, params);
  const stdev = stdevSeries(obv, params.maLen);
  const flow = flowStats(steps, clean);
  const points = candles.map((candle, i) => {
    const value = obv[i] ?? 0;
    const maValue = ma[i] ?? null;
    const sd = stdev[i] ?? null;
    const bbUpper = maValue !== null && sd !== null && params.ma !== "none" ? maValue + params.bbMult * sd : null;
    const bbLower = maValue !== null && sd !== null && params.ma !== "none" ? maValue - params.bbMult * sd : null;
    const fp = flow.pct[i] ?? 0;
    const fMa = flow.ma[i] ?? null;
    const fSd = flow.std[i] ?? null;
    return {
      date: candle.date,
      value,
      regime: regimeOf(value, maValue, bbUpper, bbLower),
      ma: maValue,
      bbUpper,
      bbLower,
      zScore: sd !== null && sd > 0 && maValue !== null ? (value - maValue) / sd : 0,
      flowPct: fp,
      flowMa: fMa,
      flowStd: fSd,
      flowZScore: fSd !== null && fSd > FLOW_EPS && fMa !== null ? (fp - fMa) / Math.max(fSd, FLOW_STD_FLOOR) : null,
      isCapped: capped[i] ?? false,
      cleanVol: clean[i] ?? 0,
    };
  });
  const windowStart = Math.max(0, capped.length - params.volCapPeriod);
  const spikes = capped.slice(windowStart).filter(Boolean).length;
  const divergences = findDivergences(obv, candles.map((c) => c.low), candles.map((c) => c.high))
    .map((d) => ({ kind: d.kind, date: candles[d.index]!.date }));
  const divergencesOut = params.invertSignals
    ? divergences.map((d) => ({ ...d, kind: (d.kind === "bull" ? "bear" : "bull") as ObvICalcDivergence["kind"] }))
    : divergences;
  return { points, hasVolume: true, spikes, divergences: divergencesOut };
}
