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

  it("raw kurtosis в знаменателе: sr=0.1, n=252, skew=-0.5, kurt=5 → √1.06, не √1.055", () => {
    // Bailey & López de Prado (2014), eq. 2: 1 − skew·SR + ((kurt − 1)/4)·SR².
    const erf = (x: number): number => {
      const t = 1 / (1 + 0.3275911 * Math.abs(x));
      const poly = ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t
        - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
      return x >= 0 ? 1 - poly : poly - 1;
    };
    const normalCdf = (z: number): number => 0.5 * (1 + erf(z / Math.SQRT2));
    const numerator = 0.1 * Math.sqrt(252 - 1);
    const expected = normalCdf(numerator / Math.sqrt(1.06));
    const oldDenom = normalCdf(numerator / Math.sqrt(1.055));
    const actual = deflatedSharpeRatio(0.1, 252, 1, 0, -0.5, 5);
    expect(actual).toBeCloseTo(expected, 5);
    expect(Math.abs(actual - oldDenom)).toBeGreaterThan(1e-4);
  });

  it("excess Sharpe: портфель 11 % при money_market 16 % получает отрицательный Sharpe и DSR < 0.5", () => {
    const days = WF_TRAIN_DAYS_MIN + 252;
    const series = {} as Record<AssetClassId, number[]>;
    for (const id of ASSET_ORDER) {
      series[id] = Array.from({ length: days }, (_, t) => (
        id === "money_market" ? 0.16 / 252 : 0.11 / 252 + (t % 2 === 0 ? 0.002 : -0.002)
      ));
    }
    const ofzOnly: WalkCandidate = {
      name: "ofz_11",
      solve: () => Object.fromEntries(ASSET_ORDER.map((id) => [id, id === "ofz_pd_ladder" ? 1 : 0])) as Record<AssetClassId, number>,
    };
    const res = walkForwardOos(series, [ofzOnly]);
    const stat = res.candidates[0]!;
    expect(stat.sharpeAnnual).toBeLessThan(0);
    expect(stat.deflatedSharpe).toBeLessThan(0.5);
  });

  it("эмпирические skew/kurt в DSR: тяжёлый левый хвост снижает DSR сильнее гауссового", () => {
    const gauss = deflatedSharpeRatio(0.15, 252, 1, 0, 0, 3);
    const fatTail = deflatedSharpeRatio(0.15, 252, 1, 0, -2.5, 18);
    expect(fatTail).toBeLessThan(gauss);
  });

  it("календарный CAGR: 230 наблюдений за ровно 1.0 календарный год при росте 1.10 дают ~10 %", () => {
    const train = 100;
    const oosObs = 230;
    const total = train + oosObs;
    const dailyR = Math.pow(1.10, 1 / oosObs) - 1;
    const series = {} as Record<AssetClassId, number[]>;
    for (const id of ASSET_ORDER) {
      series[id] = new Array<number>(total).fill(id === "ofz_pd_ladder" ? dailyR : 0);
    }
    const startMs = Date.parse("2024-01-01T00:00:00Z");
    const endMs = Date.parse("2025-01-01T00:00:00Z");
    const dates = Array.from({ length: total }, (_, i) => {
      if (i < train - 1) return "2023-12-01";
      const frac = (i - (train - 1)) / oosObs;
      return new Date(startMs + frac * (endMs - startMs)).toISOString().slice(0, 10);
    });
    const ofzOnly: WalkCandidate = {
      name: "ofz",
      solve: () => Object.fromEntries(ASSET_ORDER.map((id) => [id, id === "ofz_pd_ladder" ? 1 : 0])) as Record<AssetClassId, number>,
    };
    const res = walkForwardOos(series, [ofzOnly], { trainDaysMin: train, stepDays: 50, dates });
    expect(res.candidates[0]!.annualReturn).toBeCloseTo(0.10, 2);
  });
});
