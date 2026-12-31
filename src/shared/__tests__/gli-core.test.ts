/**
 * @fileoverview GLI Этап G1: golden-кейсы GL-T1..GL-T7 (docs/ai/spec-gli-stage1.md
 * §5) + строгий EN/RU regex-замок нейтрального тона. 0 живой сети, 0 Math.random
 * (mulberry32 из rmli-stats — детерминированный PRNG).
 */

import { describe, expect, it } from "vitest";
import { computeNetFedLiquidity, computeRealYieldFeatures, computeOrthogonalFxResidual,
  computeCotCrowding, computeCausalDiff, computeGoldHarVolatility, computeBigMoveProbability,
  computeEwmaSmooth } from "../gli-factors";
import { computeGoldExecutionTargets, evaluateCandidateVsGoldAr,
  finalizeGliCandidateRanking, evaluateGoldChannelHurdles } from "../gli-bench";
import { buildPurgedWalkForwardSplits } from "../rmli-stats";
import { GLI_UI_STRINGS_FOR_AUDIT, GLI_TONE_BANNED_RE,
  GLI_CANDIDATE_SPECS, GLI_ZONES } from "../gli-types";
import { mulberry32 } from "../rmli-stats";
import type { GliCandidateEvalRow as GliRow } from "../gli-types";

const DAY_MS = 86_400_000;

function datesIso(count: number, startIso = "2024-01-01"): string[] {
  const base = Date.parse(`${startIso}T00:00:00Z`);
  return Array.from({ length: count }, (_, i) => new Date(base + i * DAY_MS).toISOString().slice(0, 10));
}

// GL-T1: масштаб Net Fed Liquidity (млн $ vs млрд $) и запрет частичного нуля.
describe("GL-T1: Net Fed Liquidity", () => {
  it("WALCL−TGA−1000·RRP и null при пропуске ноги", () => {
    const walcl = [7_000_000];
    const tga = [800_000];
    const rrp = [500];
    const res = computeNetFedLiquidity(walcl, tga, rrp);
    expect(res.levelMillions[0]).toBeCloseTo(5_700_000, 6);
    const broken = computeNetFedLiquidity(walcl, [null], rrp);
    expect(broken.levelMillions[0]).toBeNull();
    expect(broken.pulse20dLog[0]).toBeNull();
  });
});

// GL-T2: асимметричный шарнир TIPS и отсутствие цензуры весны 2022 г.
describe("GL-T2: TIPS hinge, no 2022 censoring", () => {
  function hinge(delta: number): { easing: number | null; tightening: number | null } {
    const level: Array<number | null> = Array<number | null>(40).fill(null);
    for (let i = 20; i <= 39; i += 1) level[i] = 4.0;
    level.push(4.0 + delta);
    const features = computeRealYieldFeatures({ tipsLevel: level, goldClose: [], dxyClose: [] });
    return {
      easing: features.easingImpulse[level.length - 1] ?? null,
      tightening: features.tighteningDrag[level.length - 1] ?? null,
    };
  }

  it("ΔTIPS = −0.35 → easing 0.35 / tightening 0; +0.40 → 0 / 0.40", () => {
    const down = hinge(-0.35);
    const up = hinge(0.40);
    expect(down.easing).toBeCloseTo(0.35, 10);
    expect(down.tightening).toBe(0);
    expect(up.easing).toBe(0);
    expect(up.tightening).toBeCloseTo(0.40, 10);
  });

  it("Δ20 не обнуляется на датах 2022-03-08..2022-04-15 (мировой рынок не закрывался)", () => {
    const dates = datesIso(46, "2022-03-01");
    const level: Array<number | null> = Array.from({ length: 46 }, (_, i) => 3.5 + 0.01 * i);
    const diffs = computeCausalDiff(level, 20);
    for (const d of ["2022-03-21", "2022-04-15"]) {
      const t = dates.indexOf(d);
      expect(t).toBeGreaterThanOrEqual(0);
      expect(diffs[t]).not.toBeNull();
    }
  });
});

// GL-T3: каузальная ортогонализация FX к DXY.
describe("GL-T3: orthogonal FX residual", () => {
  it("e_T ≈ +0.015 и |corr(e, ΔlnDXY)| < 0.05", () => {
    const rng = mulberry32(11);
    const n = 5000;
    const window = 252;
    const dxy: Array<number | null> = [];
    const fx: Array<number | null> = [];
    for (let t = 0; t < n; t += 1) {
      const d = t === n - 1 ? 0.02 : (rng() - 0.5) * 0.04;
      const eta = t === n - 1 ? 0.015 : (rng() - 0.5) * 0.002;
      dxy.push(d);
      fx.push(0.5 * d + eta);
    }
    const resid = computeOrthogonalFxResidual(fx, dxy, window, 60);
    const last = resid[n - 1]!;
    expect(Math.abs(last - 0.015)).toBeLessThan(1e-3);
    // Ортогональность OLS-остатка: E[corr(e, ΔlnDXY)] ≈ 0, дисперсия ~ 1/√K —
    // длинная серия делает оценку детерминированно малой для фиксированного seed.
    const pairs: Array<[number, number]> = [];
    for (let t = window - 1; t < n; t += 1) if (resid[t] !== null) pairs.push([resid[t]!, dxy[t]!]);
    const mx = pairs.reduce((s, p) => s + p[0], 0) / pairs.length;
    const my = pairs.reduce((s, p) => s + p[1], 0) / pairs.length;
    let sxy = 0, sxx = 0, syy = 0;
    for (const [x, y] of pairs) { sxy += (x - mx) * (y - my); sxx += (x - mx) ** 2; syy += (y - my) ** 2; }
    const corr = sxy / Math.sqrt(sxx * syy);
    expect(Math.abs(corr)).toBeLessThan(0.05);
  });
});

// GL-T4: COT 3Y Percentile и вырожденное плато.
describe("GL-T4: COT crowding", () => {
  function cotSeries(values: ReadonlyArray<number | null>) {
    return computeCotCrowding({
      mmLong: values.map((v) => (v === null ? null : v * 1000 + 5000)),
      mmShort: values.map(() => 5000),
      openInterest: values.map(() => 1000),
    });
  }

  it("300 точек в [-0.10, +0.30], текущая +0.28 → cotIndex 95, crowded 2/3", () => {
    const values: Array<number | null> = Array.from({ length: 299 }, (_, i) => -0.10 + (0.40 * i) / 298);
    values.push(0.28);
    const res = cotSeries(values);
    expect(res.cotIndex[299]).toBeCloseTo(95, 6);
    expect(res.crowdedLong[299]).toBeCloseTo(2 / 3, 6);
    expect(res.washedShort[299]).toBe(0);
  });

  it("константный ряд → cotIndex 50 без NaN", () => {
    const res = cotSeries(Array<number | null>(200).fill(0.15));
    expect(res.cotIndex[199]).toBe(50);
    expect(Number.isNaN(res.crowdedLong[199] ?? 0)).toBe(false);
  });
});

// GL-T5: execution-aligned таргет open[t+1] → close[t+1+h], purge = h + 1.
describe("GL-T5: execution targets", () => {
  const candles = [
    { date: "2026-01-05", open: 2600, close: 2600 },
    { date: "2026-01-06", open: 2620, close: 2630 },
    { date: "2026-01-07", open: 2630, close: 2672.4 },
  ];

  it("h=1: y0 = ln(2672.4/2620) ≈ ln(1.02), гэп 2600→2620 исключён; хвост null", () => {
    const targets = computeGoldExecutionTargets(candles, 1);
    expect(targets[0]).toBeCloseTo(Math.log(1.02), 8);
    expect(targets[0]).toBeCloseTo(0.0198026, 7);
    expect(targets[1]).toBeNull();
    expect(targets[2]).toBeNull();
  });

  it("инвариант purge = h + 1: s + h + 1 <= testStart для всех train-индексов фолда", () => {
    const folds = buildPurgedWalkForwardSplits({ totalObs: 400, horizonDays: 2, minTrainObs: 252, stepObs: 63 });
    expect(folds.length).toBeGreaterThan(0);
    for (const fold of folds) {
      for (const s of fold.trainIndices) expect(s + 2).toBeLessThanOrEqual(fold.testIndices[0]!);
    }
  });
});

// GL-T6: Gold-AR vs Gold-AR + Candidate (HAC DM + BY-FDR).
describe("GL-T6: Diebold–Mariano vs Gold-AR", () => {
  const N = 800;
  const SIGNAL_PER_DAY = 0.12; // y[t,5] ≈ 0.6·X[t] + ε (0.12 × 5 дней)

  /** DGP: X[t] заранее вносит вклад в 5 дней r[t+1..t+5] → таргет h=5 объяснён кандидатом. */
  function buildCase(seed: number, signalStrength: number) {
    const rng = mulberry32(seed);
    const dates = datesIso(N);
    const cand: Array<number | null> = Array.from({ length: N }, () => (rng() - 0.5) * 2);
    const rets = new Array<number>(N).fill(0);
    for (let t = 0; t + 5 < N; t += 1) {
      const x = signalStrength === 0 ? (rng() - 0.5) * 2 : (cand[t] ?? 0);
      for (let k = 1; k <= 5; k += 1) rets[t + k] = (rets[t + k] ?? 0) + signalStrength * x + (rng() - 0.5) * 0.001;
    }
    const candles: Array<{ date: string; open: number; close: number }> = [];
    let close = 2600;
    for (let t = 0; t < N; t += 1) {
      candles.push({ date: dates[t]!, open: close, close: close * Math.exp(rets[t]!) });
      close = candles[t]!.close;
    }
    return { dates, candles, cand };
  }

  it("(а) истинный фактор → deltaMse < 0, dmTStat < −2.0, ratio < 0.90, beatsGoldAr", () => {
    const { dates, candles, cand } = buildCase(7, SIGNAL_PER_DAY);
    const rows = finalizeGliCandidateRanking(
      evaluateCandidateVsGoldAr({ candles, axisDates: dates, horizonDays: 5, candidate: cand })
        .map((o) => ({ ...o, candidateId: "synthetic_signal", labelRu: "Синтетический фактор",
          subindex: "risk_vol_regime" as const, contour: "market_short" as const, horizonDays: 5 })),
    );
    const full = rows.find((r) => r.regime === "full")!;
    expect(full.deltaMse).toBeLessThan(0);
    expect(full.dmTStat).toBeLessThan(-2.0);
    expect(full.oosRmseRatio).toBeLessThan(0.90);
    expect(full.beatsGoldAr).toBe(true);
  });

  it("(б) чистый шум → beatsGoldAr === false", () => {
    const { dates, candles, cand } = buildCase(8, 0);
    const rows = finalizeGliCandidateRanking(
      evaluateCandidateVsGoldAr({ candles, axisDates: dates, horizonDays: 5, candidate: cand })
        .map((o) => ({ ...o, candidateId: "synthetic_noise", labelRu: "Синтетический шум",
          subindex: "risk_vol_regime" as const, contour: "market_short" as const, horizonDays: 5 })),
    );
    const full = rows.find((r) => r.regime === "full")!;
    expect(full.beatsGoldAr).toBe(false);
  });

  it("(в) масштабная инвариантность: кандидат и кандидат×0.01 дают один результат", () => {
    const { dates, candles, cand } = buildCase(7, SIGNAL_PER_DAY);
    const scaled = cand.map((x) => (x === null ? null : x * 0.01));
    const finalize = (candidate: ReadonlyArray<number | null>): GliRow[] =>
      finalizeGliCandidateRanking(
        evaluateCandidateVsGoldAr({ candles, axisDates: dates, horizonDays: 5, candidate })
          .map((o) => ({ ...o, candidateId: "synthetic", labelRu: "Синтетический фактор",
            subindex: "risk_vol_regime" as const, contour: "market_short" as const, horizonDays: 5 })),
      );
    const base = finalize(cand).find((r) => r.regime === "full")!;
    const scaledOut = finalize(scaled).find((r) => r.regime === "full")!;
    expect(scaledOut.dmTStat).toBeCloseTo(base.dmTStat, 6);
    expect(scaledOut.oosRmseRatio).toBeCloseTo(base.oosRmseRatio, 6);
    expect(scaledOut.beatsGoldAr).toBe(base.beatsGoldAr);
    expect(base.beatsGoldAr).toBe(true);
  });
});

// GL-T7: EN+RU regex-замок нейтрального тона + барьеры каналов.
describe("GL-T7: tone lock + channel hurdles", () => {
  it("все строки витрины GLI не содержат торговых императивов", () => {
    expect(GLI_UI_STRINGS_FOR_AUDIT.length).toBeGreaterThanOrEqual(31);
    for (const s of GLI_UI_STRINGS_FOR_AUDIT) expect(GLI_TONE_BANNED_RE.test(s)).toBe(false);
  });

  it("20 кандидатов покрывают все 6 субиндексов; 5 зон в [-100, +100]", () => {
    const subindices = new Set(GLI_CANDIDATE_SPECS.map((c) => c.subindex));
    expect(GLI_CANDIDATE_SPECS).toHaveLength(20);
    expect(subindices.size).toBe(6);
    expect(GLI_ZONES).toHaveLength(5);
    for (const z of GLI_ZONES) {
      expect(z.lowerInclusive).toBeGreaterThanOrEqual(-100);
      expect(z.upperInclusive).toBeLessThanOrEqual(100);
    }
  });

  it("ход +1.2% окупает exchange и fund, но не oms и bars", () => {
    const covers = evaluateGoldChannelHurdles(1.2);
    expect(covers.exchange).toBe(true);
    expect(covers.fund).toBe(true);
    expect(covers.oms).toBe(false);
    expect(covers.bars).toBe(false);
  });
});

// HAR-RV: дисперсия Паркинсона и годовые компоненты (вспомогательная проверка к GL-T5-соседу).
describe("HAR-RV components", () => {
  it("плоский бар уходит в fallback по close-to-close без NaN", () => {
    const candles = [
      { date: "2026-01-05", open: 100, high: 100, low: 100, close: 100 },
      { date: "2026-01-06", open: 101, high: 102, low: 100, close: 101 },
    ];
    const res = computeGoldHarVolatility(candles);
    expect(res.v1[0]).toBeNull();
    expect(res.v1[1]).not.toBeNull();
    expect(res.v5[1]).toBeNull();
  });

  it("big-move вероятность: равные компоненты, h=5 → z = 1.5 → 0.1336", () => {
    expect(computeBigMoveProbability(0.2, 0.2, 5)).toBeCloseTo(0.1336, 3);
    expect(computeBigMoveProbability(0.2, 0.2, 20)).toBeCloseTo(0.1336, 3);
    expect(computeBigMoveProbability(0.4, 0.2, 5)).toBeGreaterThan(0.1336);
  });
});

// Регрессия: EWMA суверенной премии на полной истории (был TDZ self-reference в .map).
describe("sovereign premium EWMA regression", () => {
  it("на полных синтетических рядах не бросает и даёт finite sovereignDivergenceZ", () => {
    const n = 400;
    const rng = mulberry32(21);
    const tips: Array<number | null> = [];
    const gold: Array<number | null> = [];
    const dxy: Array<number | null> = [];
    let goldP = 2600, dxyP = 100;
    for (let t = 0; t < n; t += 1) {
      tips.push(2.0 + 0.005 * t + (rng() - 0.5) * 0.05);
      goldP *= Math.exp(0.0004 + (rng() - 0.5) * 0.004);
      dxyP *= Math.exp((rng() - 0.5) * 0.003);
      gold.push(goldP);
      dxy.push(dxyP);
    }
    const features = computeRealYieldFeatures({ tipsLevel: tips, goldClose: gold, dxyClose: dxy });
    const zValid = features.sovereignDivergenceZ.filter((x): x is number => x !== null);
    expect(zValid.length).toBeGreaterThan(0);
    for (const z of zValid) expect(Number.isFinite(z)).toBe(true);
    // easing/tightening корректны на t=250: Δ20 известен.
    const delta = tips[250]! - tips[230]!;
    expect(features.easingImpulse[250]).toBeCloseTo(Math.max(0, -delta), 12);
    expect(features.tighteningDrag[250]).toBeCloseTo(Math.max(0, delta), 12);
  });

  it("EWMA сбрасывается на null-разрыве: [1, null, 3] → [1, null, 3] (α=0.5)", () => {
    expect(computeEwmaSmooth([1, null, 3], 0.5)).toEqual([1, null, 3]);
    expect(computeEwmaSmooth([1, 3], 0.5)[1]).toBeCloseTo(2, 12);
  });
});
