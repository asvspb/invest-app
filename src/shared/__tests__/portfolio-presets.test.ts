import { describe, expect, it } from "vitest";
import { ASSET_ORDER } from "@shared/advisor-portfolio";
import { isPositiveDefinite, symmetrize } from "@shared/portfolio-matrix";
import {
  ASSET_PARAMS,
  BOOTSTRAP_EPISODE_ID,
  CLASS_CORRELATIONS,
  HISTORICAL_EPISODES,
  PROXY_DISCOUNTS,
  SHOCK_SCENARIOS,
  WEIGHT_BOUNDS,
  parseReturnSeries,
} from "@shared/portfolio-presets";

describe("portfolio-presets: real historical snapshot", () => {
  it("keeps three explicitly dated real episodes", () => {
    expect(HISTORICAL_EPISODES.map((e) => e.id)).toEqual(["2022", "2008", "2014"]);
    const byId = Object.fromEntries(HISTORICAL_EPISODES.map((e) => [e.id, e]));
    expect(byId["2022"]?.aggregation).toBe("daily");
    expect(byId["2022"]?.observations).toBe(211);
    expect(byId["2022"]?.startDate).toBe("2021-12-01");
    expect(byId["2022"]?.endDate).toBe("2022-10-31");
    expect(byId["2008"]?.observations).toBe(36);
    expect(byId["2014"]?.observations).toBe(27);
    for (const episode of HISTORICAL_EPISODES) {
      expect(episode.snapshotDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(episode.proxyTickersRu.length).toBeGreaterThan(10);
    }
    expect(BOOTSTRAP_EPISODE_ID).toBe("2022");
  });

  it("exposes finite per-class return series aligned to observations", () => {
    for (const episode of HISTORICAL_EPISODES) {
      for (const id of ASSET_ORDER) {
        const series = episode.returns[id];
        expect(series).toHaveLength(episode.observations);
        expect(series.every((value) => Number.isFinite(value))).toBe(true);
      }
    }
  });

  it("preserves the recorded 2022 OFZ crash day (≈ −13.8 %)", () => {
    const ofz = HISTORICAL_EPISODES[0]?.returns.ofz_pd_ladder ?? [];
    expect(Math.min(...ofz)).toBeCloseTo(-0.13796, 5);
  });

  it("decodes the packed ×1e5 representation", () => {
    expect(parseReturnSeries("0,20,-13800")).toEqual([0, 0.0002, -0.138]);
  });
});

describe("portfolio-presets: calibrated parameters", () => {
  it("provides positive volatility and non-negative duration for every class", () => {
    for (const id of ASSET_ORDER) {
      expect(ASSET_PARAMS[id].annualVol).toBeGreaterThan(0);
      expect(ASSET_PARAMS[id].durationYears).toBeGreaterThanOrEqual(0);
      expect(ASSET_PARAMS[id].convexity).toBeGreaterThanOrEqual(0);
      expect(ASSET_PARAMS[id].muNet).toBeLessThanOrEqual(ASSET_PARAMS[id].muGross);
    }
  });

  it("uses a symmetric positive-definite correlation matrix", () => {
    expect(CLASS_CORRELATIONS).toHaveLength(ASSET_ORDER.length);
    for (let i = 0; i < CLASS_CORRELATIONS.length; i += 1) {
      expect(CLASS_CORRELATIONS[i]?.[i]).toBe(1);
      for (let j = 0; j < CLASS_CORRELATIONS.length; j += 1) {
        expect(CLASS_CORRELATIONS[i]?.[j]).toBeCloseTo(CLASS_CORRELATIONS[j]?.[i] ?? 0, 12);
      }
    }
    expect(isPositiveDefinite(symmetrize(CLASS_CORRELATIONS))).toBe(true);
  });

  it("declares three proxy discounts, seven shocks and sane bounds", () => {
    expect([...PROXY_DISCOUNTS]).toEqual([0, 0.2, 0.35]);
    expect(SHOCK_SCENARIOS).toHaveLength(7);
    for (const id of ASSET_ORDER) {
      expect(WEIGHT_BOUNDS[id].low).toBeGreaterThanOrEqual(0);
      expect(WEIGHT_BOUNDS[id].high).toBeGreaterThanOrEqual(WEIGHT_BOUNDS[id].low);
    }
  });
});
