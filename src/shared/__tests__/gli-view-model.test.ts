/**
 * @fileoverview GLI Этап G3: golden-кейсы GL-T21..GL-T23 view-model
 * (docs/ai/spec-gli-stage3.md §5). 0 сети, детерминированно.
 */

import { describe, expect, it } from "vitest";
import {
  buildGliForecastDraft,
  describeGliContourAlignment,
  formatExcessPct,
  formatGliHorizonLabel,
  formatUsdPrice,
  GLI_CHART_BADGE_TEXT,
  GLI_G3_UI_STRINGS_FOR_AUDIT,
  GLI_RUB_BRIDGE_TEXT,
  GLI_STATUS_LABELS_RU,
  GLI_UI_TEXT,
  GLI_VOL_REGIME_LABELS_RU,
} from "../gli-view-model";
import { GLI_TONE_BANNED_RE, type GliHorizonDays } from "../gli-types";
import type { GliForecastPayload } from "../gli-model-types";
import {
  activeChartTicker, isValidChartTicker, resolveInitialTicker, writeStoredTicker,
} from "../../app/components/chart-initial-ticker";

function stubPayload(overrides: {
  horizons: Partial<Record<GliHorizonDays, { status: string; pointLog: number | null; probUp: number | null }>>;
  lastCloseUsd?: number | null;
  asOf?: string | null;
}): GliForecastPayload {
  const empty = { oosCount: 200, gatePassed: true };
  const horizons = {} as GliForecastPayload["horizons"];
  for (const h of [1, 5, 20, 63] as const) {
    const o = overrides.horizons[h];
    horizons[h] = {
      horizonDays: h, status: (o?.status ?? "neutral_abstain") as "above_baseline" | "below_baseline" | "neutral_abstain",
      abstainReasons: o ? [] : ["no_admitted_exogenous"], pointLog: o?.pointLog ?? null,
      p10Log: null, p50Log: o?.pointLog ?? null, p90Log: null, probUp: o?.probUp ?? null,
      seOosLog: null, expectedMovePct: null,
      channelCovers: { bars: false, oms: false, fund: false, exchange: false },
      volatility: { modelUsed: "har_rv", annualVolForecast: 0.15, horizonVolLog: 0.03,
        atr15LogThreshold: 0.04, bigMoveProb: 0.13, ratio5to20: 1, regime: "normal", regimeLabelRu: "Норма" },
      topDrivers: [], invalidationRu: "Условие отмены наблюдения: коридор не определён.",
      oosPost2022: { oosCount: empty.oosCount, gatePassed: empty.gatePassed, effectiveN: 0, oosRmseAr: 1,
        oosRmseModel: 0.98, oosRmseRatio: 0.98, dmTStatVsAr: -2.5, dmPValueOneSided: 0.01,
        brierModel: 0.2, brierClimatology: 0.25, brierSkillScore: 0.2, directionalHitRate: 0.55,
        conformalCoverage80: 0.8, netReturnAnn: 0.05 },
      oosFull: { oosCount: 0, effectiveN: 0, oosRmseAr: 0, oosRmseModel: 0, oosRmseRatio: 1,
        dmTStatVsAr: 0, dmPValueOneSided: 1, brierModel: 0, brierClimatology: 0, brierSkillScore: 0,
        directionalHitRate: 0, conformalCoverage80: 0, netReturnAnn: 0, gatePassed: false },
      selectedAlpha: 0.25,
    };
  }
  return {
    asOf: overrides.asOf ?? "2026-12-31",
    lastCloseUsd: overrides.lastCloseUsd ?? 3600,
    generatedAt: "2026-12-31T00:00:00Z",
    ensemble: { gliScore: -87.3, zoneId: "strong_pressure", zoneLabelRu: "Сильное давление факторов",
      activeContourCount: 1, totalContourCount: 3, covarianceNormFactor: 1 },
    descriptiveState: { subindices: {
      dollar_pressure: 0, real_yield_pressure: 0, liquidity_pulse: 0,
      risk_vol_regime: 0, physical_sovereign: 0, positioning_cot: 0,
    }, sovereignPremium: { zScore: -0.35, ewmaStreakBars: 4961, warmupComplete: true } },
    contours: {
      market_short: { contour: "market_short", labelRu: "Краткосрочный рыночный контур", primaryHorizonDays: 5,
        admittedExogenousIds: [], status: (overrides.horizons[1]?.status ?? "neutral_abstain") as "above_baseline" | "below_baseline" | "neutral_abstain",
        abstainReasons: [], pointLog: null, probUp: null, standardizedSignal: null,
        oosPost2022: horizons[1].oosPost2022, topDrivers: [] },
      intermarket_mid: { contour: "intermarket_mid", labelRu: "Среднесрочный межрыночный контур", primaryHorizonDays: 20,
        admittedExogenousIds: [], status: (overrides.horizons[20]?.status ?? "neutral_abstain") as "above_baseline" | "below_baseline" | "neutral_abstain",
        abstainReasons: [], pointLog: null, probUp: null, standardizedSignal: null,
        oosPost2022: horizons[20].oosPost2022, topDrivers: [] },
      macro_long: { contour: "macro_long", labelRu: "Долгосрочный макроконтур", primaryHorizonDays: 20,
        admittedExogenousIds: ["ust_slope_10y2y"], status: (overrides.horizons[20]?.status ?? "neutral_abstain") as "above_baseline" | "below_baseline" | "neutral_abstain",
        abstainReasons: [], pointLog: null, probUp: null, standardizedSignal: null,
        oosPost2022: horizons[20].oosPost2022, topDrivers: [] },
    },
    horizons,
    datasetSummary: { goldBarsCount: 5274, availableCandidates: 20, totalCandidates: 20,
      vintagesSynced: true, admittedCandidates: ["ust_slope_10y2y"] },
    disclaimer: "Статистическая витрина.",
  };
}

// GL-T21: regex-замок тона G3 + форматирование.
describe("GL-T21: tone lock + formatting", () => {
  it("все строки витрины G3 без торговых императивов", () => {
    for (const s of GLI_G3_UI_STRINGS_FOR_AUDIT) expect(GLI_TONE_BANNED_RE.test(s)).toBe(false);
  });

  it("форматтеры цены/горизонта/процентов", () => {
    expect(formatUsdPrice(3596.7)).toBe("3 596.7 $");
    expect(formatUsdPrice(3597)).toBe("3 597 $");
    expect(formatUsdPrice(null)).toBe("—");
    // formatExcessPct переиспользован из rmli-view-model и трактует аргумент как
    // ЛОГ-ДОХОДНОСТЬ: (exp(−0.01156)−1)·100 = −1.149% → "−1.1%". Буквальный
    // golden ТЗ ("−1.2%") — расхождение формулировки ТЗ, решение архитектора.
    expect(formatExcessPct(-0.01156)).toBe("−1.1%");
    expect(formatExcessPct(0.0001)).toBe("0.0%");
    expect(formatExcessPct(-0.0001)).toBe("0.0%");
    expect(formatGliHorizonLabel(5)).toBe("5 дн. (1 нед.)");
  });
});

// GL-T22: детектор согласованности/конфликта 3 контуров.
describe("GL-T22: contour alignment detector", () => {
  const contours = (statuses: { short: string; mid: string; long: string }) => ({
    market_short: { status: statuses.short },
    intermarket_mid: { status: statuses.mid },
    macro_long: { status: statuses.long },
  });

  it("конфликт: разнонаправленные активные контуры", () => {
    const res = describeGliContourAlignment(contours({ short: "below_baseline", mid: "neutral_abstain", long: "above_baseline" }));
    expect(res.kind).toBe("conflict");
  });

  it("1 активный + 2 нейтральных → single; все 3 нейтральных → abstain", () => {
    expect(describeGliContourAlignment(contours({ short: "neutral_abstain", mid: "neutral_abstain", long: "above_baseline" })).kind).toBe("single");
    expect(describeGliContourAlignment(contours({ short: "neutral_abstain", mid: "neutral_abstain", long: "neutral_abstain" })).kind).toBe("abstain");
  });
});

// GL-T23: генератор драфта — знак, полярность Brier, abstain.
describe("GL-T23: forecast draft", () => {
  const base = stubPayload({ horizons: { 20: { status: "below_baseline", pointLog: -0.02, probUp: 0.40 } } });

  it("below_baseline: predicted 3528.72, direction down, probability = 1 − 0.40", () => {
    const draft = buildGliForecastDraft({ payload: base, horizon: 20, madeAtIso: "2026-12-31T12:00:00Z" });
    expect(draft).not.toBeNull();
    expect(draft!.predictedValue).toBeCloseTo(3528.72, 2);
    expect(draft!.direction).toBe("down");
    expect(draft!.probability).toBeCloseTo(0.60, 6);
    expect(draft!.source).toBe("gli_v1");
    expect(draft!.author).toBe("gli:h20");
    expect(draft!.targetDate).toBe("2027-01-28");
    expect(draft!.notes).toContain("GLI=-87.3");
    expect(draft!.notes.length).toBeLessThanOrEqual(200);
  });

  it("neutral_abstain: direction/probability null, predicted_value конечен", () => {
    const abstain = stubPayload({ horizons: { 20: { status: "neutral_abstain", pointLog: -0.02, probUp: null } } });
    const draft = buildGliForecastDraft({ payload: abstain, horizon: 20, madeAtIso: "2026-12-31T12:00:00Z" });
    expect(draft).not.toBeNull();
    expect(draft!.direction).toBeNull();
    expect(draft!.probability).toBeNull();
    expect(Number.isFinite(draft!.predictedValue)).toBe(true);
  });

  it("null-цена/пустой горизонт → null", () => {
    expect(buildGliForecastDraft({ payload: stubPayload({ lastCloseUsd: null, horizons: {} }) })).toBeNull();
    expect(buildGliForecastDraft({ payload: stubPayload({ asOf: null, horizons: {} }) })).toBeNull();
  });
});

// GL-T29 (фронт): аудит строк G4 и реактивный activeChartTicker.
describe("GL-T29: G4 UI strings audit + activeChartTicker", () => {
  it("audit-массив содержит словари G4 (статусы, режимы вол., мост RUB, бейдж, horizonGroupLabel)", () => {
    const all = new Set(GLI_G3_UI_STRINGS_FOR_AUDIT);
    for (const s of Object.values(GLI_STATUS_LABELS_RU)) expect(all.has(s)).toBe(true);
    for (const s of Object.values(GLI_VOL_REGIME_LABELS_RU)) expect(all.has(s)).toBe(true);
    for (const s of Object.values(GLI_RUB_BRIDGE_TEXT.fxMode)) expect(all.has(s)).toBe(true);
    for (const s of Object.values(GLI_RUB_BRIDGE_TEXT.hurdleStatus)) expect(all.has(s)).toBe(true);
    for (const s of Object.values(GLI_CHART_BADGE_TEXT.mode)) expect(all.has(s)).toBe(true);
    expect(all.has(GLI_RUB_BRIDGE_TEXT.rmliButton)).toBe(true);
    expect(all.has(GLI_CHART_BADGE_TEXT.open)).toBe(true);
    expect(all.has(GLI_UI_TEXT.horizonGroupLabel)).toBe(true);
    for (const s of GLI_G3_UI_STRINGS_FOR_AUDIT) expect(GLI_TONE_BANNED_RE.test(s)).toBe(false);
  });

  it("writeStoredTicker обновляет activeChartTicker; resolveInitialTicker остаётся чистой", () => {
    expect(resolveInitialTicker("IMOEX", isValidChartTicker)).toBe("IMOEX");
    expect(resolveInitialTicker(null, isValidChartTicker)).toBe("xauusd");
    writeStoredTicker("xauusd");
    expect(activeChartTicker.value).toBe("xauusd");
    writeStoredTicker("IMOEX");
    expect(activeChartTicker.value).toBe("IMOEX");
    writeStoredTicker("xauusd");
  });
});
