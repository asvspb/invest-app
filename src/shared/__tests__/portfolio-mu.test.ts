import { describe, expect, it } from "vitest";
import { ASSET_ORDER } from "@shared/advisor-portfolio";
import { ASSET_PARAMS } from "@shared/portfolio-presets";
import {
  DEFAULT_MU_INPUTS,
  averageShortRate,
  buildExpectedReturns,
  forwardAverage,
  riskFreeForwardNet,
  type MuModelInputs,
} from "@shared/portfolio-mu";
import { effectiveCorporateMu, effectiveOfzLadderMu } from "@shared/portfolio-bond-mu";

const build = (overrides: Partial<MuModelInputs> = {}) => buildExpectedReturns({
  ...DEFAULT_MU_INPUTS,
  ...overrides,
});

describe("portfolio-mu: §6.1 short-rate average", () => {
  it("starts at the spot rate when H → 0 and converges to terminal as H grows", () => {
    const nearZero = averageShortRate({ ...DEFAULT_MU_INPUTS, horizonYears: 0.01 });
    expect(nearZero).toBeCloseTo(DEFAULT_MU_INPUTS.spotKeyRate, 3);
    const growing = [1, 3, 5, 20].map((H) => averageShortRate({ ...DEFAULT_MU_INPUTS, horizonYears: H }));
    for (let i = 1; i < growing.length; i += 1) {
      expect(growing[i]!).toBeLessThan(growing[i - 1]!);
    }
    expect(growing.at(-1)!).toBeGreaterThan(DEFAULT_MU_INPUTS.terminalKeyRate);
    expect(growing.at(-1)!).toBeLessThan(DEFAULT_MU_INPUTS.terminalKeyRate + 0.01);
  });

  it("averages the decayed path over an arbitrary window", () => {
    const single = forwardAverage(0.14, 0.08, 2, 0, 0);
    expect(single).toBeCloseTo(0.14, 10);
    const whole = forwardAverage(0.14, 0.08, 2, 0, 4);
    expect(whole).toBeCloseTo(averageShortRate(DEFAULT_MU_INPUTS), 10);
    const later = forwardAverage(0.14, 0.08, 2, 1, 4);
    expect(later).toBeLessThan(whole);
  });
});

describe("portfolio-mu: class formulas", () => {
  it("matches the §6.1 formulas exactly", () => {
    const mu = build();
    const curve = {
      spot: DEFAULT_MU_INPUTS.spotKeyRate,
      terminal: DEFAULT_MU_INPUTS.terminalKeyRate,
      halfLifeYears: DEFAULT_MU_INPUTS.rateHalfLifeYears,
    };
    expect(mu.money_market.muGross).toBeCloseTo(averageShortRate(DEFAULT_MU_INPUTS), 12);
    expect(mu.ofz_pd_ladder.muGross).toBeCloseTo(
      effectiveOfzLadderMu(DEFAULT_MU_INPUTS.ytmOfzLadder, DEFAULT_MU_INPUTS.horizonYears, curve),
      12,
    );
    expect(mu.corporate_bonds.muGross).toBeCloseTo(
      effectiveCorporateMu(
        DEFAULT_MU_INPUTS.ytmCorpAa,
        DEFAULT_MU_INPUTS.corpPdAnnual * 0.6,
        DEFAULT_MU_INPUTS.horizonYears,
        curve,
      ),
      12,
    );
    const drift = (1 + DEFAULT_MU_INPUTS.piRub) / (1 + DEFAULT_MU_INPUTS.piUsd) - 1;
    expect(mu.replacement_bonds.muGross).toBeCloseTo(
      DEFAULT_MU_INPUTS.ytmReplacementUsd + drift
        - DEFAULT_MU_INPUTS.replacementPdAnnual * 0.6 - DEFAULT_MU_INPUTS.cInfra,
      12,
    );
    expect(mu.gold.muGross).toBeCloseTo(
      (1 + DEFAULT_MU_INPUTS.goldRealReturn) * (1 + DEFAULT_MU_INPUTS.piUsd) * (1 + drift)
        - 1 - DEFAULT_MU_INPUTS.goldTer,
      12,
    );
  });

  it("keeps equities above the money-market rate (no negative ERP)", () => {
    for (const horizonYears of [1, 2, 4, 5, 10, 20]) {
      const mu = build({ horizonYears });
      expect(mu.index_equities.muGross).toBeGreaterThan(mu.money_market.muGross);
      expect(mu.index_equities.muGross).toBeGreaterThanOrEqual(
        DEFAULT_MU_INPUTS.piRub + 0.02 - 1e-12,
      );
    }
  });

  it("moves replacement bonds with π_RU and against c_infra", () => {
    const base = build().replacement_bonds.muGross;
    expect(build({ piRub: 0.10 }).replacement_bonds.muGross).toBeGreaterThan(base);
    expect(build({ piRub: 0.04 }).replacement_bonds.muGross).toBeLessThan(base);
    expect(build({ cInfra: 0.02 }).replacement_bonds.muGross).toBeLessThan(base);
  });

  it("moves gold with π_RU, real return and TER", () => {
    const base = build().gold.muGross;
    expect(build({ piRub: 0.10 }).gold.muGross).toBeGreaterThan(base);
    expect(build({ goldRealReturn: 0.02 }).gold.muGross).toBeGreaterThan(base);
    expect(build({ goldTer: 0.02 }).gold.muGross).toBeLessThan(base);
  });

  it("reinvests deposits through the G-curve after the first year", () => {
    expect(build({ horizonYears: 1 }).bank_deposits.muGross).toBe(DEFAULT_MU_INPUTS.depositApr1Y);
    expect(build({ horizonYears: 0.5 }).bank_deposits.muGross).toBe(DEFAULT_MU_INPUTS.depositApr1Y);
    const horizon = 4;
    const later = forwardAverage(
      DEFAULT_MU_INPUTS.spotKeyRate,
      DEFAULT_MU_INPUTS.terminalKeyRate,
      DEFAULT_MU_INPUTS.rateHalfLifeYears,
      1,
      horizon,
    );
    expect(build({ horizonYears: horizon }).bank_deposits.muGross).toBeCloseTo(
      (DEFAULT_MU_INPUTS.depositApr1Y + (horizon - 1) * later) / horizon,
      12,
    );
    expect(build({ horizonYears: 10 }).bank_deposits.muGross).toBeLessThan(
      build({ horizonYears: 1 }).bank_deposits.muGross,
    );
  });
});

describe("portfolio-mu: contracts", () => {
  it("applies the uniform tax rate and tags provenance", () => {
    const mu = build();
    for (const id of ASSET_ORDER) {
      expect(mu[id].muNet).toBeCloseTo(mu[id].muGross * (1 - DEFAULT_MU_INPUTS.taxRate), 12);
      expect(mu[id].formulaRu.length).toBeGreaterThan(0);
    }
    expect(mu.ofz_pd_ladder.provenance).toBe("model");
    expect(mu.money_market.provenance).toBe("model");
    expect(mu.corporate_bonds.provenance).toBe("model");
  });

  it("feeds ASSET_PARAMS from the same model (single source of truth)", () => {
    const mu = build({ horizonYears: DEFAULT_MU_INPUTS.horizonYears });
    for (const id of ASSET_ORDER) {
      expect(ASSET_PARAMS[id].muGross).toBeCloseTo(mu[id].muGross, 12);
      expect(ASSET_PARAMS[id].muNet).toBeCloseTo(mu[id].muNet, 12);
    }
  });

  it("no longer holds ФДМ flat at the spot key rate for a multi-year horizon", () => {
    expect(ASSET_PARAMS.money_market.muGross).toBeLessThan(DEFAULT_MU_INPUTS.spotKeyRate);
    expect(ASSET_PARAMS.money_market.muGross).toBeGreaterThan(DEFAULT_MU_INPUTS.terminalKeyRate);
  });

  it("riskFreeForwardNet computes forward net rate on [1, H] and handles H=1", () => {
    expect(riskFreeForwardNet(DEFAULT_MU_INPUTS)).toBeCloseTo(0.09255, 4);
    expect(riskFreeForwardNet({ ...DEFAULT_MU_INPUTS, spotKeyRate: 0.21 })).toBeCloseTo(0.11932, 4);
    const atOne = riskFreeForwardNet({ ...DEFAULT_MU_INPUTS, horizonYears: 1 });
    expect(atOne).toBeCloseTo(
      forwardAverage(DEFAULT_MU_INPUTS.spotKeyRate, DEFAULT_MU_INPUTS.terminalKeyRate, DEFAULT_MU_INPUTS.rateHalfLifeYears, 1, 1)
        * (1 - DEFAULT_MU_INPUTS.taxRate),
      12,
    );
    expect(Number.isFinite(atOne)).toBe(true);
  });
});
