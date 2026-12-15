import { describe, expect, it } from "vitest";
import { ASSET_ORDER } from "@shared/advisor-order";
import {
  MU_SNAPSHOT_AS_OF,
  isMuSnapshotStale,
  muSnapshotAgeDays,
} from "@shared/portfolio-mu";
import { perturbedSigmaFrom } from "@shared/portfolio-gate-inputs";
import { covarianceFromCorrelation, isPositiveDefinite } from "@shared/portfolio-matrix";
import { embedMarketSigma, extractMarketSigma } from "@shared/portfolio-presets";
import { computeBootstrapWeightBands } from "@shared/portfolio-optimizer";

describe("Батч 2 §2B.4: PSD pertурбация G7", () => {
  it("наивный сдвиг ρ + 0.20 даёт не-PD, а perturbedSigmaFrom возвращает PSD 6×6", () => {
    const size = 7;
    const corr: number[][] = Array.from({ length: size }, (_, i) => (
      Array.from({ length: size }, (_, j): number => (i === j ? 1 : 0))
    ));
    // 3×3 блок: ρ12=-0.4, ρ13=ρ23=0.45 — PD до сдвига, ρ+0.2 ломает PD.
    corr[0]![1] = -0.4; corr[1]![0] = -0.4;
    corr[0]![2] = 0.45; corr[2]![0] = 0.45;
    corr[1]![2] = 0.45; corr[2]![1] = 0.45;
    const vols = [0.06, 0.1, 0.12, 0.2, 0.23, 0.24, 0];
    const sigma = covarianceFromCorrelation(corr, vols);
    const perturbed = perturbedSigmaFrom(sigma);
    expect(perturbed[6]?.every((value) => value === 0)).toBe(true);
    const market = extractMarketSigma(perturbed);
    expect(isPositiveDefinite(market)).toBe(true);
    // Наивный сдвиг (без PSD-проекции) на том же 3×3 блоке — не PD.
    const naiveCorr = corr.map((row) => [...row]);
    naiveCorr[0]![1] = -0.2; naiveCorr[1]![0] = -0.2;
    naiveCorr[0]![2] = 0.65; naiveCorr[2]![0] = 0.65;
    naiveCorr[1]![2] = 0.65; naiveCorr[2]![1] = 0.65;
    expect(isPositiveDefinite(extractMarketSigma(covarianceFromCorrelation(naiveCorr, vols)))).toBe(false);
  });

  it("входная 7×7 матрица с нулевой строкой вкладов обрабатывается", () => {
    const tiny = ASSET_ORDER.map((_, i) => ASSET_ORDER.map((_, j) => (i === j ? 0.04 : 0.005)));
    const sigma = embedMarketSigma(extractMarketSigma(tiny));
    expect(isPositiveDefinite(extractMarketSigma(perturbedSigmaFrom(sigma)))).toBe(true);
  });
});

describe("Батч 2 §2B.4: block bootstrap и свежесть μ-снимка", () => {
  it("stationary block bootstrap детерминирован по seed", () => {
    const rows = Array.from({ length: 120 }, (_, t) => ASSET_ORDER.map(
      (_, j) => 0.0005 * Math.sin((t + 1) * (j + 1) * 0.17) + 0.002 * (j + 1) / 7,
    ));
    const a = computeBootstrapWeightBands("ERC", rows, { seed: 7, samples: 10 });
    const b = computeBootstrapWeightBands("ERC", rows, { seed: 7, samples: 10 });
    expect(b).toEqual(a);
    for (const id of ASSET_ORDER) {
      expect(a.bandLow[id]).toBeLessThanOrEqual(a.bandHigh[id] + 1e-12);
    }
  });

  it("isMuSnapshotStale: 2026-12-03 → 2027-01-15 = 43 дня → stale", () => {
    expect(MU_SNAPSHOT_AS_OF).toBe("2026-12-03");
    expect(muSnapshotAgeDays("2026-12-03", "2027-01-15")).toBe(43);
    expect(isMuSnapshotStale("2026-12-03", "2027-01-15")).toBe(true);
    expect(isMuSnapshotStale("2026-12-03", "2026-12-20")).toBe(false);
  });
});
