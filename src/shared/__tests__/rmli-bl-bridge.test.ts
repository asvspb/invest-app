/**
 * @fileoverview Тесты Этапа R4B (RM-T29, RM-T30): численный кейс справочного
 * BL-моста (w = 1/9), кап ±3.0 п.п./год, abstain/!gatePassed → 0 сдвиг,
 * якорные классы, regex-замок тона и инвариант «только витрина».
 */

import { describe, expect, it } from "vitest";
import {
  BL_DEFAULT_HORIZON,
  BL_TAU,
  MAX_BL_SHIFT_ANNUAL,
  computeRmliBlBridge,
  RMLI_BL_UI_STRINGS_FOR_AUDIT,
  RMLI_BL_TEXT,
} from "../rmli-bl-bridge";
import { RMLI_TONE_BANNED_RE } from "../rmli-view-model";
import { RMLI_HORIZONS } from "../rmli-types";
import type { RmliForecastPayload, RmliMarketForecast, RmliTxMarketId } from "../rmli-model-types";
import type { AssetClassId } from "../advisor-types";
import type { MuByClass } from "../portfolio-mu";

const LN_105 = Math.log(1.05);
const LN_150 = Math.log(1.5);
const HORIZON = BL_DEFAULT_HORIZON;

function forecastOf(market: RmliTxMarketId, override: Partial<RmliMarketForecast>): RmliMarketForecast {
  return {
    market, horizonDays: HORIZON, status: "above_cash", abstainReasons: [],
    pointExcessLog: LN_105, p10ExcessLog: null, p50ExcessLog: null, p90ExcessLog: null,
    probAboveCash: 0.75, seOosLog: null, txCostLog: 0.002, topDrivers: [],
    oosPost2022: {
      oosCount: 60, effectiveN: 8, maeModel: 0, maeZeroExcess: 0, brierModel: 0, brierClimatology: 0,
      brierSkillScore: 0.1, directionalHitRate: 0.55, netExcessReturnAnn: 0.05,
      conformalCoverage80: 0.8, gatePassed: true, gateReason: "gate_passed",
    },
    oosFull: {
      oosCount: 0, effectiveN: 0, maeModel: null, maeZeroExcess: null, brierModel: null,
      brierClimatology: null, brierSkillScore: null, directionalHitRate: null,
      netExcessReturnAnn: null, conformalCoverage80: null, gatePassed: false, gateReason: "",
    },
    selectedAlpha: 1, activeFeatureCount: 6,
    ...override,
  };
}

function payloadOf(forecasts: RmliMarketForecast[]): RmliForecastPayload {
  return {
    asOf: "2026-12-30",
    generatedAt: "2026-12-30T00:00:00Z",
    macroState: {
      asOf: "2026-12-30", rmliScore: 20, regimeLabelRu: "Мягкий макрофон / приток ликвидности",
      blocks: { A: 1, B: 1, C: 0, D: 0, E: 1, F: 0 }, activeFactors: 6, totalFactors: 10,
      activeBlocks: 4, totalBlocks: 6, factorZScores: {},
    },
    horizons: {
      21: [], 63: [], 126: forecasts,
    },
    datasetSummary: { availableFactors: 6, totalFactors: 10, vintageSeeded: true },
    disclaimer: "Статистическая витрина макрофинансовых индикаторов.",
  };
}

const MU_BASE = 0.15;
function muOf(): MuByClass {
  const ids: AssetClassId[] = [
    "index_equities", "ofz_pd_ladder", "corporate_bonds", "replacement_bonds", "gold",
    "money_market", "bank_deposits",
  ];
  return Object.fromEntries(ids.map((id) => [id, { muGross: MU_BASE, muNet: MU_BASE, provenance: "model", formulaRu: "" }])) as MuByClass;
}

describe("RM-T29: computeRmliBlBridge — численный кейс и гейты", () => {
  const imoex = forecastOf("imoex_tr", {});

  it("w_bl = (0.25·0.5)/(1+0.125) = 1/9 ≈ 0.111111 → deltaMu ≈ +0.011111, без капа", () => {
    const result = computeRmliBlBridge(muOf(), payloadOf([imoex]));
    const row = result.rows.index_equities;
    const wBl = (BL_TAU * 0.5) / (1 + BL_TAU * 0.5);
    expect(wBl).toBeCloseTo(1 / 9, 9);
    expect(row.deltaMuAnnual).toBeCloseTo(0.0111111111, 9);
    expect(row.muAdjustedGross).toBeCloseTo(MU_BASE + 1 / 9 * 0.1, 9);
    expect(row.applied).toBe(true);
    expect(row.capped).toBe(false);
    expect(row.status).toBe("above_cash");
  });

  it("экстремальный view: жёсткий кап deltaMuAnnual === +0.03, capped === true", () => {
    const extreme = forecastOf("imoex_tr", { pointExcessLog: LN_150 });
    const result = computeRmliBlBridge(muOf(), payloadOf([extreme]));
    expect(result.rows.index_equities.deltaMuAnnual).toBeCloseTo(MAX_BL_SHIFT_ANNUAL, 12);
    expect(result.rows.index_equities.capped).toBe(true);
  });

  it("abstain и !gatePassed → deltaMuAnnual === 0, applied === false", () => {
    const abstain = forecastOf("imoex_tr", { status: "abstain", abstainReasons: ["prob_band"], probAboveCash: 0.52 });
    const gateFailed = forecastOf("imoex_tr", {
      oosPost2022: { ...imoex.oosPost2022, gatePassed: false, gateReason: "brier_not_skillful" },
    });
    const r1 = computeRmliBlBridge(muOf(), payloadOf([abstain])).rows.index_equities;
    const r2 = computeRmliBlBridge(muOf(), payloadOf([gateFailed])).rows.index_equities;
    expect(r1.deltaMuAnnual).toBe(0);
    expect(r1.applied).toBe(false);
    expect(r1.reasonRu).toBe(RMLI_BL_TEXT.reasonAbstain);
    expect(r2.deltaMuAnnual).toBe(0);
    expect(r2.reasonRu).toBe(RMLI_BL_TEXT.reasonGateFailed);
  });

  it("якорные классы и все 7 классов получают строку; доли не вычисляются", () => {
    const result = computeRmliBlBridge(muOf(), payloadOf([imoex]));
    const ids = Object.keys(result.rows) as AssetClassId[];
    expect(ids).toHaveLength(7);
    expect(result.rows.money_market.deltaMuAnnual).toBe(0);
    expect(result.rows.money_market.reasonRu).toBe(RMLI_BL_TEXT.reasonAnchor);
    expect(result.rows.bank_deposits.muAdjustedGross).toBe(MU_BASE);
    expect(result.horizon).toBe(126);
  });

  it("горизонт по умолчанию и константы контракта", () => {
    expect(BL_DEFAULT_HORIZON).toBe(126);
    expect(BL_TAU).toBe(0.25);
    expect(MAX_BL_SHIFT_ANNUAL).toBe(0.03);
    expect(RMLI_HORIZONS).toContain(126);
  });
});

describe("RM-T30: regex-замок тона моста (0 торговых глаголов)", () => {
  it("RMLI_BL_UI_STRINGS_FOR_AUDIT: 0 совпадений RMLI_TONE_BANNED_RE", () => {
    expect(RMLI_BL_UI_STRINGS_FOR_AUDIT.length).toBeGreaterThan(10);
    for (const s of RMLI_BL_UI_STRINGS_FOR_AUDIT) expect(RMLI_TONE_BANNED_RE.test(s)).toBe(false);
  });
});
