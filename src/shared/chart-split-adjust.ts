/**
 * @fileoverview TD-61: split-adjustment of the chart history (pure math, no DOM/I/O).
 * The DB (chart_candles_daily) keeps raw nominal prices as the source of truth;
 * this module re-scales the series on the fly so the whole history is expressed
 * in the scale of the last bar (аналог «前复权»), one right-to-left pass.
 */

import type { DailyCandle } from "./candles-aggregate";

export interface SplitAdjustEvent {
  /** Дата первого после-сплитного бара (YYYY-MM-DD). */
  date: string;
  /** k (например 10 при сплите 10:1). */
  factor: number;
  direction: "split" | "reverse";
  /** true — подтверждение только по цене, объёмных данных нет. */
  suspected: boolean;
}

export interface SplitAdjustResult {
  /** Скорректированный массив (тот же порядок дат). */
  candles: DailyCandle[];
  /** Пустой массив — корректировок не было. */
  adjustments: SplitAdjustEvent[];
}

/** Граница гэп-кандидата вниз (сплит): ratio < 0.6. */
export const SPLIT_GAP_MIN_RATIO = 0.6;
/** Граница гэп-кандидата вверх (обратный сплит): ratio > 1.8. */
export const SPLIT_GAP_MAX_RATIO = 1.8;
/** Допуск цены на кратность k, относительный. */
export const SPLIT_TOLERANCE = 0.05;
/** Допуск объёмного подтверждения: объём должен вырасти/упасть в k раз ±30 %. */
export const SPLIT_VOLUME_TOL = 0.3;
/** Допустимые коэффициенты сплитов («простые» отношения). */
const SPLIT_FACTORS = [2, 3, 4, 5, 10] as const;

/** Бейдж легенды «⇒ /k» — история приведена к сплиту (UI_TEXT-конвенция, §5 ТЗ). */
export function splitBadgeText(events: SplitAdjustEvent[]): string {
  if (events.length === 0) return "";
  const total = events.reduce((acc, e) => e.direction === "split" ? acc * e.factor : acc / e.factor, 1);
  const shown = Number.isInteger(total) ? total : Math.round(total * 100) / 100;
  return `⇒ /${shown}`;
}

/** Tooltip бейджа: перечень корректировок (§5). */
export function splitBadgeTooltip(events: SplitAdjustEvent[]): string {
  const parts = events.map((e) => {
    const date = `${e.date.slice(8, 10)}.${e.date.slice(5, 7)}.${e.date.slice(0, 4)}`;
    const kind = e.direction === "split" ? `÷${e.factor}` : `×${e.factor}`;
    const note = e.suspected ? "; suspected — подтверждено только по цене" : "";
    return `история приведена к сплиту ${date} (${kind}${note})`;
  });
  return parts.join("; ");
}

/** Ближайший коэффициент из SPLIT_FACTORS в допуске ±SPLIT_TOLERANCE, иначе null. */
function matchFactor(observed: number): number | null {
  let best: number | null = null;
  let bestErr = Infinity;
  for (const k of SPLIT_FACTORS) {
    const err = Math.abs(observed / k - 1);
    if (err <= SPLIT_TOLERANCE && err < bestErr) {
      best = k;
      bestErr = err;
    }
  }
  return best;
}

interface DetectedSplit {
  factor: number;
  direction: "split" | "reverse";
  suspected: boolean;
}

/**
 * Объёмное подтверждение (§3.3, одностороннее). Возвращает true/false —
 * проверено; null — объёмных данных нет (suspected). При сплите объём должен
 * вырасти не менее чем в k·(1−tol) раз; при обратном — упасть не менее чем
 * в k/(1+tol) раз (противоположная цене сторона).
 */
function volumeConfirmed(
  prev: DailyCandle,
  next: DailyCandle,
  k: number,
  direction: "split" | "reverse",
): boolean | null {
  const { volume: pv } = prev;
  const { volume: nv } = next;
  if (pv === undefined || nv === undefined) return null;
  return direction === "split"
    ? nv >= pv * k * (1 - SPLIT_VOLUME_TOL)
    : nv <= (pv / k) * (1 + SPLIT_VOLUME_TOL);
}

/** Детект сплита по соседней паре баров (§3.1–3.3); null — честное движение. */
function detectSplit(prev: DailyCandle, next: DailyCandle): DetectedSplit | null {
  const ratio = next.close / prev.close;
  if (!Number.isFinite(ratio) || ratio <= 0) return null;
  if (ratio >= SPLIT_GAP_MIN_RATIO && ratio <= SPLIT_GAP_MAX_RATIO) return null;
  if (ratio < 1) {
    const k = matchFactor(1 / ratio);
    if (k === null) return null;
    const confirmed = volumeConfirmed(prev, next, k, "split");
    if (confirmed === false) return null;
    return { factor: k, direction: "split", suspected: confirmed === null };
  }
  const k = matchFactor(ratio);
  if (k === null) return null;
  const confirmed = volumeConfirmed(prev, next, k, "reverse");
  if (confirmed === false) return null;
  return { factor: k, direction: "reverse", suspected: confirmed === null };
}

/**
 * Приводит историю к шкале последнего бара (§3.4–3.5): один проход справа
 * налево с накопленным множителем — несколько сплитов каскадом обрабатываются
 * корректно, последняя цена не двигается.
 */
export function adjustForSplits(candles: DailyCandle[]): SplitAdjustResult {
  if (candles.length < 2) return { candles: candles.map((c) => ({ ...c })), adjustments: [] };
  const adjustments: SplitAdjustEvent[] = [];
  // Один проход справа налево: детект на исходных номиналах, накопленный
  // множитель для баров левее текущей позиции (§3.5 — каскад сплитов).
  let priceMul = 1;
  let volumeMul = 1;
  const priceMulByIndex = new Array<number>(candles.length).fill(1);
  const volumeMulByIndex = new Array<number>(candles.length).fill(1);
  for (let i = candles.length - 1; i >= 0; i--) {
    priceMulByIndex[i] = priceMul;
    volumeMulByIndex[i] = volumeMul;
    const prev = candles[i - 1];
    const next = candles[i];
    if (!prev || !next) continue;
    const detected = detectSplit(prev, next);
    if (!detected) continue;
    adjustments.push({
      date: next.date,
      factor: detected.factor,
      direction: detected.direction,
      suspected: detected.suspected,
    });
    if (detected.direction === "split") {
      priceMul /= detected.factor;
      volumeMul *= detected.factor;
    } else {
      priceMul *= detected.factor;
      volumeMul /= detected.factor;
    }
  }
  // Детект шёл справа налево — события в хронологический порядок для UI.
  adjustments.reverse();
  const out = candles.map((candle, i) => {
    const pm = priceMulByIndex[i] ?? 1;
    const vm = volumeMulByIndex[i] ?? 1;
    return {
      ...candle,
      open: candle.open * pm,
      high: candle.high * pm,
      low: candle.low * pm,
      close: candle.close * pm,
      volume: candle.volume === undefined ? undefined : candle.volume * vm,
    };
  });
  return { candles: out, adjustments };
}
