/**
 * @fileoverview Golden-тесты Этапа R2 (RM-T11..RM-T16a): Ridge с цензурой 2022,
 * Split Conformal + байесовская P, 5 триггеров «Не знаю», 0 утечек Walk-Forward,
 * RMLI_t и regex-замок тона, maxValidAgeDays. Эталоны не подгоняются под код.
 */

import { describe, expect, it } from "vitest";
import { mulberry32 } from "../rmli-stats";
import { applyStationaryTransform, computeCausalRobustZ, projectDailyAsOf } from "../rmli-transforms";
import {
  annotateCausal, buildMarketForecast, computeCalibratedProbUp, computeConformalInterval,
  evaluateMarketHorizonModel, type EvaluateParams,
} from "../rmli-calibration";
import { fitTimeDecayedRidge, predictRidgeWithDrivers } from "../rmli-ridge";
import { buildRmliFeatureColumns, computeMacroState } from "../rmli-macro-state";
import { RMLI_GATE_REASONS_RU, RMLI_REGIME_LABELS_RU, type RmliFeatureColumn } from "../rmli-model-types";
import { RMLI_CORE10_IDS, RMLI_CORE10_SPECS, type RmliCoreFactorId } from "../rmli-types";

const N_DAYS = 1200;
const AXIS_START = "2021-01-01";
const HORIZON = 21;

function dateAxis(n: number, start = AXIS_START): string[] {
  const base = Date.parse(`${start}T00:00:00Z`);
  return Array.from({ length: n }, (_, i) => new Date(base + i * 86_400_000).toISOString().slice(0, 10));
}

function colOf(factorId: string, values: Array<number | null>): RmliFeatureColumn {
  return { id: `${factorId}__level`, factorId: factorId as RmliFeatureColumn["factorId"], labelRu: factorId, values };
}

function feature(cols: RmliFeatureColumn[], y: Array<number | null>, axis: string[],
  market = "money_market", horizonDays = HORIZON): EvaluateParams {
  return { featureCols: cols, y, axisDates: axis, horizonDays: horizonDays as EvaluateParams["horizonDays"], market: market as EvaluateParams["market"] };
}

/** x = ±1 (последняя точка liveX); y = offset + beta·x + шум; flip — чёт/нечёт. */
function makeScenario(opts: {
  n: number; beta: number; noise: number; liveX: number; featureCount: number;
  start?: string; seed?: number; offset?: number; flip?: boolean;
}): { cols: RmliFeatureColumn[]; y: Array<number | null>; axis: string[] } {
  const axis = dateAxis(opts.n, opts.start);
  const rng = mulberry32(opts.seed ?? 11);
  const noise = axis.map(() => (rng() + rng() + rng() + rng() - 2) * opts.noise * 0.5);
  const offset = opts.offset ?? 0;
  const sgn = opts.flip ? -1 : 1;
  const x: Array<number | null> = axis.map((_, i) => (i < opts.n - 1 ? (i % 2 === 0 ? sgn : -sgn) : opts.liveX));
  const y: Array<number | null> = x.map((v, i) => offset + opts.beta * (v as number) + noise[i]!);
  const cols: RmliFeatureColumn[] = [];
  for (let f = 0; f < opts.featureCount; f += 1) {
    cols.push(colOf(RMLI_CORE10_IDS[f]!, x.map((v) => (v === null ? null : v + f * 1e-6))));
  }
  return { cols, y, axis };
}

describe("RM-T11: Time-Decayed Ridge + цензура 2022", () => {
  const axis = dateAxis(N_DAYS);
  const x: Array<number | null> = axis.map((_, i) => (i < 800 ? 0 : i % 2 === 0 ? 50 : -50));
  const y: Array<number | null> = x.map((v) => 3 + 2 * (v as number));
  const xIds = RMLI_CORE10_IDS;
  const cols: RmliFeatureColumn[] = [
    colOf(xIds[0]!, x),
    ...[17, 23, 31, 41].map((period, j) =>
      colOf(xIds[j + 1]!, axis.map((_, i) => Math.sin((i * 2 * Math.PI) / period) * 0.5))),
  ];
  const fit = (yy: Array<number | null>) => fitTimeDecayedRidge({
    featureCols: cols, y: yy, axisDates: axis, trainIndices: axis.map((_, i) => i),
    horizonDays: HORIZON, anchorIndex: axis.length, alpha: 0.05,
  });
  it("восстанавливает новый наклон (ошибка < 0.01), intercept не сжат к 0", () => {
    const model = fit(y);
    expect(model).not.toBeNull();
    const idx = model!.activeColIds.indexOf(`${RMLI_CORE10_IDS[0]}__level`);
    expect(Math.abs(model!.betas[idx]! - 2)).toBeLessThan(0.01);
    expect(model!.intercept).toBeGreaterThan(2.5);
  });
  it("выброс y=-10 внутри окна 2022 не меняет веса (Δ < 1e-12)", () => {
    const spikeIdx = axis.indexOf("2022-03-15");
    expect(spikeIdx).toBeGreaterThan(0);
    const ySpiked = [...y];
    ySpiked[spikeIdx] = -10;
    const a = fit(y);
    const b = fit(ySpiked);
    expect(a!.betas).toEqual(b!.betas);
    expect(a!.intercept).toBe(b!.intercept);
  });
});

describe("RM-T12: Split Conformal и байесовская P(>cash)", () => {
  const rng = mulberry32(7);
  const residuals = Array.from({ length: 200 }, () => rng() + rng() - 1);
  const rngY = mulberry32(8);
  const fresh = Array.from({ length: 2000 }, () => rngY() + rngY() - 1);
  it("покрытие [p10..p90] >= 0.78, p10 <= p50 <= p90", () => {
    const interval = computeConformalInterval(0.5, residuals, 40)!;
    expect(interval.p10).toBeLessThanOrEqual(interval.p50);
    expect(interval.p50).toBeLessThanOrEqual(interval.p90);
    const covered = fresh.filter((v) => v >= interval.p10 - 0.5 && v <= interval.p90 - 0.5).length;
    expect(covered / fresh.length).toBeGreaterThanOrEqual(0.78);
  });
  it("probUp строго монотонна по ŷ; N_eff=2 ближе к 0.5, чем N_eff=40", () => {
    const p1 = computeCalibratedProbUp(-1, residuals, 40);
    const p2 = computeCalibratedProbUp(0, residuals, 40);
    const p3 = computeCalibratedProbUp(1, residuals, 40);
    expect(p1).toBeLessThan(p2);
    expect(p2).toBeLessThan(p3);
    const near = computeCalibratedProbUp(1, residuals, 2);
    const far = computeCalibratedProbUp(1, residuals, 40);
    expect(Math.abs(near - 0.5)).toBeLessThan(Math.abs(far - 0.5));
  });
});

describe("RM-T13: пять триггеров статуса «Не знаю»", () => {
  it("insufficient_factors: < 4 активных фич", () => {
    const s = makeScenario({ n: 400, beta: 1, noise: 0.1, liveX: 1, featureCount: 2 });
    const forecast = buildMarketForecast({ ...feature(s.cols, s.y, s.axis), evaluation: evaluateMarketHorizonModel(feature(s.cols, s.y, s.axis)) });
    expect(forecast.status).toBe("abstain");
    expect(forecast.abstainReasons).toContain("insufficient_factors");
  });
  it("insufficient_oos: нет дат после 2023 года", () => {
    const s = makeScenario({ n: 460, beta: 1, noise: 0.2, liveX: 1, featureCount: 6, start: "2021-06-01" });
    const params = feature(s.cols, s.y, s.axis);
    const forecast = buildMarketForecast({ ...params, evaluation: evaluateMarketHorizonModel(params) });
    expect(forecast.status).toBe("abstain");
    expect(forecast.abstainReasons).toContain("insufficient_oos");
    expect(forecast.oosPost2022.oosCount).toBe(0);
  });
  it("oos_gate_failed: ровно эта причина (гейт не пройден, прочее вне полос)", () => {
    const s = makeScenario({ n: 800, beta: 1, offset: -1.5, noise: 0.05, liveX: -1, featureCount: 6 });
    const params = feature(s.cols, s.y, s.axis);
    const evaluation = evaluateMarketHorizonModel(params);
    expect(evaluation.oosPost2022.oosCount).toBeGreaterThanOrEqual(40);
    const forecast = buildMarketForecast({ ...params, evaluation });
    expect(forecast.status).toBe("abstain");
    expect(forecast.abstainReasons).toEqual(["oos_gate_failed"]);
  });

  // Примечание: пороги κ=0.5·se и полосы 0.08 перекрываются при симметричном пуле остатков — совместное срабатывание prob_band допустимо (проверено численно).
  it("below_cost_hurdle: ожидание не превышает издержки + κ·seOos", () => {
    const s = makeScenario({ n: 378, beta: 1, noise: 0.3, liveX: 0.05, featureCount: 6, start: "2022-08-01" });
    const params = feature(s.cols, s.y, s.axis);
    const evaluation = evaluateMarketHorizonModel(params);
    expect(evaluation.oosPost2022.gatePassed).toBe(true);
    const forecast = buildMarketForecast({ ...params, evaluation });
    expect(forecast.status).toBe("abstain");
    expect(forecast.abstainReasons).toContain("below_cost_hurdle");
    expect(Math.abs(forecast.pointExcessLog!)).toBeLessThanOrEqual(
      forecast.txCostLog + 0.5 * forecast.seOosLog!,
    );
  });
  it("prob_band: малый N_eff сжимает вероятность в нейтральную зону", () => {
    const s = makeScenario({ n: 693, beta: 1, noise: 0.3, liveX: 0.12, featureCount: 6, start: "2023-01-03", flip: true });
    const params = feature(s.cols, s.y, s.axis, "money_market", 126);
    const evaluation = evaluateMarketHorizonModel(params);
    expect(evaluation.oosPost2022.oosCount).toBeGreaterThanOrEqual(40);
    expect(evaluation.oosPost2022.gatePassed).toBe(true);
    const forecast = buildMarketForecast({ ...params, evaluation });
    expect(forecast.abstainReasons).toEqual(["prob_band"]);
    expect(Math.abs(forecast.probAboveCash! - 0.5)).toBeLessThan(0.08);
  });
});

describe("RM-T14-доп: каузальное окно annotateCausal (pCal только по s + h <= t)", () => {
  const points = Array.from({ length: 120 }, (_, i) => ({ t: i, yhat: 0.5, y: 0.5, residual: 0.1 + 0.001 * (i % 7) }));
  const annotate = (pts: typeof points) => annotateCausal(pts, HORIZON).map((p) => p.pCal);
  const corrupt = (pred: (t: number) => boolean) => points.map((p) => (pred(p.t) ? { ...p, residual: 5 } : p));
  it("порча БУДУЩИХ остатков не меняет pCal ранних точек (Δ === 0)", () => {
    const cleanCal = annotate(points);
    const dirtyCal = annotate(corrupt((t) => t >= 80));
    for (let t = 0; t < 80; t += 1) expect(dirtyCal[t]).toBe(cleanCal[t]);
    expect(dirtyCal[119]).not.toBe(cleanCal[119]); // окно реально работает
  });
  it("порча ЗАВЕРШЁННЫХ остатков меняет поздние pCal, но не ранние", () => {
    const cleanCal = annotate(points);
    const dirtyCal = annotate(corrupt((t) => t <= 30));
    for (let t = 0; t < 40; t += 1) expect(dirtyCal[t]).toBe(cleanCal[t]); // климатология
    expect(dirtyCal[100]).not.toBe(cleanCal[100]); // завершённые порченые дошли
  });
});

describe("RM-T14: инвариант 0 утечек в Walk-Forward", () => {
  it("искажение хвоста на +1000 не меняет веса и каузальные прогнозы (Δ === 0)", () => {
    const clean = makeScenario({ n: 800, beta: 1.2, noise: 0.3, liveX: 1, featureCount: 6, seed: 5 });
    const corruptTailStart = 640;
    const dirty = {
      cols: clean.cols.map((c) => colOf(c.id, c.values.map((v, i) => (i >= corruptTailStart && v !== null ? v + 1000 : v)))),
      y: clean.y.map((v, i) => (i >= corruptTailStart && v !== null ? v + 1000 : v)),
      axis: clean.axis,
    };
    const pc = feature(clean.cols, clean.y, clean.axis);
    const pd = feature(dirty.cols, dirty.y, dirty.axis);
    const trainIndices = Array.from({ length: 400 }, (_, i) => i);
    const mc = fitTimeDecayedRidge({ ...pc, trainIndices, anchorIndex: 500, alpha: 1 });
    const md = fitTimeDecayedRidge({ ...pd, trainIndices, anchorIndex: 500, alpha: 1 });
    expect(mc!.betas).toEqual(md!.betas);
    const ec = evaluateMarketHorizonModel(pc);
    const ed = evaluateMarketHorizonModel(pd);
    const earlyC = ec.points.filter((p) => p.t < corruptTailStart - HORIZON);
    const earlyD = ed.points.filter((p) => p.t < corruptTailStart - HORIZON);
    expect(earlyD).toEqual(earlyC);
  });
});

describe("RM-T15: RMLI_t и regex-замок нейтрального тона", () => {
  const BANNED = /(куп|прода|продаж|покуп|шорт|лонг|пози|сделк|инвест|рекоменд|торгуй)/i;
  const axis = dateAxis(700);
  const raw = {} as Record<RmliCoreFactorId, Array<number | null>>;
  for (const spec of RMLI_CORE10_SPECS) raw[spec.id] = axis.map((_, i) => spec.polarity * (50 + i * 0.05));
  it("rmliScore ∈ [-100, +100] и > 0 при позитивных по полярности шоках", () => {
    const score = computeMacroState(raw, axis).rmliScore;
    expect(score).not.toBeNull();
    expect(score!).toBeGreaterThan(0);
    expect(Math.abs(score!)).toBeLessThanOrEqual(100);
    expect(buildRmliFeatureColumns(raw, axis).some((c) => c.id === "ofz_inversion_hinge")).toBe(true);
  });
  it("banned-regex даёт 0 совпадений по всем русским константам", () => {
    for (const label of Object.values(RMLI_REGIME_LABELS_RU)) expect(BANNED.test(label)).toBe(false);
    for (const label of Object.values(RMLI_GATE_REASONS_RU)) expect(BANNED.test(label)).toBe(false);
  });
});

describe("RM-T16a: projectDailyAsOf maxValidAgeDays", () => {
  it("на 11-й день после последнего наблюдения → null", () => {
    const axis = dateAxis(13, "2026-01-05");
    const map = new Map<string, number>([[axis[0]!, 5]]);
    const withAge = projectDailyAsOf(map, axis, "strictly_prior_day", 10);
    expect(withAge[1]).toBe(5);
    expect(withAge[10]).toBe(5);
    expect(withAge.slice(11)).toEqual([null, null]);
    expect(projectDailyAsOf(map, axis, "strictly_prior_day")[12]).toBe(5);
  });
});

describe("P2-регрессии R2: честные счётчики и directionalHitRate=0", () => {
  function macroStateOf(dailyOnly: boolean) {
    const axis = dateAxis(300);
    const raw = {} as Record<RmliCoreFactorId, Array<number | null>>;
    for (const spec of RMLI_CORE10_SPECS) {
      raw[spec.id] = !dailyOnly && spec.frequency !== "daily" ? axis.map(() => null) : axis.map((_, i) => 10 + spec.polarity * i * 0.01);
    }
    return computeMacroState(raw, axis);
  }
  it("P2-1: 6 ежедневных факторов → 6/10, полный набор → 10/10; блоки из 6", () => {
    const partial = macroStateOf(false);
    expect(partial.totalFactors).toBe(10);
    expect(partial.activeFactors).toBe(6);
    expect(partial.totalBlocks).toBe(6);
    expect(partial.activeBlocks).toBeGreaterThanOrEqual(1);
    expect(partial.activeBlocks).toBeLessThanOrEqual(6);
    const full = macroStateOf(true);
    expect(full.activeFactors).toBe(10);
    expect(full.totalFactors).toBe(10);
    expect(full.activeBlocks).toBe(6);
    expect(full.totalBlocks).toBe(6);
  });
  it("P2-2: все знаки противоположны факту → directionalHitRate === 0, не null", () => {
    // Один WF-фолд: история (train 0..230) учит отрицательную связь, OOS (252..272) — y > 0.
    const axis = dateAxis(273);
    const x: Array<number | null> = axis.map((_, i) => i * 0.1);
    const y: Array<number | null> = axis.map((_, i) => (i < 252 ? -0.5 * i : 100));
    const cols = [0, 1, 2, 3].map((j) => colOf(RMLI_CORE10_IDS[j]!, x.map((v) => (v ?? 0) + j * 1e-6)));
    const metrics = evaluateMarketHorizonModel(feature(cols, y, axis)).oosFull;
    expect(metrics.oosCount).toBeGreaterThan(0);
    expect(metrics.directionalHitRate).toBe(0);
  });
});

describe("RM-T16a-доп: макро-фичи проходят цензуру и Z-клип", () => {
  it("стационарная трансформация + каузальный Z без NaN", () => {
    const axis = dateAxis(300);
    const raw = {} as Record<RmliCoreFactorId, Array<number | null>>;
    for (const spec of RMLI_CORE10_SPECS) raw[spec.id] = axis.map((_, i) => 10 + spec.polarity * i * 0.01);
    const allFinite = (vs: ReadonlyArray<number | null>) => vs.every((v) => v === null || Number.isFinite(v));
    const z = computeCausalRobustZ(applyStationaryTransform(raw.ofz_10y, "diff_21d", axis, true));
    expect(allFinite(z)).toBe(true);
    for (const c of buildRmliFeatureColumns(raw, axis)) expect(allFinite(c.values)).toBe(true);
  });
  it("predictRidgeWithDrivers возвращает топ-3 вклада", () => {
    const s = makeScenario({ n: 700, beta: 1.5, noise: 0.1, liveX: 1, featureCount: 6, start: "2023-01-03", seed: 3 });
    const model = fitTimeDecayedRidge({
      featureCols: s.cols, y: s.y, axisDates: s.axis,
      trainIndices: s.axis.map((_, i) => i).filter((i) => i < s.axis.length - HORIZON),
      horizonDays: HORIZON, anchorIndex: s.axis.length, alpha: 4, requiredFiniteAtIndex: s.axis.length - 1,
    });
    const pred = predictRidgeWithDrivers(model!, s.cols, s.axis.length - 1)!;
    expect(pred.drivers.length).toBe(3);
    expect(Math.abs(pred.point)).toBeGreaterThan(0);
    for (const d of pred.drivers) expect(Number.isFinite(d.contributionLog)).toBe(true);
  });
});
