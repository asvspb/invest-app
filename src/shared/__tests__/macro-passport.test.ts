import { describe, expect, it } from "vitest";
import {
  formatMacroPassportSummary,
  parseMacroPassport,
  MACRO_PASSPORT_VERSION,
  type MacroPassport,
} from "../macro-passport";
import {
  buildMarketImpliedForecast,
  shouldCreateMarketImpliedSnapshot,
  summarizeScoresBySource,
} from "../forecast-calibration";
import type { Forecast, ForecastScore, ScoredForecast } from "../types";

const VALID_PASSPORT: MacroPassport = {
  version: MACRO_PASSPORT_VERSION,
  capturedAt: "2026-12-24T10:00:00.000Z",
  asOf: "2026-12-24",
  stress: {
    level: "elevated",
    score: 2,
    headline: "Повышенное напряжение",
    zcycSlope10y2yPp: -0.85,
    ksExpect1yPp: 1.2,
    liqSpreadPp: 0.05,
  },
  rotation: { verdict: "ROTATE_TO_BONDS", labelRu: "Перекладка ФДМ → ОФЗ/корпораты (ФДМ 30–40 %)", scoreCount: 12, ofz3to5yYtmPct: 15.1 },
  valuation: { erpSpread5yPp: -5.5, erpRegime: "low", dividendYield12mPct: 9.8 },
  breadth: { status: "neutral", pctAboveSma50: 44, pctAboveSma200: 61, loadedTickers: 25 },
  rmli: null,
};

/** MP1: null/битый JSON/чужая версия → null; валидный v1 → структурированный объект. */
describe("macro-passport MP1: safe parsing", () => {
  it.each([null, undefined, "", "   ", "not json", '{"version":2}', "[1,2]", '{"version":1}'])(
    "returns null for %j",
    (raw) => {
      expect(parseMacroPassport(raw as string | null)).toBeNull();
    },
  );

  it("parses a valid current-version passport into a structured object", () => {
    const parsed = parseMacroPassport(JSON.stringify(VALID_PASSPORT));
    expect(parsed).not.toBeNull();
    expect(parsed?.version).toBe(MACRO_PASSPORT_VERSION);
    expect(parsed?.rmli).toBeNull();
    expect(parsed?.stress?.level).toBe("elevated");
    expect(parsed?.stress?.zcycSlope10y2yPp).toBe(-0.85);
    expect(parsed?.rotation?.verdict).toBe("ROTATE_TO_BONDS");
    expect(parsed?.valuation?.erpSpread5yPp).toBe(-5.5);
    expect(parsed?.breadth?.loadedTickers).toBe(25);
  });

  it("normalizes unknown enum values and non-finite numbers instead of throwing", () => {
    const raw = JSON.stringify({
      version: 1, capturedAt: "2026-12-24T10:00:00.000Z", asOf: "2026-12-24",
      stress: { level: "warp", score: Number.NaN, zcycSlope10y2yPp: "x" },
      rotation: { verdict: "BUY_ALL" },
      valuation: { erpRegime: "cheap" },
      breadth: { status: "boom" },
    });
    const parsed = parseMacroPassport(raw);
    expect(parsed?.stress?.level).toBe("na");
    expect(parsed?.stress?.score).toBe(0);
    expect(parsed?.stress?.zcycSlope10y2yPp).toBeNull();
    expect(parsed?.rotation?.verdict).toBe("HOLD_CASH");
    expect(parsed?.valuation?.erpRegime).toBe("insufficient");
    expect(parsed?.breadth?.status).toBe("insufficient");
  });
});

/** MP2–MP3: нейтральная сводка (golden-строка) и regex-замок тона. */
describe("macro-passport MP2–MP3: neutral summary", () => {
  it("renders the compact one-line summary", () => {
    expect(formatMacroPassportSummary(VALID_PASSPORT)).toBe(
      "Макро-фон: Стресс: умеренный (2/5) · КБД −0,85 п.п. · Ротация: ФДМ/ОФЗ · ERP −5,5 п.п. · Ширина >50: 44%",
    );
  });

  it("degrades to neutral placeholders instead of empty noise", () => {
    expect(formatMacroPassportSummary(null)).toBe("Макро-паспорт недоступен");
    const empty = { ...VALID_PASSPORT, stress: null, rotation: null, valuation: null, breadth: null };
    expect(formatMacroPassportSummary(empty)).toBe("Макро-фон: данных нет");
  });

  it("never contains trade verbs (regex lock on the neutral tone)", () => {
    const summary = formatMacroPassportSummary(VALID_PASSPORT);
    expect(summary).not.toMatch(/(покуп|продаж|купи|докуп|фиксир|вывод|вход|выход|лонг|шорт|сократ|перекладк|удержив|ребалансир|открой|закрой)/i);
    expect(summary.startsWith("Макро-фон:")).toBe(true);
  });
});

function scoredOf(
  id: number,
  source: string,
  predicted: number,
  actual: number | null,
  directionHit: boolean | null,
  brier: number | null,
): ScoredForecast {
  const forecast: Forecast = {
    id, metric: "key_rate", source, author: null, target_date: "2027-01-01",
    predicted_value: predicted, direction: null, probability: null,
    made_at: "2026-01-01T00:00:00.000Z", horizon_days: 365, notes: null,
  };
  const score: ForecastScore = {
    forecastId: id, metric: "key_rate", targetDate: "2027-01-01", predictedValue: predicted,
    actualValue: actual,
    // Контракт score.ts:50 — absError ЗНАКОВЫЙ (actual − predicted), без Math.abs.
    absError: actual === null ? null : actual - predicted,
    pctError: null, directionHit, brier,
  };
  return { forecast, score };
}

/** FC3–FC4: точные mae/meanBias/directionHitPct/avgBrier и сортировка. */
describe("forecast-calibration FC3–FC4: summarizeScoresBySource", () => {
  const scored: ScoredForecast[] = [
    // Знаковый absError (как score.ts): +0.5 и −1.5 → MAE = среднее модулей = 1, meanBias = −0.5.
    scoredOf(1, "market_implied", 15.0, 15.5, true, 0.25),
    scoredOf(2, "market_implied", 13.5, 12.0, true, 0.5),
    scoredOf(3, "cbr_survey", 15.0, 15.2, false, null),
    scoredOf(4, "manual", 14.0, null, null, null),
    scoredOf(5, "manual", 14.5, null, null, null),
  ];

  it("computes exact per-source aggregates (mae over |absError|, signed bias)", () => {
    const rows = summarizeScoresBySource(scored);
    const implied = rows[0]!;
    const survey = rows[1]!;
    const manual = rows[2]!;
    expect(implied.source).toBe("market_implied");
    expect(implied.totalCount).toBe(2);
    expect(implied.evaluatedCount).toBe(2);
    expect(implied.mae).toBe(1);
    expect(implied.mae).toBeGreaterThanOrEqual(0);
    expect(implied.meanBias).toBe(-0.5);
    expect(implied.directionHitPct).toBe(100);
    expect(implied.directionSample).toBe(2);
    expect(implied.avgBrier).toBe(0.375);
    expect(implied.brierSample).toBe(2);
    expect(survey.source).toBe("cbr_survey");
    expect(survey.mae).toBe(0.2);
    expect(survey.meanBias).toBe(0.2);
    expect(survey.directionHitPct).toBe(0);
    expect(survey.avgBrier).toBeNull();
    expect(manual.source).toBe("manual");
    expect(manual.evaluatedCount).toBe(0);
    expect(manual.mae).toBeNull();
    expect(manual.directionHitPct).toBeNull();
    expect(manual.avgBrier).toBeNull();
  });

  it("breaks evaluatedCount/mae ties deterministically by source ASC", () => {
    const tied: ScoredForecast[] = [
      scoredOf(11, "zulu", 15.0, 15.2, null, null),
      scoredOf(12, "alpha", 15.0, 14.8, null, null),
    ];
    expect(summarizeScoresBySource(tied).map((r) => r.source)).toEqual(["alpha", "zulu"]);
  });

  it("sorts by evaluatedCount DESC, then mae ASC with nulls last", () => {
    expect(summarizeScoresBySource(scored).map((row) => row.source)).toEqual([
      "market_implied", "cbr_survey", "manual",
    ]);
  });
});

/** FC1–FC2: рыночный ориентир КС и недельная идемпотентность. */
describe("forecast-calibration FC1–FC2: market_implied snapshot rules", () => {
  it("FC1: 1Y 15.20 − 0.20 = 15.00, direction down, probability null, target +365d", () => {
    const draft = buildMarketImpliedForecast({ asOf: "2026-12-24", ru01yYtmPct: 15.2, keyRatePct: 16 });
    expect(draft.predicted_value).toBe(15);
    expect(draft.direction).toBe("down");
    expect(draft.probability).toBeNull();
    expect(draft.target_date).toBe("2027-12-24");
    expect(draft.horizon_days).toBe(365);
    expect(draft.metric).toBe("key_rate");
    expect(draft.source).toBe("market_implied");
    expect(draft.notes).toBe(
      "КБД ОФЗ 1Y 15,20% − премия 0,20 п.п. = 15,00% (КС на 2026-12-24: 16,00%)",
    );
  });

  it("FC1b: |diff| ≤ 0.25 п.п. → flat; no key rate → null direction", () => {
    const flat = buildMarketImpliedForecast({ asOf: "2026-12-24", ru01yYtmPct: 16.2, keyRatePct: 16 });
    expect(flat.direction).toBe("flat");
    expect(flat.predicted_value).toBe(16);
    expect(buildMarketImpliedForecast({ asOf: "2026-12-24", ru01yYtmPct: 15.2, keyRatePct: null }).direction).toBeNull();
  });

  // MA1 (мат-аудит P1 #1): живой срез 2026-12-24 — КС 14.00, 1Y 14.36 → predicted 14.16
  // (+0.16 п.п.) = flat; старый код от сырой разницы +0.36 п.п. ставил ошибочный up.
  it("FC1c: live slice 14.36 vs KS 14.00 → predicted 14.16, direction flat", () => {
    const draft = buildMarketImpliedForecast({ asOf: "2026-12-24", ru01yYtmPct: 14.36, keyRatePct: 14.0 });
    expect(draft.predicted_value).toBe(14.16);
    expect(draft.direction).toBe("flat");
    expect(draft.target_date).toBe("2027-12-24");
  });

  it("FC2: <7 days → false; 7 days with a new target → true; duplicate target → false", () => {
    const now = "2026-12-24T12:00:00.000Z";
    const threeDaysAgo = "2026-12-21T12:00:00.000Z";
    const sevenDaysAgo = "2026-12-17T12:00:00.000Z";
    expect(shouldCreateMarketImpliedSnapshot(threeDaysAgo, now, [], "2027-12-24")).toBe(false);
    expect(shouldCreateMarketImpliedSnapshot(sevenDaysAgo, now, [], "2027-12-24")).toBe(true);
    expect(shouldCreateMarketImpliedSnapshot(sevenDaysAgo, now, ["2027-12-24"], "2027-12-24")).toBe(false);
    expect(shouldCreateMarketImpliedSnapshot(null, now, [], "2027-12-24")).toBe(true);
  });
});
