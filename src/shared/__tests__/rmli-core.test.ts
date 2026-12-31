import { describe, expect, it } from "vitest";
import {
  RMLI_CORE10_SPECS,
  RMLI_DISCLAIMER_RU,
  type VintageObservation,
} from "../rmli-types";
import {
  applyStationaryTransform,
  computeCausalRobustZ,
  projectVintageAsOf,
} from "../rmli-transforms";
import { computeForwardExcessTargets } from "../rmli-targets";
import {
  applyBhFdr,
  applyByFdr,
  buildPurgedWalkForwardSplits,
  computeHacRegressionStat,
  mulberry32,
  normalCdf,
  normalTwoSidedP,
  stationaryBlockPermutationPValue,
} from "../rmli-stats";
import { computeBigMoveProbability } from "../gli-factors";

const AXIS_T1 = ["2026-11-28", "2026-11-30", "2026-12-28"];

function vintage(
  obsDate: string,
  availableAt: string,
  revisionSeq: number,
  value: number,
): VintageObservation {
  return {
    seriesId: "m2x_yoy",
    obsDate,
    pubDate: availableAt.slice(0, 10),
    availableAt,
    revisionSeq,
    value,
    source: "test_seed",
  };
}

describe("RM-T1: Point-in-Time ревизии projectVintageAsOf", () => {
  const obs = [
    vintage("2026-09-30", "2026-10-30T10:00:00+03:00", 0, 10.2),
    vintage("2026-10-31", "2026-11-29T18:00:00+03:00", 0, 9.8),
    vintage("2026-10-31", "2026-12-28T18:00:00+03:00", 1, 9.6),
  ];
  it("strictly_prior_day: ревизия дня публикации ещё не видна (правило §2.2: availDay < d)", () => {
    // Эталон ТЗ RM-T1 ([…, 9.6]) в этом режиме противоречил его же определению
    // (availableAt.slice(0,10) < d); согласовано: 9.6 видна только с close_same_day.
    const result = projectVintageAsOf(obs, AXIS_T1, 60, "strictly_prior_day");
    expect(result).toEqual([10.2, 9.8, 9.8]);
  });
  it("close_same_day: ревизия доступна в день публикации до 18:50 MSK", () => {
    const result = projectVintageAsOf(obs, AXIS_T1, 60, "close_same_day");
    expect(result).toEqual([10.2, 9.8, 9.6]);
  });
});

describe("RM-T2: истечение maxValidAgeDays без forward-fill", () => {
  const obs = [vintage("2025-12-31", "2026-01-15", 0, 7.4)];
  it("36 дн. → значение, 54 дн. → null", () => {
    const result = projectVintageAsOf(obs, ["2026-02-20", "2026-03-10"], 45, "strictly_prior_day");
    expect(result).toEqual([7.4, null]);
  });
});

describe("RM-T3: робастный MAD Z-score", () => {
  const raw: number[] = [];
  for (let i = 0; i < 150; i += 1) raw.push(i % 3 - 1);
  raw[80] = 100;
  const z = computeCausalRobustZ(raw, 150, 60);
  it("шок +100 клипуется в +3.5", () => {
    expect(z[80]).toBeCloseTo(3.5, 6);
  });
  it("после шока обычный +1 сохраняет Z > 0.6 (MAD не ослеп)", () => {
    const after = z[128]!; // 128 % 3 === 2 → значение +1
    expect(after).toBeGreaterThan(0.6);
    expect(Number.isFinite(after)).toBe(true);
  });
  it("плато из нулей → строго 0 без NaN/Infinity", () => {
    const plateau = computeCausalRobustZ(new Array<number>(150).fill(0), 150, 60);
    for (let t = 60; t < 150; t += 1) {
      expect(plateau[t]).toBe(0);
    }
  });
  it("IQR-fallback: MAD=0 (>50% на медиане) → Z без повторной нормировки 1.4826 (P2 ревью R1)", () => {
    // 70×0 + 28×1 + 28×2 = 126 наблюдений: медиана 0, MAD 0, IQR 1 → σ-эквивалент 1/1.349;
    // корректный Z(2) = 2 / (1/1.349) = 2.698; дефект давал 2/(1.4826·1/1.349) ≈ 1.819.
    const window: number[] = [
      ...new Array<number>(70).fill(0),
      ...new Array<number>(28).fill(1),
      ...new Array<number>(28).fill(2),
    ];
    const zIqr = computeCausalRobustZ(window, 126, 126);
    expect(zIqr[125]).toBeCloseTo(2.698, 2);
  });
});

describe("RM-T4: форвардные лог-избыточные доходности", () => {
  const N = 42;
  const H = 21;
  const axisDates = Array.from({ length: N }, (_, i) => {
    const ms = Date.parse("2026-01-01T00:00:00Z") + i * 86_400_000;
    return new Date(ms).toISOString().slice(0, 10);
  });
  const step = (v0: number, v1: number): Array<number | null> =>
    Array.from({ length: N }, (_, i) => (i < H ? v0 : v1));
  const input = {
    axisDates,
    cashTr: step(100, 101.5),
    mcftr: step(100, 105),
    ofzTr: step(100, 101),
    ofzTrSource: "RUGBITR3Y" as const,
    cnyRub: step(12, 12),
    goldRub: step(8000, 8000),
    corpTr: step(100, 102),
    ofz3yTr: step(100, 101.2),
    spotMoneyRatePct: step(16, 16),
  };
  const { targets, diagnostics } = computeForwardExcessTargets(input, H);
  it("proxyUsed отражает фактически переданный источник ofzTr", () => {
    expect(diagnostics.proxyUsed).toBe("RUGBITR3Y");
    const withRgbitr = computeForwardExcessTargets({ ...input, ofzTrSource: "RGBITR" }, H);
    expect(withRgbitr.diagnostics.proxyUsed).toBe("RGBITR");
  });
  it("imoex_tr = ln(1.05) − ln(1.015) ≈ +0.03390", () => {
    expect(targets.imoex_tr![0]).toBeCloseTo(Math.log(1.05) - Math.log(1.015), 5);
  });
  it("corp_credit = ln(1.02) − ln(1.012) ≈ +0.00787", () => {
    expect(targets.corp_credit![0]).toBeCloseTo(Math.log(1.02) - Math.log(1.012), 5);
  });
  it("на последних 21 датах все таргеты === null", () => {
    for (const market of Object.keys(targets)) {
      for (let t = N - H; t < N; t += 1) {
        expect(targets[market]![t]).toBeNull();
      }
    }
  });
});

describe("RM-T5: Purged Walk-Forward", () => {
  const folds = buildPurgedWalkForwardSplits({
    totalObs: 600,
    horizonDays: 126,
    minTrainObs: 252,
    stepObs: 63,
  });
  it("в каждом фолде train + 126 <= test и purgedCount === 126", () => {
    expect(folds.length).toBeGreaterThan(0);
    for (const fold of folds) {
      expect(Math.max(...fold.trainIndices) + 126).toBeLessThanOrEqual(Math.min(...fold.testIndices));
      expect(fold.purgedCount).toBe(126);
    }
  });
});

describe("RM-T6: HAC + блочный бутстрэп против перекрывающегося шума", () => {
  const rng = mulberry32(42);
  const N = 500;
  const H = 63;
  const xRaw: Array<number | null> = [];
  const prices: number[] = [];
  let px = 100;
  let pp = 100;
  for (let i = 0; i < N; i += 1) {
    px *= 1 + (rng() - 0.5) * 0.02;
    pp *= 1 + (rng() - 0.5) * 0.02;
    xRaw.push(px);
    prices.push(pp);
  }
  const yRaw: Array<number | null> = xRaw.map((_, t) =>
    t + H < N ? Math.log(prices[t + H]! / prices[t]!) : null,
  );
  const stat = computeHacRegressionStat(xRaw, yRaw, H);
  it("effectiveN < 25 при N = 500", () => {
    expect(stat).not.toBeNull();
    expect(stat!.effectiveN).toBeLessThan(25);
  });
  it("blockPermPValue > 0.10 и после BY-FDR passesFdr10 === false", () => {
    const p = stationaryBlockPermutationPValue(xRaw, yRaw, H, 400, 42);
    expect(p).not.toBeNull();
    expect(p!).toBeGreaterThan(0.1);
    const by = applyByFdr([p]);
    expect(by[0]!).toBeGreaterThan(0.1);
  });
  it("BH-FDR шаг-вверх монотонен по отсортированным p", () => {
    const q = applyBhFdr([0.01, 0.04, 0.03, null]);
    expect(q[0]).toBeCloseTo(0.03, 6);
    expect(q[1]).toBeCloseTo(0.04, 6);
    expect(q[2]).toBeCloseTo(0.04, 6);
    expect(q[3]).toBeNull();
  });
});

describe("RM-T7: regex-замок нейтрального тона", () => {
  const BANNED = /\b(покупай|покупать|продавай|продавать|шортить|входить|фиксировать|рекомендаци[яи]\s+к)\b/i;
  it("дисклеймер и labelRu без торговых глаголов", () => {
    expect(BANNED.test(RMLI_DISCLAIMER_RU)).toBe(false);
    for (const spec of RMLI_CORE10_SPECS) {
      expect(BANNED.test(spec.labelRu)).toBe(false);
    }
  });
});

describe("R1A вспомогательные: трансформации и цензура 2022", () => {
  it("diff_21d и log_ret_21d требуют оба конечных значения", () => {
    const values: Array<number | null> = [null, ...new Array<number>(24).fill(2)];
    const axis = values.map((_, i) => `2026-01-${String(1 + (i % 28)).padStart(2, "0")}`);
    expect(applyStationaryTransform(values, "diff_21d", axis)[0]).toBeNull();
    expect(applyStationaryTransform(values, "diff_21d", axis)[23]).toBeCloseTo(0, 10);
    expect(applyStationaryTransform(values, "log_ret_21d", axis)[23]).toBeCloseTo(0, 10);
  });
  it("цензура 2022-02-21..2022-05-31 маскирует признак в null", () => {
    const axis = ["2022-02-18", "2022-03-01", "2022-06-01"];
    const out = applyStationaryTransform([1, 1, 1], "level", axis, true);
    expect(out).toEqual([1, null, 1]);
  });
});

// RM-T41: точный нормальный хвост (A&S 7.1.26) в normalCdf / normalTwoSidedP.
describe("RM-T41: normalCdf / normalTwoSidedP (A&S 7.1.26)", () => {
  it("точечные значения ±1e-4", () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 4);
    expect(normalCdf(1.5)).toBeCloseTo(0.9332, 4);
    expect(normalCdf(-1.5)).toBeCloseTo(0.0668, 4);
    expect(normalCdf(-1.96)).toBeCloseTo(0.0250, 4);
    expect(normalTwoSidedP(1.5)).toBeCloseTo(0.1336, 4);
    expect(normalTwoSidedP(1.96)).toBeCloseTo(0.0500, 4);
    expect(normalTwoSidedP(2.576)).toBeCloseTo(0.0100, 4);
    expect(normalTwoSidedP(3.0)).toBeCloseTo(0.0027, 4);
  });

  it("симметрия normalCdf(−z) + normalCdf(z) = 1; края", () => {
    for (const z of [0.5, 1.5, 2.576, 3.5]) {
      expect(normalCdf(-z) + normalCdf(z)).toBeCloseTo(1, 12);
    }
    expect(normalTwoSidedP(0)).toBeCloseTo(1, 8);
    expect(normalTwoSidedP(8)).toBeLessThan(1e-14);
    expect(Number.isNaN(normalCdf(Number.NaN))).toBe(true);
  });

  it("big-move вероятность GLI не меняется: v1=v5=v20, h=5 → 0.1336", () => {
    expect(computeBigMoveProbability(0.2, 0.2, 5)).toBeCloseTo(0.1336, 4);
  });
});
