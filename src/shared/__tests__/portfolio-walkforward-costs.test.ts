import { describe, expect, it } from "vitest";
import { ASSET_ORDER, PLAN_V2_SHARES } from "@shared/advisor-portfolio";
import type { AssetClassId } from "@shared/advisor-types";
import {
  createMinCvarWalkCandidate,
  turnoverOf,
} from "@shared/portfolio-walkforward-candidates";
import {
  walkForwardOos,
  type WalkCandidate,
  type WalkForwardCandidateStat,
} from "@shared/portfolio-walkforward";
import type { Weights } from "@shared/portfolio-types";

const N = 252 + 63 * 4;

/** Детерминированные ряды: ОФЗ растёт, остальные — нули (равный старт для всех кандидатов). */
const buildSeries = (): Partial<Record<AssetClassId, number[]>> => {
  const series = {} as Record<AssetClassId, number[]>;
  for (const id of ASSET_ORDER) {
    series[id] = id === "ofz_pd_ladder"
      ? Array.from({ length: N }, (_, t) => 0.0005 + 0.0004 * Math.sin(t * 0.11))
      : new Array<number>(N).fill(0);
  }
  return series;
};

const staticPlan = (): WalkCandidate => ({
  name: "plan_v2",
  solve: () => Object.fromEntries(
    ASSET_ORDER.map((id) => [id, (PLAN_V2_SHARES[id] ?? 0) / 100]),
  ) as Weights,
});

const equalWeights = (): WalkCandidate => ({
  name: "ew",
  solve: () => Object.fromEntries(
    ASSET_ORDER.map((id) => [id, 1 / ASSET_ORDER.length]),
  ) as Weights,
});

const stat = (result: { candidates: WalkForwardCandidateStat[] }, name: string) => {
  const entry = result.candidates.find((candidate) => candidate.name === name);
  if (!entry) throw new Error(`candidate ${name} missing`);
  return entry;
};

describe("Батч 3 §3.5: издержки и Min-CVaR в OOS walk-forward", () => {
  it("rebalanceCostBps: 0 → costBps 0 и метрики без списаний", () => {
    const series = buildSeries();
    const candidates = [staticPlan(), equalWeights()];
    const free = walkForwardOos(series, candidates, { rebalanceCostBps: 0 });
    for (const name of ["plan_v2", "ew"]) {
      expect(stat(free, name).costBps).toBe(0);
      expect(stat(free, name).annualReturn).toBeGreaterThan(0);
    }
  });

  it("Min-CVaR с высоким оборотом платит издержки: CAGR при 20 б.п. строго ниже, чем при 0", () => {
    // Осциллирующие ряды заставляют Min-CVaR перестраиваться на каждом шаге.
    const series = {} as Record<AssetClassId, number[]>;
    for (const [j, id] of ASSET_ORDER.entries()) {
      series[id] = Array.from({ length: N }, (_, t) => (
        0.0004 + 0.0025 * Math.sin((t + 1) * (j + 1) * 0.37)
      ));
    }
    const candidate = createMinCvarWalkCandidate({ name: "min_cvar", rTarget: 0.09, dMax: 1.5 });
    const free = walkForwardOos(series, [candidate], { rebalanceCostBps: 0 });
    const costly = walkForwardOos(series, [candidate], { rebalanceCostBps: 20 });
    const freeStat = stat(free, "min_cvar");
    const costlyStat = stat(costly, "min_cvar");
    expect(freeStat.annualTurnover).toBeGreaterThan(0);
    expect(costlyStat.annualReturn).toBeLessThan(freeStat.annualReturn);
    expect(costlyStat.costBps).toBe(20);
    expect(freeStat.costBps).toBe(0);
  });

  it("createMinCvarWalkCandidate проходит полный OOS: конечные метрики, no look-ahead", () => {
    const result = walkForwardOos(buildSeries(), [
      createMinCvarWalkCandidate({ name: "min_cvar", rTarget: 0, dMax: 1.5 }),
      equalWeights(),
    ], { rebalanceCostBps: 10 });
    const minCvar = stat(result, "min_cvar");
    expect(result.steps).toBe(4);
    expect(Number.isFinite(minCvar.annualReturn)).toBe(true);
    expect(Number.isFinite(minCvar.sharpeAnnual)).toBe(true);
    expect(Number.isFinite(minCvar.deflatedSharpe)).toBe(true);
    expect(Number.isFinite(minCvar.annualTurnover)).toBe(true);
    expect(minCvar.oosObservations).toBe(63 * 4);
  });

  it("P0-регрессия: дрейф накапливается внутри шага — turnover следующего ребаланса = 0.10", () => {
    // Статические [0.5, 0.5, 0…]; первый OOS-день +50 % по money_market:
    // дрейф → [0.60, 0.40]; остальные дни 0. До фикса drifted затирался от
    // исходного w каждый день → turnover был 0 вместо 0.10.
    const train = 5;
    const step = 2;
    const total = train + step * 2; // 9 наблюдений, 2 шага ребалансировки
    const series = {} as Record<AssetClassId, number[]>;
    for (const id of ASSET_ORDER) series[id] = new Array<number>(total).fill(0);
    series.money_market![train] = 0.5;
    const candidate: WalkCandidate = {
      name: "static_half",
      solve: () => Object.fromEntries(
        ASSET_ORDER.map((id, i) => [id, i <= 1 ? 0.5 : 0]),
      ) as Weights,
    };
    const result = walkForwardOos(series, [candidate], {
      trainDaysMin: train, stepDays: step, rebalanceCostBps: 20,
    });
    const s = result.candidates[0]!;
    const years = (result.totalDays - train) / 252;
    expect(s.annualTurnover * years).toBeCloseTo(0.10, 8);
  });

  it("turnoverOf: полуоборот |w_new − w_old|/2", () => {
    const a = Object.fromEntries(ASSET_ORDER.map((id) => [id, 0])) as Weights;
    const b = Object.fromEntries(ASSET_ORDER.map((id) => [id, id === "money_market" ? 1 : 0])) as Weights;
    expect(turnoverOf(b, a)).toBe(0.5);
  });
});
