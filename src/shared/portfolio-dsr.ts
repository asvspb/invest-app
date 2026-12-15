/**
 * @fileoverview Deflated Sharpe Ratio (Bailey & López de Prado 2014) and sample higher
 * moments (Batch 3 §3.5 split from portfolio-walkforward). Pure functions, deterministic.
 */

const EULER_MASCHERONI = 0.577_215_664_9;

function normalCdf(x: number): number {
  // Abramowitz–Stegun 7.1.26 erf approximation, |eps| < 1.5e-7.
  const sign = x < 0 ? -1 : 1;
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.327_591_1 * z);
  const erf = 1 - (((((1.061_405_429 * t - 1.453_152_027) * t) + 1.421_413_741) * t
    - 0.284_496_736) * t + 0.254_829_592) * t * Math.exp(-z * z);
  return 0.5 * (1 + sign * erf);
}

function normalInv(p: number): number {
  const a = [-3.969_683_028_665_376e1, 2.209_460_984_205_1e2, -2.759_285_104_469_687e2,
    1.383_577_518_672_69e2, -3.066_479_806_614_716e1, 2.506_628_277_459_239];
  const b = [-5.447_609_879_822_406e1, 1.615_858_368_580_409e2, -1.556_989_798_598_876e2,
    6.680_131_188_126_196e1, -1.328_068_155_288_572e1];
  const c = [-7.784_894_002_430_293e-3, -3.223_964_580_411_365e-1, -2.400_758_277_161_838,
    -2.549_732_539_343_734, 4.374_664_141_464_968, 2.938_163_982_982_83e1,
    2.710_930_762_038_433e2, 5.833_724_385_815_731e2];
  const d = [7.784_695_709_041_462e-3, 3.224_671_290_700_398e-1, 2.445_134_137_142_996,
    3.754_408_661_907_416];
  const pLow = 0.024_25;
  if (p < pLow) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!)
      / ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1);
  }
  if (p <= 1 - pLow) {
    const q = p - 0.5;
    const r = q * q;
    return (((((a[0]! * r + a[1]!) * r + a[2]!) * r + a[3]!) * r + a[4]!) * r + a[5]!) * q
      / (((((b[0]! * r + b[1]!) * r + b[2]!) * r + b[3]!) * r + b[4]!) * r + 1);
  }
  const q = Math.sqrt(-2 * Math.log(1 - p));
  return -(((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!)
    / ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1);
}

/**
 * DSR: probability that the true Sharpe exceeds zero after accounting for
 * `trials` tried configurations and the variance of their Sharpe estimates.
 * `sr`/`nObs` are daily-frequency OOS values. For a single trial SR0 = 0.
 * `kurt` is raw kurtosis (3 for a normal distribution), not excess — Bailey &
 * López de Prado (2014), eq. 2: 1 − skew·SR + ((kurt − 1)/4)·SR².
 */
export function deflatedSharpeRatio(
  sr: number,
  nObs: number,
  trials: number,
  trialsSharpeVar = 0,
  skew = 0,
  kurt = 3,
): number {
  if (!Number.isFinite(sr) || nObs < 2) return 0;
  let sr0 = 0;
  if (trials >= 2 && trialsSharpeVar > 0) {
    const m = trials;
    const gamma = EULER_MASCHERONI;
    sr0 = Math.sqrt(trialsSharpeVar)
      * ((1 - gamma) * normalInv(1 - 1 / m) + gamma * normalInv(1 - 1 / (m * Math.E)));
  }
  const inside = 1 - skew * sr + ((kurt - 1) / 4) * sr * sr;
  if (!(inside > 1e-12)) return 0;
  const denom = Math.sqrt(inside);
  return normalCdf(((sr - sr0) * Math.sqrt(nObs - 1)) / denom);
}

export function sampleMoments(values: number[]): { skew: number; kurt: number } {
  if (values.length < 4) return { skew: 0, kurt: 3 };
  const mu = mean(values);
  const sd = stdev(values, mu);
  if (sd <= 1e-12) return { skew: 0, kurt: 3 };
  let m3 = 0;
  let m4 = 0;
  for (const x of values) {
    const z = (x - mu) / sd;
    const z2 = z * z;
    m3 += z2 * z;
    m4 += z2 * z2;
  }
  return { skew: m3 / values.length, kurt: m4 / values.length };
}

function mean(values: number[]): number {
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function stdev(values: number[], mu: number): number {
  if (values.length < 2) return 0;
  const variance = values.reduce((a, b) => a + (b - mu) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance);
}

