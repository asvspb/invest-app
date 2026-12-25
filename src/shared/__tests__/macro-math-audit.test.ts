import { describe, expect, it } from "vitest";
import type { DailyCandle } from "../candles-aggregate";
import { buildMarketImpliedForecast } from "../forecast-calibration";
import { computeMarketBreadth } from "../market-breadth";
import { computeImpliedDivYieldSeries } from "../equity-risk-premium";
import {
  buildMacroRegimeIndex,
  computeMacroRegimeSeries,
  lookupMacroRegime,
  type MacroRegimePoint,
} from "../macro-regime-series";
import { computeRealYieldSnapshot } from "../real-yield-breakeven";
import type { RawBondCandidate } from "../screener-types";
import type { ZcycPoint } from "../credit-stress";

function candleSeries(startIso: string, count: number, value: (i: number) => number): DailyCandle[] {
  const base = Date.parse(`${startIso}T00:00:00Z`);
  return Array.from({ length: count }, (_, i) => {
    const date = new Date(base + i * 86_400_000).toISOString().slice(0, 10);
    const c = value(i);
    return { date, open: c, high: c, low: c, close: c };
  });
}

/** MA1 (P1 #1): зона flat считается от predicted, а не от сырой доходности 1Y. */
describe("MA1: market_implied direction from predicted", () => {
  it.each([
    [14.36, "flat"], // predicted 14.16, +0.16 к КС → внутри ±0.25
    [14.46, "up"], // predicted 14.26, +0.26 → up
    [13.94, "down"], // predicted 13.74, −0.26 → down
  ] as const)("ru01y %s при KS 14.00 → direction %s", (ru01y, direction) => {
    const draft = buildMarketImpliedForecast({ asOf: "2026-12-24", ru01yYtmPct: ru01y, keyRatePct: 14.0 });
    expect(draft.predicted_value).toBe(Number((ru01y - 0.2).toFixed(2)));
    expect(draft.direction).toBe(direction);
  });
});

/** MA2 (P1 #2): historyLimit = null отдаёт полную историю, дефолт — 252 точек. */
describe("MA2: computeMarketBreadth full history window", () => {
  const imoex = candleSeries("2025-01-01", 400, (i) => 3000 + i);

  it("default call keeps the 252-point tail; null returns all 400 points", () => {
    expect(computeMarketBreadth(imoex, {}, 25).history.length).toBe(252);
    expect(computeMarketBreadth(imoex, {}, 25, null).history.length).toBe(400);
    expect(computeMarketBreadth(imoex, {}, 25, 100).history.length).toBe(100);
  });
});

/** MA3 (P2 #4): недельный lookup сканирует [+4..−3] (без weekend-баров) и без look-ahead. */
describe("MA3: weekly lookupMacroRegime causal window", () => {
  const pointOf = (date: string): MacroRegimePoint => ({
    date, regime: "calm",
    flags: { zcycInverted: false, liquidityStress: false, brentRubShock: false, breadthCollapse: false },
    activeFlagsCount: 0,
  });

  it("Monday bar finds the LAST trading day of its own week, never next Monday (+7)", () => {
    // Реалистичный дневной индекс: понедельник ПРИСУТСТВУЕТ — exact-шорткат для W
    // не должен его возвращать вместо пятницы/четверга той же недели.
    const full = buildMacroRegimeIndex([
      pointOf("2026-03-09"), pointOf("2026-03-11"), pointOf("2026-03-13"), pointOf("2026-03-16"),
    ]);
    expect(lookupMacroRegime(full, "2026-03-09", "W")?.date).toBe("2026-03-13");
    const withoutFriday = buildMacroRegimeIndex([pointOf("2026-03-09"), pointOf("2026-03-11"), pointOf("2026-03-16")]);
    expect(lookupMacroRegime(withoutFriday, "2026-03-09", "W")?.date).toBe("2026-03-11");
    const nextMondayOnly = buildMacroRegimeIndex([pointOf("2026-03-09"), pointOf("2026-03-16")]);
    // Единственный торговый день недели — сам понедельник: скан до offset 0
    // возвращает его, но НЕ следующий понедельник (+7, недоступен).
    expect(lookupMacroRegime(nextMondayOnly, "2026-03-09", "W")?.date).toBe("2026-03-09");
    expect(lookupMacroRegime(nextMondayOnly, "2026-03-09", "W")?.date).not.toBe("2026-03-16");
  });

  it("D remains exact match", () => {
    const index = buildMacroRegimeIndex([pointOf("2026-03-11")]);
    expect(lookupMacroRegime(index, "2026-03-11", "D")?.date).toBe("2026-03-11");
    expect(lookupMacroRegime(index, "2026-03-12", "D")).toBeUndefined();
  });
});

/** MA4 (P3): liquidityStress не залипает при остановке RUSFAR. */
describe("MA4: liquidityStress freshness guard", () => {
  function regimeWithRusfarGap(totalDays: number, gapStart: number): MacroRegimePoint[] {
    const imoex = candleSeries("2026-01-01", totalDays, (i) => 3000 + i);
    // KEYRATE со строгим as-of: ряд на день раньше оси, чтобы спреды были с d1.
    const keyRate = candleSeries("2025-12-31", totalDays + 1, () => 16.0);
    const rusfar = candleSeries("2026-01-01", gapStart, () => 16.5); // спред +0.5 п.п.
    return computeMacroRegimeSeries({ imoex, keyRate, ru02y: [], ru10y: [], rusfar, brent: [], usdrub: [], breadth: [] });
  }

  it("3 stressed days → true; then 15+ days without RUSFAR → strictly false (no staleness)", () => {
    const points = regimeWithRusfarGap(20, 4);
    expect(points[3]?.flags.liquidityStress).toBe(true);
    expect(points[4]?.flags.liquidityStress).toBe(false);
    expect(points.at(-1)?.flags.liquidityStress).toBe(false);
  });
});

/** MA5 (P3): несортированный вход даёт тот же результат, что отсортированный. */
describe("MA5: sort-independence of pure inputs", () => {
  const n = 300;
  const imoex = candleSeries("2025-01-01", n, (i) => 3000 * Math.pow(1.1, i / 252));
  const mcftr = candleSeries("2025-01-01", n, (i) => 6000 * Math.pow(1.21, i / 252));

  it("computeImpliedDivYieldSeries: shuffled imoex → same series", () => {
    const shuffled = [...imoex].sort((a, b) => b.date.localeCompare(a.date));
    const sorted = computeImpliedDivYieldSeries(mcftr, imoex);
    expect(computeImpliedDivYieldSeries(mcftr, shuffled)).toEqual(sorted);
    expect(sorted.length).toBe(n - 252);
  });

  it("computeMarketBreadth: shuffled constituents → same history", () => {
    const sber = candleSeries("2025-01-01", n, (i) => 100 + (i % 17));
    const constituents = { "SBER.TQBR": [...sber].sort((a, b) => b.date.localeCompare(a.date)) };
    const reference = computeMarketBreadth(imoex, { "SBER.TQBR": sber }, 25, null);
    expect(computeMarketBreadth(imoex, constituents, 25, null).history).toEqual(reference.history);
  });
});

/** MA6 (P3): ОФЗ-ИН матчится с КБД по дюрации Маколея, fallback — срок. */
describe("MA6: linker ZCYC matching by Macaulay duration", () => {
  const AS_OF = "2026-01-15";
  const SLOPED_ZCYC: ZcycPoint[] = [
    { tenorYears: 3, ytmPercent: 15.0 },
    { tenorYears: 6.5, ytmPercent: 16.0 },
    { tenorYears: 9, ytmPercent: 17.0 },
  ];

  function linkerRow(secid: string, years: number, durationYears: number | null): RawBondCandidate {
    const matMs = Date.parse(`${AS_OF}T00:00:00Z`) + Math.round(years * 365.25) * 86_400_000;
    return {
      secid, isin: secid, shortName: `ОФЗ-ИН ${secid}`, boardId: "TQOB",
      bondType: "ОФЗ-ИН (индексируемым номиналом)", faceUnit: "RUB", faceValue: 1000,
      pricePercent: 100, lotSize: 1, listLevel: 1,
      matDate: new Date(matMs).toISOString().slice(0, 10), offerDate: null, yieldPercent: 8.0,
      durationYears, dailyVolumeRub: 10_000_000, bid: null, ask: null,
    };
  }

  it("duration 6.5 → nominal at 6.5 (16.00); duration null → fallback to maturity (~8 → 16.60)", () => {
    const withDuration = computeRealYieldSnapshot([linkerRow("SU52005RMFS5", 8, 6.5)], SLOPED_ZCYC, AS_OF, {});
    expect(withDuration.linkers[0]!.nominalZcycPct).toBeCloseTo(16.0, 2);
    const fallback = computeRealYieldSnapshot([linkerRow("SU52005RMFS5", 8, null)], SLOPED_ZCYC, AS_OF, {});
    expect(fallback.linkers[0]!.nominalZcycPct).toBeCloseTo(16.6, 2);
    expect(fallback.linkers[0]!.yearsToMaturity).toBeCloseTo(8, 0);
  });
});
