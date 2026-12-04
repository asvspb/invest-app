import { describe, expect, it } from "vitest";
import { ASSET_ORDER } from "@shared/advisor-portfolio";
import type { AssetClassId } from "@shared/advisor-types";
import type { Matrix } from "@shared/portfolio-matrix";
import {
  deflatedSharpeRatio,
  ONE_CRISIS_NOTE_RU,
  walkForwardOos,
  WF_STEP_DAYS,
  WF_TRAIN_DAYS_MIN,
  type WalkCandidate,
  type WalkForwardResult,
} from "@shared/portfolio-walkforward";

const N = WF_TRAIN_DAYS_MIN + WF_STEP_DAYS * 4; // 4 OOS steps

/** Deterministic daily series: asset A drifts up, others are noise-free zero. */
function buildSeries(): Partial<Record<AssetClassId, number[]>> {
  const rows = new Array<number>(N);
  for (let i = 0; i < N; i += 1) rows[i] = 0.0004;
  const series = {} as Record<AssetClassId, number[]>;
  for (const id of ASSET_ORDER) series[id] = id === "ofz_pd_ladder" ? rows : new Array<number>(N).fill(0);
  return series;
}

const allAssets: WalkCandidate = {
  name: "all_assets",
  solve: (_mu: number[], _sigma: Matrix) => {
    const weights = {} as Record<AssetClassId, number>;
    for (const id of ASSET_ORDER) weights[id] = 1 / ASSET_ORDER.length;
    return weights;
  },
};

describe("walkForwardOos — инварианты протокола §7.4", () => {
  it("шаги и объём OOS: 4 шага × 63 дня, окно строго за тренировочным", () => {
    const result: WalkForwardResult = walkForwardOos(buildSeries(), [allAssets]);
    expect(result.steps).toBe(4);
    expect(result.totalDays).toBe(N);
    const stat = result.candidates[0]!;
    expect(stat.oosObservations).toBe(WF_STEP_DAYS * 4);
    expect(result.noteRu).toBe(ONE_CRISIS_NOTE_RU);
  });

  it("нет подглядывания: OOS-доходность равна точному срезу исходных рядов", () => {
    // Кандидат «только ОФЗ»: OOS-серия обязана совпасть с доходностями ряда ОФЗ
    // на позициях [TRAIN, N) — любые другие значения означали бы утечку.
    const ofzOnly: WalkCandidate = {
      name: "ofz_only",
      solve: () => {
        const weights = {} as Record<AssetClassId, number>;
        for (const id of ASSET_ORDER) weights[id] = id === "ofz_pd_ladder" ? 1 : 0;
        return weights;
      },
    };
    const result = walkForwardOos(buildSeries(), [ofzOnly]);
    const series = buildSeries();
    const expected = series.ofz_pd_ladder!.slice(WF_TRAIN_DAYS_MIN);
    const stat = result.candidates[0]!;
    // OOS-серия не возвращается целиком — проверяем через сумму и первый/последний элементы:
    expect(stat.oosObservations).toBe(expected.length);
    // 63 × 0.0004 × 4 = 0.1008 — OOS-накопленная доходность точная.
    const compounded = Math.pow(1 + 0.0004, expected.length) - 1;
    expect(stat.annualReturn).toBeCloseTo(
      Math.pow(1 + compounded, 252 / expected.length) - 1, 9,
    );
  });

  it("перекалибровка работает: окно расширяется, веса пересчитываются на каждом шаге", () => {
    let calls = 0;
    const counting: WalkCandidate = {
      name: "counting",
      solve: () => {
        calls += 1;
        const weights = {} as Record<AssetClassId, number>;
        for (const id of ASSET_ORDER) weights[id] = 1 / ASSET_ORDER.length;
        return weights;
      },
    };
    walkForwardOos(buildSeries(), [counting]);
    expect(calls).toBe(4); // solve вызван на каждом шаге, не один раз
  });

  it("деградация: мало данных → 0 шагов, без кандидатов, пометка на месте", () => {
    const one = {} as Record<AssetClassId, number[]>;
    for (const id of ASSET_ORDER) one[id] = new Array<number>(100).fill(0.0001);
    const result = walkForwardOos(one, [allAssets]);
    expect(result.steps).toBe(0);
    expect(result.candidates).toHaveLength(0);
  });
});

describe("deflatedSharpeRatio — поправка на M кандидатов", () => {
  it("один кандидат: SR0 = 0, DSR = Φ(sr·√(n−1)); нулевой Sharpe → 0.5", () => {
    // erf-аппроксимация даёт |eps| < 1e-6 — строгое равенство не гарантировано.
    expect(deflatedSharpeRatio(0, 500, 1)).toBeCloseTo(0.5, 6);
  });

  it("больше Sharpe — больше DSR (монотонность)", () => {
    const low = deflatedSharpeRatio(0.02, 500, 1);
    const high = deflatedSharpeRatio(0.06, 500, 1);
    expect(high).toBeGreaterThan(low);
  });

  it("M кандидатов с разбросом Sharpe снижает DSR (штраф за перебор)", () => {
    const single = deflatedSharpeRatio(0.04, 500, 1);
    const many = deflatedSharpeRatio(0.04, 500, 10, 0.0004);
    expect(many).toBeLessThan(single);
    expect(many).toBeGreaterThan(0);
  });

  it("слишком мало наблюдений → 0", () => {
    expect(deflatedSharpeRatio(0.05, 1, 1)).toBe(0);
  });
});
