/**
 * @fileoverview GLI Этап G2: причинность и границы purge (GL-T15) — выделено
 * из gli-models.test.ts по лимиту <300 строк/файл (AGENTS §6.1).
 */

import { describe, expect, it } from "vitest";
import { annotateCausal } from "../rmli-calibration";
import { annotateGliCausal, evaluateGliModelVsGoldAr } from "../gli-ensemble";
import { fitGliLiveModel } from "../gli-horizons";
import { computeGoldExecutionTargets } from "../gli-bench";
import { mulberry32 } from "../rmli-stats";

// GL-T15: инвариант 0 look-ahead при labelSpan = h + 1.
describe("GL-T15: no look-ahead with labelSpan = h + 1", () => {
  const n = 800;
  const perturbFrom = 700;
  const rng = mulberry32(51);
  const closesBase: number[] = [];
  for (let t = 0; t < n; t += 1) {
    const prev = t === 0 ? 2600 : closesBase[t - 1]!;
    closesBase.push(prev * Math.exp(0.0002 + (rng() - 0.5) * 0.003));
  }
  const axis = datesIso(n);
  const logRet = (closes: readonly number[], lag: number): Array<number | null> =>
    Array.from({ length: n }, (_, t) => (t >= lag ? Math.log(closes[t]! / closes[t - lag]!) : null));
  const exoBase = Array.from({ length: n }, (_, t) => (t >= 63 ? 0.5 * Math.sin(t / 13) : null));

  function run(perturbed: boolean) {
    const closes = closesBase.map((c, t) => (perturbed && t >= perturbFrom ? c + 1000 : c));
    const exo = perturbed ? exoBase.map((v, t) => (t >= perturbFrom ? (v ?? 0) + 1000 : v)) : exoBase;
    // open = close предыдущего дня (без гэпа): execution-таргет совпадает с close-to-close.
    const candles = closes.map((c, t) => ({ date: axis[t]!, open: t === 0 ? c : closes[t - 1]!, high: c, low: c, close: c }));
    return evaluateGliModelVsGoldAr({ axisDates: axis, candles, arCols: [1, 5, 20, 63].map((lag) => logRet(closes, lag)), exoCols: [exo], h: 5 });
  }

  it("хвостовое искажение не меняет selectedAlpha и каузальные pCal/residual предшествующих точек", () => {
    const base = run(false);
    const pert = run(true);
    expect(pert.selectedAlpha).toBe(base.selectedAlpha);
    const causalEnd = perturbFrom - 6; // y[t] использует close[t+6]: сравниваем строго до
    const basePts = base.annotated.filter((p) => p.t < causalEnd);
    const pertPts = pert.annotated.filter((p) => p.t < causalEnd);
    expect(basePts).toHaveLength(pertPts.length);
    for (let i = 0; i < basePts.length; i += 1) {
      expect(pertPts[i]!.pCal).toBe(basePts[i]!.pCal);
      expect(pertPts[i]!.residual).toBe(basePts[i]!.residual);
    }
  });

  it("граница purge h+1: искажение close[testStart] не меняет беты первого фолда", () => {
    // Беты фолда 0 зависят от train s ≤ 252−(h+1)=246 (label s использует close[s+6] ≤ 252).
    // При баге purge=h в train попал бы s=246 с label по close[252] → беты изменились бы
    // (именно поэтому возмущается close[252], а не close[253] — ревью G2 P2-3).
    const base = run(false);
    const atBoundary = (() => {
      const closes = closesBase.map((c, t) => (t === 252 ? c + 1000 : c));
      return evaluateGliModelVsGoldAr({ axisDates: axis, candles: candlesOf(closes),
        arCols: [1, 5, 20, 63].map((lag) => logRet(closes, lag)), exoCols: [exoBase], h: 5 });
    })();
    expect(atBoundary.firstFoldBetas).toEqual(base.firstFoldBetas);
    // Санити детектора: искажение внутри train-региона беты меняет.
    const inside = (() => {
      const closes = closesBase.map((c, t) => (t === 100 ? c + 1000 : c));
      return evaluateGliModelVsGoldAr({ axisDates: axis, candles: candlesOf(closes),
        arCols: [1, 5, 20, 63].map((lag) => logRet(closes, lag)), exoCols: [exoBase], h: 5 });
    })();
    expect(inside.firstFoldBetas).not.toEqual(base.firstFoldBetas);
  }, 20_000); // тяжёлый (3× evaluateGliModelVsGoldAr): дефолтные 5 с таймаутят под нагрузкой

  it("live-модель: беты и конформный [p10..p90] каузальны к хвостовому искажению", () => {
    const base = run(false);
    const pert = run(true);
    const y = computeGoldExecutionTargets(candlesOf(closesBase), 5);
    const colIds = ["gold_ar_momentum", "gold_ar_momentum", "gold_ar_momentum", "gold_ar_momentum", "ust_slope_10y2y"];
    const common = { arCols: [1, 5, 20, 63].map((lag) => logRet(closesBase, lag)), exoCols: [exoBase], colIds, y, h: 5, liveIndex: 600 };
    const baseLive = fitGliLiveModel({ ...common, evalResult: base });
    const pertLive = fitGliLiveModel({ ...common, evalResult: pert });
    expect(pertLive.pointLog).toBe(baseLive.pointLog);
    expect(pertLive.interval).toEqual(baseLive.interval);
    expect(pertLive.probUp).toBe(baseLive.probUp);
  }, 20_000);
});

const DAY_MS = 86_400_000;
function datesIso(n: number, start = "2024-01-01"): string[] {
  return Array.from({ length: n }, (_, i) => new Date(Date.parse(`${start}T00:00:00Z`) + i * DAY_MS).toISOString().slice(0, 10));
}

function candlesOf(closes: readonly number[]): Array<{ date: string; open: number; high: number; low: number; close: number }> {
  return closes.map((c, t) => ({ date: datesIso(closes.length)[t]!, open: t === 0 ? c : closes[t - 1]!, high: c, low: c, close: c }));
}

// GL-T15b: annotateGliCausal — точный эквивалент annotateCausal (ревью G2 P2-2).
describe("GL-T15b: annotateGliCausal deep-equals annotateCausal", () => {
  it("pCal/pClimatology/covered/conformalEligible/residual совпадают поэлементно", () => {
    const rng = mulberry32(71);
    const n = 600;
    const points = Array.from({ length: n }, (_, t) => {
      const hasY = t > 10 && rng() > 0.15;
      const y = hasY ? Math.sin(t / 9) : null;
      const yhat = 0.3 * Math.sin(t / 11) + (rng() - 0.5) * 0.2;
      return { t, yhat, y, residual: y === null ? null : y - yhat };
    });
    const reference = annotateCausal(points, 6);
    const optimized = annotateGliCausal(points, 6);
    expect(optimized).toEqual(reference);
    expect(optimized.filter((p) => p.conformalEligible).length).toBeGreaterThan(400);
    expect(optimized.filter((p) => p.covered === true).length).toBeGreaterThan(0);
  });
});
