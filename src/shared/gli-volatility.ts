/**
 * @fileoverview GLI Этап G2: HAR-RV-X — каузальная неотрицательная поправка
 * к базовой HAR-RV (VIX + 20-д волатильность изменений 10Y) с гарантией
 * non-degradation: поправка допускается только при строгом улучшении OOS MAE
 * на срезе post-2022. docs/ai/spec-gli-stage2.md §2.5.3.
 */

import {
  computeBigMoveProbability,
  computeGoldHarVolatility,
  computeHarAnnualForecast,
} from "./gli-factors";
import { computeCausalRobustZ } from "./rmli-transforms";
import {
  GLI_LIVE_ANCHOR_LOOKBACK,
  GLI_VOL_COMPRESSION_RATIO,
  GLI_VOL_EXPANSION_RATIO,
  GLI_VOL_REGIME_LABELS_RU,
  type GliVolRegimeId,
  type GliVolatilityForecast,
} from "./gli-model-types";
import type { GliEnsembleInputs } from "./gli-ensemble";
import { GLI_POST_2022_START } from "./gli-types";

const CORRECTION_MIN = 0.7;
const CORRECTION_MAX = 1.3;
const WEIGHT_CLAMP = 0.5;
const TRAIN_SPLIT = 0.7;

const isVal = (v: number | null | undefined): v is number =>
  v !== null && v !== undefined && Number.isFinite(v);

/** Откат к последнему не-null значению компоненты в пределах lookback баров. */
function lastFinite(values: ReadonlyArray<number | null>, from: number): number | null {
  for (let i = from; i >= Math.max(0, from - GLI_LIVE_ANCHOR_LOOKBACK); i -= 1) {
    if (isVal(values[i])) return values[i] as number;
  }
  return null;
}

interface VolWindow {
  t: number; date: string; annual: number; realized: number;
  /** Каузально стандартизованные уровни VIX и прокси MOVE (robustZ, безразмерные). */
  zvix: number; zmove: number;
}

function fitVolCorrection(windows: ReadonlyArray<VolWindow>): { vix: number; move: number } | null {
  const train = windows.slice(0, Math.floor(windows.length * TRAIN_SPLIT));
  if (train.length < 60) return null;
  let s11 = 0, s12 = 0, s22 = 0, t1 = 0, t2 = 0;
  for (const w of train) {
    const r = w.realized / Math.max(w.annual, 1e-9) - 1;
    s11 += w.zvix * w.zvix; s12 += w.zvix * w.zmove; s22 += w.zmove * w.zmove;
    t1 += w.zvix * r; t2 += w.zmove * r;
  }
  const det = s11 * s22 - s12 * s12;
  if (Math.abs(det) < 1e-12) return null;
  const clamp = (x: number) => Math.max(-WEIGHT_CLAMP, Math.min(WEIGHT_CLAMP, x));
  return { vix: clamp((s22 * t1 - s12 * t2) / det), move: clamp((s11 * t2 - s12 * t1) / det) };
}

/**
 * Non-degradation: поправка допускается только при строгом улучшении OOS MAE.
 * Срез OOS — строго post_2022 (ревью G2 P2), как у гейта направленной модели.
 */
function pickVolModel(
  windows: ReadonlyArray<VolWindow>,
  w: { vix: number; move: number } | null,
): "har_rv" | "har_rv_x" {
  if (w === null) return "har_rv";
  const oos = windows.filter((x) => x.date >= GLI_POST_2022_START);
  if (oos.length === 0) return "har_rv";
  const maeBase = oos.reduce((a, x) => a + Math.abs(x.annual - x.realized), 0) / oos.length;
  const maeX = oos.reduce((a, x) => {
    const c = Math.max(CORRECTION_MIN, Math.min(CORRECTION_MAX, 1 + w.vix * x.zvix + w.move * x.zmove));
    return a + Math.abs(x.annual * c - x.realized);
  }, 0) / oos.length;
  return maeX < maeBase ? "har_rv_x" : "har_rv";
}

/** HAR-RV-X: каузальная неотрицательная поправка; выбор по OOS MAE post-2022. */
export function buildGliVolatilityForecast(params: {
  candles: GliEnsembleInputs["candles"];
  rawFeatures: GliEnsembleInputs["rawFeatures"];
  h: number;
  /** Предрасчитанные каузальные Z-колонки VIX/прокси MOVE (общие для горизонтов). */
  volZ?: { zvix: ReadonlyArray<number | null>; zmove: ReadonlyArray<number | null> };
}): GliVolatilityForecast {
  const har = computeGoldHarVolatility(params.candles);
  const last = params.candles.length - 1;
  const v1 = lastFinite(har.v1, last), v5 = lastFinite(har.v5, last), v20 = lastFinite(har.v20, last);
  const base = v1 !== null && v5 !== null && v20 !== null ? computeHarAnnualForecast(v1, v5, v20) : 0;
  // Сырые уровни VIX (~10..80) и прокси MOVE (~0.05..0.5) несопоставимы по
  // масштабу — стандартизуем каузальным robustZ (вес поправки безразмерный);
  // колонки переиспользуются между горизонтами через volZ (ревью G2, резерв 1).
  const zVix = params.volZ?.zvix ?? computeCausalRobustZ(params.rawFeatures.vix_level ?? []);
  const zMove = params.volZ?.zmove ?? computeCausalRobustZ(params.rawFeatures.ust10_vol20_move_proxy ?? []);
  const windows: VolWindow[] = [];
  for (let t = 0; t + params.h < har.v1.length; t += 1) {
    if (!isVal(har.v1[t]) || !isVal(har.v5[t]) || !isVal(har.v20[t]) || !isVal(zVix[t]) || !isVal(zMove[t])) continue;
    const ahead: number[] = [];
    for (let s = t + 1; s <= t + params.h; s += 1) {
      if (!isVal(har.v1[s])) break;
      ahead.push(har.v1[s] as number);
    }
    if (ahead.length !== params.h) continue;
    windows.push({
      t, date: params.candles[t]!.date,
      annual: computeHarAnnualForecast(har.v1[t] as number, har.v5[t] as number, har.v20[t] as number),
      realized: Math.sqrt(ahead.reduce((a, x) => a + x * x, 0) / ahead.length),
      zvix: zVix[t] as number, zmove: zMove[t] as number,
    });
  }
  const w = fitVolCorrection(windows);
  const liveZvix = lastFinite(zVix, last), liveZmove = lastFinite(zMove, last);
  const correction = w !== null && isVal(liveZvix) && isVal(liveZmove)
    ? Math.max(CORRECTION_MIN, Math.min(CORRECTION_MAX, 1 + w.vix * liveZvix + w.move * liveZmove)) : 1;
  const modelUsed = pickVolModel(windows, w);
  const annual = modelUsed === "har_rv_x" ? base * correction : base;
  // P2 (ревью G2): вероятность крупного сдвига — от выбранной модели, а не base.
  const bigMoveVol = annual;
  const ratio = v5 !== null && v20 !== null && v20 > 0 ? v5 / v20 : null;
  const regime: GliVolRegimeId = ratio === null ? "normal"
    : ratio < GLI_VOL_COMPRESSION_RATIO ? "compression"
    : ratio > GLI_VOL_EXPANSION_RATIO ? "expansion" : "normal";
  return {
    modelUsed,
    annualVolForecast: annual,
    horizonVolLog: annual * Math.sqrt(params.h / 252),
    atr15LogThreshold: v20 !== null ? 1.5 * v20 * Math.sqrt(params.h / 252) : 0,
    bigMoveProb: v20 !== null ? computeBigMoveProbability(bigMoveVol, v20, params.h) : 0,
    ratio5to20: ratio ?? 1,
    regime,
    regimeLabelRu: GLI_VOL_REGIME_LABELS_RU[regime],
  };
}
