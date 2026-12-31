/**
 * @fileoverview GLI Этап G1: каузальные трансформации золота (XAU/USD) —
 * приращения без российской цензуры весны 2022, ортогонализация FX к DXY,
 * асимметричный шарнир TIPS + трекер суверенной премии, чистая ликвидность
 * ФРС, нелинейный индекс позиционирования COT и HAR-RV Корси.
 * docs/ai/spec-gli-stage1.md §2.3. Чистые функции: s <= t, без мутаций.
 */

import { computeCausalRobustZ } from "./rmli-transforms";
import { normalTwoSidedP } from "./rmli-stats";

const FX_WINDOW = 252;
const FX_MIN_OBS = 60;
const SOVEREIGN_MIN_OBS = 126;
const SOVEREIGN_EWMA_ALPHA = 1 - 2 ** (-1 / 63);
const BILLIONS_TO_MILLIONS = 1000;
const COT_WINDOW = 756;
const COT_MIN_OBS = 120;
const COT_CROWDED_LEVEL = 85;
const COT_WASHED_LEVEL = 15;
const PARKINSON_DENOM = 4 * Math.LN2;
const TRADING_DAYS = 252;
const HAR_W_DAILY = 0.2;
const HAR_W_WEEKLY = 0.35;
const HAR_W_MONTHLY = 0.45;
const VARIANCE_FLOOR = 1e-12;

const isVal = (v: number | null | undefined): v is number =>
  v !== null && v !== undefined && Number.isFinite(v);

/** Каузальное приращение с произвольным лагом: v[t] − v[t−lag], без цензуры 2022 (GL-T2). */
export function computeCausalDiff(
  values: ReadonlyArray<number | null>,
  lag: number,
): Array<number | null> {
  return values.map((v, t) => {
    const past = values[t - lag];
    return isVal(v) && isVal(past) ? v - past : null;
  });
}

/** Каузальный лог-доход с лагом: ln(v[t]/v[t−lag]), оба значения строго > 0. */
export function computeCausalLogRet(
  values: ReadonlyArray<number | null>,
  lag: number,
): Array<number | null> {
  return values.map((v, t) => {
    const past = values[t - lag];
    return isVal(v) && isVal(past) && v > 0 && past > 0 ? Math.log(v / past) : null;
  });
}

/**
 * Ортогонализация валютного импульса к DXY (GL-T3): каузальный OLS-наклон
 * на окне 252 (minObs 60); остаток e_t = fx_t − γ_t·dxy_t, коррелированный
 * с DXY почти нулево — девальвационный спрос Азии без долларового дубля.
 */
export function computeOrthogonalFxResidual(
  fxLogRet: ReadonlyArray<number | null>,
  dxyLogRet: ReadonlyArray<number | null>,
  window = FX_WINDOW,
  minObs = FX_MIN_OBS,
): Array<number | null> {
  return fxLogRet.map((fx, t) => {
    const dxy = dxyLogRet[t];
    if (!isVal(fx) || !isVal(dxy)) return null;
    let sxy = 0, sxx = 0, mfx = 0, mdx = 0, n = 0;
    for (let s = Math.max(0, t - window + 1); s <= t; s += 1) {
      const a = fxLogRet[s], b = dxyLogRet[s];
      if (!isVal(a) || !isVal(b)) continue;
      mfx += a; mdx += b; n += 1;
    }
    if (n < minObs) return null;
    mfx /= n; mdx /= n;
    for (let s = Math.max(0, t - window + 1); s <= t; s += 1) {
      const a = fxLogRet[s], b = dxyLogRet[s];
      if (!isVal(a) || !isVal(b)) continue;
      sxy += (a - mfx) * (b - mdx);
      sxx += (b - mdx) ** 2;
    }
    const gamma = sxy / Math.max(sxx, VARIANCE_FLOOR);
    return fx - gamma * dxy;
  });
}

/**
 * Каузальное EWMA-сглаживание: prev = out[t−1]; на null-разрыве рекурсия
 * сбрасывается (следующее не-null значение стартует от себя, без «залипания»).
 * Явный цикл: самоссылка в .map — TDZ.
 */
export function computeEwmaSmooth(
  values: ReadonlyArray<number | null>,
  alpha: number,
): Array<number | null> {
  const out: Array<number | null> = new Array<number | null>(values.length).fill(null);
  let prev: number | null = null;
  for (let t = 0; t < values.length; t += 1) {
    const r = values[t];
    if (isVal(r)) out[t] = isVal(prev) ? alpha * r + (1 - alpha) * prev : r;
    prev = out[t] ?? null;
  }
  return out;
}

/**
 * Асимметричный шарнир TIPS (GL-T2) + суверенная премия золота: остаток
 * каузальной 2-факторной проекции Δ63 ln XAU на (Δ63 rTIPS, Δ63 ln DXY),
 * сглаженный EWMA (α = 1 − 2^{-1/63}) и стандартизованный каузальным
 * робастным Z (переиспользование computeCausalRobustZ из rmli-transforms).
 */
export function computeRealYieldFeatures(params: {
  tipsLevel: ReadonlyArray<number | null>;
  goldClose: ReadonlyArray<number | null>;
  dxyClose: ReadonlyArray<number | null>;
}): {
  easingImpulse: Array<number | null>;
  tighteningDrag: Array<number | null>;
  sovereignDivergenceZ: Array<number | null>;
} {
  const d20Tips = computeCausalDiff(params.tipsLevel, 20);
  const easingImpulse = d20Tips.map((d) => (isVal(d) ? Math.max(0, -d) : null));
  const tighteningDrag = d20Tips.map((d) => (isVal(d) ? Math.max(0, d) : null));
  const d63Tips = computeCausalDiff(params.tipsLevel, 63);
  const d63Gold = computeCausalLogRet(params.goldClose, 63);
  const d63Dxy = computeCausalLogRet(params.dxyClose, 63);
  const n = d63Gold.length;
  const residuals: Array<number | null> = new Array<number | null>(n).fill(null);
  // Каузальная 2-факторная проекция за один проход O(n): накопительные суммы
  // центрированных статистик (Σab − n·m1·m2 ≡ Σ(a−m1)(b−m2) тождественно).
  let cnt = 0, sumX1 = 0, sumX2 = 0, sumY = 0;
  let sumX1sq = 0, sumX2sq = 0, sumX1X2 = 0, sumX1Y = 0, sumX2Y = 0;
  for (let t = 0; t < n; t += 1) {
    const y = d63Gold[t], x1 = d63Tips[t], x2 = d63Dxy[t];
    if (isVal(y) && isVal(x1) && isVal(x2)) {
      cnt += 1; sumX1 += x1; sumX2 += x2; sumY += y;
      sumX1sq += x1 * x1; sumX2sq += x2 * x2; sumX1X2 += x1 * x2;
      sumX1Y += x1 * y; sumX2Y += x2 * y;
    }
    if (!isVal(y) || !isVal(x1) || !isVal(x2)) continue;
    if (cnt < SOVEREIGN_MIN_OBS) continue;
    const m1 = sumX1 / cnt, m2 = sumX2 / cnt, my = sumY / cnt;
    const sxx1 = sumX1sq - cnt * m1 * m1;
    const sxx2 = sumX2sq - cnt * m2 * m2;
    const sx1x2 = sumX1X2 - cnt * m1 * m2;
    const sx1y = sumX1Y - cnt * m1 * my;
    const sx2y = sumX2Y - cnt * m2 * my;
    const det = sxx1 * sxx2 - sx1x2 ** 2;
    if (Math.abs(det) <= VARIANCE_FLOOR) continue;
    const b1 = (sxx2 * sx1y - sx1x2 * sx2y) / det;
    const b2 = (sxx1 * sx2y - sx1x2 * sx1y) / det;
    residuals[t] = y - (my + b1 * (x1 - m1) + b2 * (x2 - m2));
  }
  // EWMA-сглаживание остатка: prev = smoothed[t−1], сброс на null-разрыве.
  const smoothed = computeEwmaSmooth(residuals, SOVEREIGN_EWMA_ALPHA);
  return { easingImpulse, tighteningDrag, sovereignDivergenceZ: computeCausalRobustZ(smoothed) };
}

/**
 * Чистая долларовая ликвидность ФРС (GL-T1): L = WALCL − TGA − 1000·RRP
 * (WALCL/WTREGEN в млн $, RRPONTSYD в млрд $). Пропуск любой ноги —
 * строго null, не 0; L <= 0 — null. Импульсы — лог-приращения уровня.
 */
export function computeNetFedLiquidity(
  walclMillions: ReadonlyArray<number | null>,
  tgaMillions: ReadonlyArray<number | null>,
  rrpBillions: ReadonlyArray<number | null>,
): { levelMillions: Array<number | null>; pulse20dLog: Array<number | null>; pulse63dLog: Array<number | null> } {
  const levelMillions = walclMillions.map((w, t) => {
    const g = tgaMillions[t], r = rrpBillions[t];
    if (!isVal(w) || !isVal(g) || !isVal(r)) return null;
    const level = w - g - BILLIONS_TO_MILLIONS * r;
    return level > 0 ? level : null;
  });
  const pulse = (lag: number): Array<number | null> => levelMillions.map((v, t) => {
    const past = levelMillions[t - lag];
    return isVal(v) && isVal(past) && v > 0 && past > 0 ? Math.log(v / past) : null;
  });
  return { levelMillions, pulse20dLog: pulse(20), pulse63dLog: pulse(63) };
}

/**
 * Нелинейный индекс позиционирования COT (GL-T4): стохастический перцентиль
 * нетто-позиций Money Managers на каузальном 3-летнем окне (756 торг. дней,
 * minObs 120); вырожденное плато даёт 50 без NaN; шарниры > 85 и < 15.
 * Ядро — computeCotCrowdingFromNetPctOi (переиспользуется в gli-dataset).
 */
export function computeCotCrowding(params: {
  mmLong: ReadonlyArray<number | null>;
  mmShort: ReadonlyArray<number | null>;
  openInterest: ReadonlyArray<number | null>;
}): { cotIndex: Array<number | null>; crowdedLong: Array<number | null>; washedShort: Array<number | null> } {
  const netPctOi = params.mmLong.map((l, t) => {
    const s = params.mmShort[t], oi = params.openInterest[t];
    if (!isVal(l) || !isVal(s) || !isVal(oi) || oi <= 0) return null;
    return (l - s) / oi;
  });
  return computeCotCrowdingFromNetPctOi(netPctOi);
}

/** Ядро COT по готовому ряду netPctOi (P2-G1-3: дедупликация с gli-dataset). */
export function computeCotCrowdingFromNetPctOi(netPctOi: ReadonlyArray<number | null>): {
  cotIndex: Array<number | null>;
  crowdedLong: Array<number | null>;
  washedShort: Array<number | null>;
} {
  const cotIndex = netPctOi.map((x, t) => {
    if (!isVal(x)) return null;
    let minW = Infinity, maxW = -Infinity, n = 0;
    for (let s = Math.max(0, t - COT_WINDOW + 1); s <= t; s += 1) {
      const v = netPctOi[s];
      if (!isVal(v)) continue;
      minW = Math.min(minW, v); maxW = Math.max(maxW, v); n += 1;
    }
    if (n < COT_MIN_OBS) return null;
    if (maxW - minW <= VARIANCE_FLOOR) return 50;
    return 100 * (x - minW) / (maxW - minW);
  });
  return {
    cotIndex,
    crowdedLong: cotIndex.map((v) => (isVal(v) ? Math.max(0, v - COT_CROWDED_LEVEL) / (100 - COT_CROWDED_LEVEL) : null)),
    washedShort: cotIndex.map((v) => (isVal(v) ? Math.max(0, COT_WASHED_LEVEL - v) / COT_WASHED_LEVEL : null)),
  };
}

/** Число подряд идущих конечных значений, заканчивающихся в t (0 на null). */
export function computeNonNullStreak(values: ReadonlyArray<number | null>): number[] {
  const out = new Array<number>(values.length).fill(0);
  let streak = 0;
  for (let t = 0; t < values.length; t += 1) {
    streak = isVal(values[t]) ? streak + 1 : 0;
    out[t] = streak;
  }
  return out;
}

/** HAR-прогноз годовой волатильности: взвешенная комбинация v1/v5/v20. */
export function computeHarAnnualForecast(v1: number, v5: number, v20: number): number {
  return HAR_W_DAILY * v1 + HAR_W_WEEKLY * v5 + HAR_W_MONTHLY * v20;
}

/** HAR-прогноз волатильности горизонта h: годовая × √(h/252). */
export function computeHarVolForecast(v1: number, v5: number, v20: number, h: number): number {
  return computeHarAnnualForecast(v1, v5, v20) * Math.sqrt(h / TRADING_DAYS);
}

/**
 * Гауссова вероятность крупного сдвига (§2.3.6): P(|ΔlnP| > 1.5·v20·√(h/252))
 * при горизонтной σ_h = vHatAnnual·√(h/252). При vHatAnnual = v20 → z = 1.5 → 0.1336.
 * Тождество P(|Z| > z) = 2Φ(−z) = erfc(z/√2) — SSOT-хелпер normalTwoSidedP.
 */
export function computeBigMoveProbability(vHatAnnual: number, v20: number, h: number): number {
  const horizonSqrt = Math.sqrt(h / TRADING_DAYS);
  const z = (1.5 * v20 * horizonSqrt) / Math.max(vHatAnnual * horizonSqrt, VARIANCE_FLOOR);
  return normalTwoSidedP(z);
}

/**
 * Модель волатильности HAR-RV Корси (GL-T5-сосед): дневная дисперсия Паркинсона
 * с fallback на (ln(C_t/C_{t-1}))^2, годовые компоненты v1/v5/v20.
 */
export function computeGoldHarVolatility(candles: ReadonlyArray<{
  date: string; open: number; high: number; low: number; close: number;
}>): { v1: Array<number | null>; v5: Array<number | null>; v20: Array<number | null> } {
  const parkVar: Array<number | null> = candles.map((c, t) => {
    if (c.high > c.low && c.close > 0 && c.low > 0) {
      const span = Math.log(c.high / c.low);
      return (span * span) / PARKINSON_DENOM;
    }
    const prev = candles[t - 1];
    if (prev === undefined || !isVal(prev.close) || prev.close <= 0 || !isVal(c.close)) return null;
    const r = Math.log(c.close / prev.close);
    return r * r;
  });
  const component = (lag: number): Array<number | null> => parkVar.map((v, t) => {
    if (!isVal(v)) return null;
    let sum = 0, n = 0;
    for (let s = Math.max(0, t - lag + 1); s <= t; s += 1) {
      const pv = parkVar[s];
      if (!isVal(pv)) return null;
      sum += pv; n += 1;
    }
    return n === lag ? Math.sqrt(TRADING_DAYS * (sum / n)) : null;
  });
  return { v1: component(1), v5: component(5), v20: component(20) };
}
