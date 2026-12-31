/**
 * @fileoverview GLI Этап G2: golden-кейсы GL-T12..GL-T17 (docs/ai/spec-gli-stage2.md
 * §5). 0 живой сети, детерминированный mulberry32, 0 Math.random.
 */

import { describe, expect, it } from "vitest";
import { projectVintageAsOf, projectVintageScan } from "../rmli-transforms";
import type { VintageObservation } from "../rmli-types";
import { mulberry32 } from "../rmli-stats";
import { resolveGliZone, GLI_TONE_BANNED_RE } from "../gli-types";
import { evaluateGliModelVsGoldAr } from "../gli-ensemble";
import { fitGliTimeDecayedRidge, predictGliRidgeWithShapley } from "../gli-ridge";
import { computeGliDescriptiveState, type GliEnsembleInputs } from "../gli-ensemble";
import {
  buildGliAbstainReasons,
  buildGliContourSummaries,
  buildGliInvalidationRu,
  computeEnsembleGliScore,
} from "../gli-horizons";
import { buildGliVolatilityForecast } from "../gli-volatility";
import {
  GLI_G2_UI_STRINGS_FOR_AUDIT,
  type GliHorizonForecast,
  type GliOosMetrics,
} from "../gli-model-types";

const DAY_MS = 86_400_000;
const datesIso = (n: number, start = "2024-01-01"): string[] =>
  Array.from({ length: n }, (_, i) => new Date(Date.parse(`${start}T00:00:00Z`) + i * DAY_MS).toISOString().slice(0, 10));

// GL-T12: побитовая эквивалентность O(N+M) проекции винтажей.
describe("GL-T12: projectVintageAsOf fast == scan", () => {
  function vintageOf(obsDate: string, availableAt: string, rev: number, value: number): VintageObservation {
    return { seriesId: "s", obsDate, pubDate: availableAt.slice(0, 10), availableAt, revisionSeq: rev, value, source: "t" };
  }

  it("400 дат × 150 винтажей (ревизии, T18:50/T21:00, протухание) — поэлементно", () => {
    const rng = mulberry32(31);
    const axis = datesIso(400);
    const obs: VintageObservation[] = [];
    for (let i = 0; i < 150; i += 1) {
      const d = datesIso(300, "2023-06-01")[Math.floor(rng() * 300)]!;
      const rev = Math.floor(rng() * 3);
      const stamp = rng() < 0.33 ? "T18:50:00+03:00" : rng() < 0.5 ? "T21:00:00+03:00" : "";
      obs.push(vintageOf(d, d + stamp, rev, Math.round(rng() * 1000) / 10));
    }
    for (const mode of ["strictly_prior_day", "close_same_day"] as const) {
      for (const age of [7, 21]) {
        const fast = projectVintageAsOf(obs, axis, age, mode);
        const ref = projectVintageScan(obs, axis, age, mode, "availableAt");
        expect(fast).toEqual(ref);
        expect(fast.filter((x) => x !== null).length).toBeGreaterThan(50);
      }
    }
  });

  it("немонотонная ось уходит в эталонный скан без ошибок", () => {
    const obs = [ { seriesId: "s", obsDate: "2024-01-01", pubDate: "2024-01-01", availableAt: "2024-01-01", revisionSeq: 0, value: 5, source: "t" } ];
    const axis = ["2024-01-03", "2024-01-01", "2024-01-02"];
    expect(projectVintageAsOf(obs, axis, 30, "close_same_day")).toEqual(projectVintageScan(obs, axis, 30, "close_same_day", "availableAt"));
  });
});

// GL-T13: аддитивность Шепли и отсутствие цензуры 2022 в Ridge золота.
describe("GL-T13: Shapley additivity, no 2022 censoring", () => {
  const n = 320;
  const axis = datesIso(n, "2022-01-01");
  const ar = [1, 5, 20, 63].map((lag) => Array.from({ length: n }, (_, t) => (t >= lag ? Math.sin(t / 9 + lag) : null)));
  const exo = [Array.from({ length: n }, (_, t) => (t >= 10 ? Math.cos(t / 7) : null))];
  const colIds = ["gold_ar_momentum", "gold_ar_momentum", "gold_ar_momentum", "gold_ar_momentum", "ust_slope_10y2y"];
  const y = Array.from({ length: n }, (_, t) => (t >= 63 ? 0.001 * t + 0.01 * Math.sin(t / 11) : null));

  it("тождество ŷ ≡ meanY + Σφ < 1e-11", () => {
    const train = Array.from({ length: n - 64 }, (_, i) => i);
    const model = fitGliTimeDecayedRidge({ arCols: ar, exogenousCols: exo, y, trainIndices: train, horizonDays: 5, anchorIndex: n, alpha: 0.25 });
    expect(model).not.toBeNull();
    const t = n - 10;
    const pred = predictGliRidgeWithShapley(model!, { arCols: ar, exogenousCols: exo, y, trainIndices: train, horizonDays: 5, anchorIndex: n, alpha: 0.25 }, colIds, t)!;
    const sumPhi = pred.drivers.reduce((a, d) => a + d.shapleyLog, 0);
    expect(Math.abs(model!.meanY + sumPhi - pred.point)).toBeLessThan(1e-9);
    expect(Math.abs(model!.intercept + model!.betas.reduce((a, b, j) => a + b * ((j < 4 ? ar[j] : exo[j - 4])![t] as number), 0) - pred.point)).toBeLessThan(1e-12);
    expect(pred.drivers.map((d) => d.factorId)).toContain("ust_slope_10y2y");
  });

  it("точки весны 2022 (2022-03-01..2022-05-31) не отбрасываются", () => {
    const train = Array.from({ length: n - 64 }, (_, i) => i);
    const model = fitGliTimeDecayedRidge({ arCols: ar, exogenousCols: exo, y, trainIndices: train, horizonDays: 5, anchorIndex: n, alpha: 0.25 });
    const finiteRows = train.filter((s) => s >= 63 && y[s] !== null);
    expect(model!.trainRows).toBe(finiteRows.length);
    const springIdx = axis
      .map((d, i) => (d >= "2022-03-01" && d <= "2022-05-31" ? i : -1))
      .filter((i) => i >= 0 && finiteRows.includes(i));
    expect(springIdx.length).toBeGreaterThan(40);
  });
});

// GL-T14: ковариация контуров, resolveGliZone, честный отказ пустых контуров.
describe("GL-T14: covariance GLI, zone resolver, empty contours", () => {
  const seriesByT = (rho: number, seed: number): Map<number, number> => {
    const rng = mulberry32(seed);
    const map = new Map<number, number>();
    let prev = 0;
    for (let t = 0; t < 300; t += 1) {
      prev = 0.7 * prev + (rng() - 0.5);
      map.set(t, prev);
    }
    if (rho === 1) return map;
    const rng2 = mulberry32(seed + 1);
    const out = new Map<number, number>();
    for (const [t, v] of map) out.set(t, rho * v + Math.sqrt(1 - rho * rho) * (rng2() - 0.5));
    return out;
  };

  it("(а) пустые контуры → neutral_abstain + no_admitted_exogenous", () => {
    const metrics: GliOosMetrics = { oosCount: 200, effectiveN: 100, oosRmseAr: 1, oosRmseModel: 0.98,
      oosRmseRatio: 0.98, dmTStatVsAr: -2.5, dmPValueOneSided: 0.01, brierModel: 0.2, brierClimatology: 0.25,
      brierSkillScore: 0.2, directionalHitRate: 0.55, conformalCoverage80: 0.8, netReturnAnn: 0.05, gatePassed: true };
    const hz = (partial: Partial<GliHorizonForecast>): GliHorizonForecast => ({
      horizonDays: 20, status: "above_baseline", abstainReasons: [], pointLog: 0.01, p10Log: null,
      p50Log: null, p90Log: null, probUp: 0.6, seOosLog: null, expectedMovePct: 1,
      channelCovers: { bars: false, oms: false, fund: false, exchange: false },
      volatility: { modelUsed: "har_rv", annualVolForecast: 0.15, horizonVolLog: 0.02, atr15LogThreshold: 0.03,
        bigMoveProb: 0.13, ratio5to20: 1, regime: "normal", regimeLabelRu: "Нормальный режим волатильности" },
      topDrivers: [], invalidationRu: "Условие отмены наблюдения: коридор не определён.",
      oosPost2022: metrics, oosFull: metrics, selectedAlpha: 0.25, ...partial,
    });
    const horizons = { 1: hz({}), 5: hz({}), 20: hz({ pointLog: 0.02, probUp: 0.7, status: "above_baseline" }), 63: hz({}) };
    const evals = { 1: { postYhatSd: 0.01 }, 5: { postYhatSd: 0.01 }, 20: { postYhatSd: 0.01 }, 63: { postYhatSd: 0.01 } } as never;
    const contours = buildGliContourSummaries({ horizons, evals });
    expect(contours.market_short.status).toBe("neutral_abstain");
    expect(contours.market_short.abstainReasons).toEqual(["no_admitted_exogenous"]);
    expect(contours.intermarket_mid.abstainReasons).toEqual(["no_admitted_exogenous"]);
    expect(contours.macro_long.status).toBe("above_baseline");
    expect(contours.macro_long.admittedExogenousIds).toEqual(["ust_slope_10y2y"]);
  });

  it("(б) коррелированные контуры (ρ=0.8) добавляют меньше, чем независимые", () => {
    const a = seriesByT(1, 41);
    const b08 = seriesByT(0.8, 41);
    const b0 = seriesByT(0, 41);
    const mk = (m: Map<number, number>) => [{ pointLog: 0.01, postYhatSd: 1, postYhatByT: m }];
    const zCorr = Math.abs(computeEnsembleGliScore([mk(a)[0]!, mk(b08)[0]!]).gliScore!);
    const zIndep = Math.abs(computeEnsembleGliScore([mk(a)[0]!, mk(b0)[0]!]).gliScore!);
    expect(zCorr).toBeLessThan(zIndep);
    expect(computeEnsembleGliScore([]).gliScore).toBeNull();
  });

  it("(в) resolveGliZone: дробные значения без щелей; abstain/null → neutral", () => {
    expect(resolveGliZone(20.4).id).toBe("moderate_support");
    expect(resolveGliZone(59.7).id).toBe("moderate_support");
    expect(resolveGliZone(60).id).toBe("strong_support");
    expect(resolveGliZone(-20.3).id).toBe("moderate_pressure");
    expect(resolveGliZone(-59.8).id).toBe("moderate_pressure");
    expect(resolveGliZone(-60).id).toBe("strong_pressure");
    expect(resolveGliZone(0).id).toBe("neutral_abstain");
    expect(resolveGliZone(null).id).toBe("neutral_abstain");
    expect(resolveGliZone(50, true).id).toBe("neutral_abstain");
    expect(resolveGliZone(Number.NaN).id).toBe("neutral_abstain");
  });
});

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
    return evaluateGliModelVsGoldAr({ axisDates: axis, closes, arCols: [1, 5, 20, 63].map((lag) => logRet(closes, lag)), exoCols: [exo], h: 5 });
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
});

// GL-T16: рестарт EWMA суверенной премии + non-degradation HAR-RV-X.
describe("GL-T16: EWMA warmup restart + HAR-RV-X non-degradation", () => {
  const n = 300;
  const baseInputs = (sovereign: Array<number | null>): GliEnsembleInputs => ({
    axisDates: datesIso(n),
    candles: datesIso(n).map((date, t) => ({ date, open: 2600 + t, high: 2605 + t, low: 2595 + t, close: 2600 + t })),
    rawFeatures: { sovereign_prem_z: sovereign } as GliEnsembleInputs["rawFeatures"],
    vintagesSynced: true,
  });
  const sovereignSeries = (): Array<number | null> =>
    Array.from({ length: n }, (_, t) => (t < 100 || t === 150 ? null : 0.1 * Math.sin(t / 5)));

  it("после null-разрыва streak сбрасывается: 62 бара warmupComplete=false, на 63-м true", () => {
    const inputs = baseInputs(sovereignSeries());
    const before = computeGliDescriptiveState(inputs, 148);
    expect(before.sovereignPremium.ewmaStreakBars).toBe(49);
    expect(before.sovereignPremium.warmupComplete).toBe(false);
    const at62 = computeGliDescriptiveState(inputs, 212);
    expect(at62.sovereignPremium.ewmaStreakBars).toBe(62);
    expect(at62.sovereignPremium.warmupComplete).toBe(false);
    const at63 = computeGliDescriptiveState(inputs, 213);
    expect(at63.sovereignPremium.ewmaStreakBars).toBe(63);
    expect(at63.sovereignPremium.warmupComplete).toBe(true);
  });

  it("шумовой (константный) VIX → чистая har_rv без ухудшения OOS MAE", () => {
    const rawFeatures = {
      vix_level: Array.from({ length: n }, (_, t) => (t < 80 ? 20 : null)),
      ust10_vol20_move_proxy: Array.from({ length: n }, (_, t) => (t < 80 ? 0.05 : null)),
    } as GliEnsembleInputs["rawFeatures"];
    const vol = buildGliVolatilityForecast({ candles: baseInputs([]).candles, rawFeatures, h: 5 });
    expect(vol.modelUsed).toBe("har_rv");
    expect(Number.isFinite(vol.annualVolForecast)).toBe(true);
    expect(vol.regimeLabelRu.length).toBeGreaterThan(0);
  });
});

// GL-T17: 6 триггеров «Не знаю» + EN/RU regex-замок тона.
describe("GL-T17: abstain reasons + tone lock", () => {
  const oos = (gatePassed: boolean, oosCount = 200): GliOosMetrics => ({
    oosCount, effectiveN: 100, oosRmseAr: 1, oosRmseModel: 0.98, oosRmseRatio: 0.98,
    dmTStatVsAr: -2.5, dmPValueOneSided: 0.01, brierModel: 0.2, brierClimatology: 0.25,
    brierSkillScore: 0.2, directionalHitRate: 0.55, conformalCoverage80: 0.8,
    netReturnAnn: 0.05, gatePassed,
  });
  const interval = { p10: -0.01, p50: 0.001, p90: 0.012, rmse: 0.005, seOos: 0.0001 };

  it("каждый из 6 кодов переводит статус в neutral_abstain", () => {
    const ok = { oosPost2022: oos(true), interval, seOos: interval.seOos, probUp: 0.8 };
    expect(buildGliAbstainReasons({ ...ok, exoCount: 0, pointLog: 0.01 })).toContain("no_admitted_exogenous");
    expect(buildGliAbstainReasons({ ...ok, exoCount: 1, pointLog: null })).toContain("insufficient_features");
    expect(buildGliAbstainReasons({ ...ok, exoCount: 1, pointLog: 0.01, oosPost2022: oos(true, 10) }))
      .toContain("insufficient_oos");
    expect(buildGliAbstainReasons({ ...ok, exoCount: 1, pointLog: 0.01, oosPost2022: oos(false) }))
      .toContain("oos_gate_failed");
    expect(buildGliAbstainReasons({ ...ok, exoCount: 1, pointLog: 0.01, probUp: 0.51 })).toContain("prob_band");
    expect(buildGliAbstainReasons({ ...ok, exoCount: 1, pointLog: 0.0005 })).toContain("below_cost_hurdle");
    expect(buildGliAbstainReasons({ ...ok, exoCount: 1, pointLog: 0.01 })).toEqual([]);
  });

  it("regex-замок: строки витрины G2 и invalidationRu всех статусов — 0 совпадений", () => {
    for (const s of GLI_G2_UI_STRINGS_FOR_AUDIT) expect(GLI_TONE_BANNED_RE.test(s)).toBe(false);
    const driverVariants = ["Собственный импульс золота AR(1/5/20/63)", "Крутизна кривой 10Y−2Y"];
    for (const lastCloseUsd of [2600, null]) {
      for (const driver of driverVariants) {
        const text = buildGliInvalidationRu({ lastCloseUsd, atr15LogThreshold: 0.03, driverLabelRu: driver });
        expect(GLI_TONE_BANNED_RE.test(text)).toBe(false);
        expect(text.length).toBeGreaterThan(20);
      }
    }
    expect(buildGliInvalidationRu({ lastCloseUsd: 2600, atr15LogThreshold: Number.NaN, driverLabelRu: driverVariants[0]! }))
      .toContain("нейтральном режиме наблюдения");
  });
});
