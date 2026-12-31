/**
 * @fileoverview Тесты Этапа R3 (RM-T19, RM-T20): конвертация log → %, геометрия
 * полосы [P10..P90], regex-замок нейтрального тона по RMLI_UI_STRINGS_FOR_AUDIT,
 * полярность Brier и инвариант знака в buildRmliForecastDrafts.
 */

import { describe, expect, it } from "vitest";
import {
  blockTiles,
  buildRmliForecastDrafts,
  computeRangeBarGeometry,
  formatExcessPct,
  formatHorizonLabel,
  formatProbPct,
  logReturnToPct,
  RMLI_TONE_BANNED_RE,
  RMLI_UI_STRINGS_FOR_AUDIT,
  type RmliDraftContext,
} from "../rmli-view-model";
import { type RmliMarketForecast } from "../rmli-model-types";
import { RMLI_CORE10_SPECS, RMLI_DISCLAIMER_RU, type RmliHorizonDays } from "../rmli-types";

const HORIZON = 63 as const;
const LN_105 = Math.log(1.05);
const LN_095 = Math.log(0.95);

/** Минимальный прогноз рынка для драфтов; переопределяемые поля — через override. */
function forecastOf(override: Partial<RmliMarketForecast>): RmliMarketForecast {
  return {
    market: "imoex_tr", horizonDays: HORIZON, status: "above_cash", abstainReasons: [],
    pointExcessLog: LN_105, p10ExcessLog: null, p50ExcessLog: null, p90ExcessLog: null,
    probAboveCash: 0.72, seOosLog: null, txCostLog: 0.002, topDrivers: [],
    oosPost2022: {
      oosCount: 40, effectiveN: 5, maeModel: 0, maeZeroExcess: 0, brierModel: 0, brierClimatology: 0,
      brierSkillScore: 0.1, directionalHitRate: 0.5, netExcessReturnAnn: 0.1,
      conformalCoverage80: 0.8, gatePassed: true, gateReason: "",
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

function ctxOf(forecasts: RmliMarketForecast[], horizons?: Partial<Record<number, RmliMarketForecast[]>>): RmliDraftContext {
  return {
    payload: {
      asOf: "2026-06-01",
      horizons: { ...({ 21: [], 63: [], 126: [] }), ...horizons, [HORIZON]: forecasts } as Record<RmliHorizonDays, RmliMarketForecast[]>,
    },
    horizon: HORIZON,
    baselines: { imoex_tr: 2.0, ofz_tr: 2.0, cny_rub: 2.0, xau_rub: 2.0, corp_credit: 2.0, export_vs_domestic: 2.0 },
    madeAtIso: "2026-06-01T10:00:00Z",
  };
}

describe("RM-T19: форматирование, геометрия полосы, замок тона", () => {
  it("logReturnToPct: ln(1.1) ≈ 10, 0 → 0, null → null", () => {
    expect(logReturnToPct(Math.log(1.1))).toBeCloseTo(10.0, 9);
    expect(logReturnToPct(0)).toBe(0);
    expect(logReturnToPct(null)).toBeNull();
    expect(logReturnToPct(Number.NaN)).toBeNull();
  });

  it("formatExcessPct/formatProbPct/formatHorizonLabel дают подписи со знаком и '—'", () => {
    expect(formatExcessPct(Math.log(1.042))).toBe("+4.2%");
    expect(formatExcessPct(Math.log(0.982))).toBe("−1.8%");
    expect(formatExcessPct(0)).toBe("0.0%");
    // P2-3 R3: порог нуля 0.5·10^(−digits) — ±0.0002 никогда не даёт "+0.0%"/"−0.0%".
    expect(formatExcessPct(0.0002)).toBe("0.0%");
    expect(formatExcessPct(-0.0002)).toBe("0.0%");
    expect(formatExcessPct(0.001)).toBe("+0.1%");
    expect(formatExcessPct(null)).toBe("—");
    expect(formatProbPct(0.72)).toBe("72%");
    expect(formatProbPct(null)).toBe("—");
    expect(formatHorizonLabel(21)).toBe("1 мес. (21 дн.)");
    expect(formatHorizonLabel(126)).toBe("6 мес. (126 дн.)");
  });

  it("computeRangeBarGeometry: упорядоченность и zeroPct === 50", () => {
    const g = computeRangeBarGeometry(-0.05, 0.03, 0.10)!;
    expect(g.zeroPct).toBe(50);
    expect(g.leftPct).toBeGreaterThanOrEqual(0);
    expect(g.leftPct).toBeLessThan(g.pointPct);
    expect(g.pointPct).toBeLessThan(g.leftPct + g.widthPct);
    expect(g.leftPct + g.widthPct).toBeLessThanOrEqual(100);
    expect(g.clippedLow).toBe(false);
    expect(g.clippedHigh).toBe(false);
  });

  it("computeRangeBarGeometry: широкий интервал расширяет шкалу без NaN", () => {
    const g = computeRangeBarGeometry(-0.6, 0, 0.55)!;
    for (const v of [g.leftPct, g.widthPct, g.pointPct]) {
      expect(Number.isFinite(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(0);
    }
    // bound = ceil(73.3/5)·5 = 75 → полоса полностью внутри [0..100], без клиппинга
    expect(g.clippedLow).toBe(false);
    expect(g.clippedHigh).toBe(false);
    expect(g.leftPct).toBeGreaterThan(0);
    expect(g.leftPct + g.widthPct).toBeLessThan(100);
    expect(computeRangeBarGeometry(null, 0, 0.1)).toBeNull();
  });

  it("regex-замок: 0 торговых глаголов во всех аудит-строках RMLI", () => {
    expect(RMLI_UI_STRINGS_FOR_AUDIT.length).toBeGreaterThan(20);
    for (const s of RMLI_UI_STRINGS_FOR_AUDIT) expect(RMLI_TONE_BANNED_RE.test(s)).toBe(false);
    // Дисклеймер вне аудита (юридическая формула), но сам по себе стабилен:
    expect(RMLI_DISCLAIMER_RU).toContain("инвестиционной рекомендацией");
  });
});

describe("RM-T20: buildRmliForecastDrafts — полярность Brier и инвариант знака", () => {
  it("above_cash: predicted = baseline·exp(excess), direction up, probability без инверсии", () => {
    const [draft] = buildRmliForecastDrafts(ctxOf([forecastOf({})]));
    expect(draft).toBeDefined();
    expect(draft!.predicted_value).toBeCloseTo(2.1, 4);
    expect(draft!.direction).toBe("up");
    expect(draft!.probability).toBe(0.72);
    expect(draft!.author).toBe("rmli:h63");
    expect(draft!.target_date).toBe("2026-08-31"); // 63 → +91 календарный день
    expect(draft!.source).toBe("rmli_v1");
    expect(draft!.notes.length).toBeLessThanOrEqual(200);
  });

  it("below_cash: probability = 1 − probAboveCash (полярность Brier!), direction down", () => {
    const [draft] = buildRmliForecastDrafts(
      ctxOf([forecastOf({ status: "below_cash", pointExcessLog: LN_095, probAboveCash: 0.25 })]),
    );
    expect(draft!.predicted_value).toBeCloseTo(1.9, 4);
    expect(draft!.direction).toBe("down");
    expect(draft!.probability).toBe(0.75);
  });

  it("abstain: predicted фиксируется для аудита, direction/probability = null", () => {
    const [draft] = buildRmliForecastDrafts(
      ctxOf([forecastOf({ status: "abstain", abstainReasons: ["prob_band"], pointExcessLog: 0.01, probAboveCash: 0.52 })]),
    );
    expect(draft!.predicted_value).toBeCloseTo(2.0201, 4);
    expect(draft!.direction).toBeNull();
    expect(draft!.probability).toBeNull();
  });

  it("money_market и рынок без baseline/точки не попадают в драфты; календарные сдвиги", () => {
    const ctx = ctxOf([
      forecastOf({ market: "money_market" }),
      forecastOf({ market: "ofz_tr", pointExcessLog: null }),
      forecastOf({ market: "xau_rub" }),
      forecastOf({}),
    ]);
    ctx.baselines = { imoex_tr: 2.0, xau_rub: 2.0 };
    const drafts = buildRmliForecastDrafts(ctx);
    expect(drafts.map((d) => d.metric)).toEqual(["rmli_xau_rub", "rmli_imoex_tr"]);

    const dayOf = (h: 21 | 126, madeAt = "2026-06-01"): string => {
      const c = ctxOf([forecastOf({})], { [h]: [forecastOf({})] });
      c.horizon = h;
      c.madeAtIso = `${madeAt}T10:00:00Z`;
      return buildRmliForecastDrafts(c)[0]!.target_date;
    };
    expect(dayOf(21)).toBe("2026-07-01"); // 21 → +30 дней
    expect(dayOf(126)).toBe("2026-11-30"); // 126 → +182 дня
  });

  it("blockTiles отдаёт 6 плиток A–F с метками", () => {
    const tiles = blockTiles({ asOf: "x", rmliScore: 5, regimeLabelRu: "", blocks: { A: 1, B: null, C: 2, D: null, E: 3, F: null },
      activeFactors: 3, totalFactors: 10, activeBlocks: 3, totalBlocks: 6, factorZScores: {} });
    expect(tiles).toHaveLength(6);
    expect(tiles[0]).toEqual({ id: "A", label: "Кривая ОФЗ", z: 1 });
    expect(tiles[1]!.z).toBeNull();
  });
});
describe("RM-T36: метки блоков A–F 1-к-1 с RMLI_CORE10_SPECS", () => {
  it("каждый блок A..F непуст в RMLI_CORE10_SPECS, метки каноничны, тон нейтрален", () => {
    const tiles = blockTiles({ asOf: "x", rmliScore: 0, regimeLabelRu: "",
      blocks: { A: null, B: null, C: null, D: null, E: null, F: null },
      activeFactors: 0, totalFactors: 10, activeBlocks: 0, totalBlocks: 6, factorZScores: {} });
    expect(tiles.map((t) => t.label)).toEqual([
      "Кривая ОФЗ", "Ставка и ликвидность", "Инфляционные ожидания",
      "Валютный импульс", "Экспорт и нефть", "Деньги и кредит",
    ]);
    for (const tile of tiles) { // канон: блок представлен факторами; тон нейтрален
      expect(RMLI_CORE10_SPECS.filter((s) => s.block === tile.id).length).toBeGreaterThan(0);
      expect(RMLI_TONE_BANNED_RE.test(tile.label)).toBe(false);
    }
  });
});
