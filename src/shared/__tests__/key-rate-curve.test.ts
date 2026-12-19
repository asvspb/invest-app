import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildKeyRateSummary,
  buildPresetKeyRatePoints,
  keyRateAtFraction,
  keyRateAtPercent,
  keyRateAverageFraction,
  keyRateAveragePercent,
  KEY_RATE_PRESETS,
  normalizeKeyRatePoints,
  validateKeyRateForecast,
  type KeyRateCurve,
  type KeyRateForecastPoint,
} from "../key-rate-curve";
import { forwardAverage, forwardRateAt } from "../portfolio-bond-mu";

const CURVE_A: KeyRateCurve = {
  kind: "points",
  spotPercent: 14,
  points: [
    { months: 12, ratePercent: 12 },
    { months: 24, ratePercent: 10 },
    { months: 36, ratePercent: 8 },
  ],
};

const CURVE_B: KeyRateCurve = {
  kind: "points",
  spotPercent: 14,
  points: [
    { months: 6, ratePercent: 16 },
    { months: 18, ratePercent: 12 },
    { months: 36, ratePercent: 9 },
  ],
};

const CURVE_E: KeyRateCurve = {
  kind: "exp",
  spotPercent: 14,
  terminalPercent: 8,
  halfLifeYears: 2,
};

describe("key-rate-curve: T1–T5 математика", () => {
  it("T1. keyRateAtPercent на Кривой A (включая плоскую полку)", () => {
    const cases: Array<[number, number]> = [[-0.5, 14], [0, 14], [0.5, 13], [1, 12], [1.5, 11], [2, 10], [2.5, 9], [3, 8], [5, 8]];
    for (const [t, expected] of cases) {
      expect(keyRateAtPercent(CURVE_A, t)).toBeCloseTo(expected, 9);
    }
  });
  it("T2. keyRateAveragePercent на Кривой A (точный интеграл трапеций)", () => {
    const cases: Array<[[number, number], number]> = [[[0, 1], 13], [[0, 2], 12], [[0, 3], 11], [[0, 5], 9.8], [[0.5, 2.5], 11], [[3, 5], 8], [[1.5, 1.5], 11]];
    for (const [[a, b], expected] of cases) {
      expect(keyRateAveragePercent(CURVE_A, a, b)).toBeCloseTo(expected, 9);
    }
  });
  it("T3. keyRateAtPercent и Average на Кривой B (подъём → спад)", () => {
    const atCases: Array<[number, number]> = [[0.25, 15], [0.5, 16], [1, 14], [2, 11], [4, 9]];
    for (const [t, expected] of atCases) {
      expect(keyRateAtPercent(CURVE_B, t)).toBeCloseTo(expected, 9);
    }
    const avgCases: Array<[[number, number], number]> = [[[0, 0.5], 15], [[0.5, 1.5], 14], [[1.5, 3], 10.5], [[0, 1], 15], [[0, 3], 12.416667]];
    for (const [[a, b], expected] of avgCases) {
      expect(keyRateAveragePercent(CURVE_B, a, b)).toBeCloseTo(expected, 5);
    }
    expect(keyRateAtPercent(CURVE_B, 2)).toBe(11);
  });
  it("T4. аддитивность по квартальным интервалам (Кривая B)", () => {
    const quarters = [[0, 0.25], [0.25, 0.5], [0.5, 0.75], [0.75, 1]] as const;
    const avgs = quarters.map(([a, b]) => keyRateAveragePercent(CURVE_B, a, b));
    expect(avgs[0]).toBeCloseTo(14.5, 9);
    expect(avgs[1]).toBeCloseTo(15.5, 9);
    expect(avgs[2]).toBeCloseTo(15.5, 9);
    expect(avgs[3]).toBeCloseTo(14.5, 9);
    const mean = avgs.reduce((s, v) => s + v, 0) / avgs.length;
    expect(mean).toBeCloseTo(keyRateAveragePercent(CURVE_B, 0, 1), 9);
    expect(mean).toBeCloseTo(15, 9);
  });
  it("T5. полный паритет kind: exp с portfolio-bond-mu", () => {
    expect(keyRateAtPercent(CURVE_E, 2)).toBeCloseTo(11, 4);
    expect(keyRateAveragePercent(CURVE_E, 0, 4)).toBeCloseTo(11.246064, 6);
    expect(keyRateAveragePercent(CURVE_E, 1, 4)).toBeCloseTo(10.637863, 6);
    expect(keyRateAveragePercent(CURVE_E, 1, 4) * 0.87).toBeCloseTo(9.255, 3);
    const expectedAt = forwardRateAt(0.14, 0.08, 2, 2) * 100;
    const expectedAvg = forwardAverage(0.14, 0.08, 2, 0, 4) * 100;
    expect(Math.abs(keyRateAtPercent(CURVE_E, 2) - expectedAt)).toBeLessThan(1e-12);
    expect(Math.abs(keyRateAveragePercent(CURVE_E, 0, 4) - expectedAvg)).toBeLessThan(1e-12);
    expect(keyRateAtFraction(CURVE_E, 2)).toBeCloseTo(keyRateAtPercent(CURVE_E, 2) / 100, 12);
    expect(keyRateAverageFraction(CURVE_E, 1, 4)).toBeCloseTo(keyRateAveragePercent(CURVE_E, 1, 4) / 100, 12);
  });
});

describe("key-rate-curve: T6 нормализация, валидация и краевые случаи", () => {
  it("валидация ловит нарушения и даёт русские ошибки", () => {
    const badOrder = validateKeyRateForecast(14, [
      { months: 24, ratePercent: 12 },
      { months: 12, ratePercent: 10 },
      { months: 36, ratePercent: 8 },
    ]);
    expect(badOrder.valid).toBe(false);
    expect(badOrder.errors.some((e) => e.includes("строго возрастать"))).toBe(true);

    const dupMonths = validateKeyRateForecast(14, [
      { months: 12, ratePercent: 12 },
      { months: 12, ratePercent: 10 },
      { months: 36, ratePercent: 8 },
    ]);
    expect(dupMonths.valid).toBe(false);

    const outOfRange = validateKeyRateForecast(60, [
      { months: 0, ratePercent: 12 },
      { months: 12.5, ratePercent: 55 },
      { months: 361, ratePercent: -1 },
    ]);
    expect(outOfRange.valid).toBe(false);
    expect(outOfRange.errors.length).toBeGreaterThan(2);

    const wrongCount = validateKeyRateForecast(14, [
      { months: 12, ratePercent: 12 },
      { months: 24, ratePercent: 10 },
    ]);
    expect(wrongCount.valid).toBe(false);

    const good = validateKeyRateForecast(14, [
      { months: 12, ratePercent: 12 },
      { months: 24, ratePercent: 9.5 },
      { months: 36, ratePercent: 8 },
    ]);
    expect(good).toEqual({ valid: true, errors: [] });
  });
  it("normalizeKeyRatePoints сортирует, дедуплицирует (последняя) и клампит", () => {
    const sorted = normalizeKeyRatePoints([
      { months: 36, ratePercent: 8 }, { months: 12, ratePercent: 12 }, { months: 24, ratePercent: 10 },
    ]);
    expect(sorted.map((p) => p.months)).toEqual([12, 24, 36]);

    const dedup = normalizeKeyRatePoints([
      { months: 12, ratePercent: 13 },
      { months: 12, ratePercent: 11 },
    ]);
    expect(dedup).toEqual([{ months: 12, ratePercent: 11 }]);

    const clamped = normalizeKeyRatePoints([
      { months: 0, ratePercent: 10 },
      { months: 12, ratePercent: 99 },
      { months: 500, ratePercent: -5 },
      { months: Number.NaN, ratePercent: 5 },
      { months: 24, ratePercent: Number.NaN },
    ]);
    expect(clamped).toEqual([
      { months: 12, ratePercent: 50 },
      { months: 360, ratePercent: 0 },
    ]);
  });
  it("битые и пустые точки не дают NaN; [] даёт плоский spotPercent", () => {
    const emptyCurve: KeyRateCurve = { kind: "points", spotPercent: 13.5, points: [] };
    expect(keyRateAtPercent(emptyCurve, 7)).toBe(13.5);
    expect(keyRateAveragePercent(emptyCurve, 0, 5)).toBe(13.5);

    const brokenCurve: KeyRateCurve = {
      kind: "points",
      spotPercent: Number.NaN,
      points: [{ months: Number.NaN, ratePercent: Number.NaN }, { months: 12, ratePercent: 10 }],
    };
    expect(Number.isFinite(keyRateAtPercent(brokenCurve, 2))).toBe(true);
    expect(Number.isFinite(keyRateAveragePercent(brokenCurve, 0, 2))).toBe(true);
    expect(keyRateAtPercent(brokenCurve, 96)).toBe(10);
  });
  it("пресеты и сводка/sпарклайн работают без NaN", () => {
    for (const id of Object.keys(KEY_RATE_PRESETS) as Array<keyof typeof KEY_RATE_PRESETS>) {
      const pts = buildPresetKeyRatePoints(id, 14);
      expect(pts).toHaveLength(3);
      expect(validateKeyRateForecast(14, pts).valid).toBe(true);
    }
    const flat = buildPresetKeyRatePoints("flat", 13.25);
    expect(flat.every((p) => p.ratePercent === 13.25)).toBe(true);
    const base = buildPresetKeyRatePoints("base", 14);
    expect(base).toEqual([
      { months: 12, ratePercent: 12 },
      { months: 24, ratePercent: 9.5 },
      { months: 36, ratePercent: 8 },
    ]);
    const summary = buildKeyRateSummary(CURVE_A, 5);
    expect(summary.averagePercent).toBeCloseTo(9.8, 9);
    expect(summary.endPercent).toBeCloseTo(8, 9);
    expect(summary.terminalPercent).toBeCloseTo(8, 9);
    expect(summary.lastPointMonths).toBe(36);
  });
});

describe("key-rate-curve: T7 миграция legacy localStorage", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });
  it("гидратирует customKeyRatePercent в 3 плоские точки, сохраняя USD/золото", async () => {
    const storage = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, value); },
      removeItem: (key: string) => { storage.delete(key); },
    });
    storage.set("invest_sandbox_draft_v2", JSON.stringify({
      macroPreset: "custom",
      customFxCagrPercent: 3.3,
      customXauUsdCagrPercent: 7.7,
      customKeyRatePercent: 11.5,
      rows: [{ secid: "LQDT", weightPercent: 100, account: "iis3" }],
    }));
    vi.resetModules();
    const mod = await import("../../app/sandbox-store");
    const draft = mod.useSandboxStore().draft.value;
    expect(draft.keyRatePreset).toBe("custom");
    expect(draft.customKeyRatePoints).toEqual([
      { months: 12, ratePercent: 11.5 },
      { months: 24, ratePercent: 11.5 },
      { months: 36, ratePercent: 11.5 },
    ]);
    expect(draft.customFxCagrPercent).toBe(3.3);
    expect(draft.customXauUsdCagrPercent).toBe(7.7);
    expect(draft.customKeyRatePercent).toBeNull();
    expect(draft.rows).toHaveLength(1);
  });
  it("валидные customKeyRatePoints + битый customKeyRatePercent=999 санитизирует процент в null", async () => {
    const storage = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, value); },
      removeItem: (key: string) => { storage.delete(key); },
    });
    storage.set("invest_sandbox_draft_v2", JSON.stringify({
      keyRatePreset: "custom",
      customKeyRatePercent: 999,
      customKeyRatePoints: [
        { months: 12, ratePercent: 12 },
        { months: 24, ratePercent: 10 },
        { months: 36, ratePercent: 8 },
      ],
      rows: [{ secid: "LQDT", weightPercent: 100, account: "iis3" }],
    }));
    vi.resetModules();
    const mod = await import("../../app/sandbox-store");
    const draft = mod.useSandboxStore().draft.value;
    expect(draft.customKeyRatePercent).toBeNull();
    expect(draft.keyRatePreset).toBe("custom");
    expect(draft.customKeyRatePoints).toEqual([
      { months: 12, ratePercent: 12 },
      { months: 24, ratePercent: 10 },
      { months: 36, ratePercent: 8 },
    ]);
  });
  it("битый JSON в localStorage безопасно откатывает на дефолт", async () => {
    const storage = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, value); },
      removeItem: (key: string) => { storage.delete(key); },
    });
    storage.set("invest_sandbox_draft_v2", "{not-json");
    vi.resetModules();
    const mod = await import("../../app/sandbox-store");
    const draft = mod.useSandboxStore().draft.value;
    expect(draft.keyRatePreset).toBe("base");
    expect(draft.customKeyRatePoints).toHaveLength(3);
    expect(validateKeyRateForecast(14, draft.customKeyRatePoints as KeyRateForecastPoint[]).valid).toBe(true);
  });
});
