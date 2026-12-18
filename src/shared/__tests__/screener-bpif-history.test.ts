import { describe, expect, it } from "vitest";
import {
  alignBpifHistory,
  computeBpifHistorySummary,
  convertInavToRub,
  rangeFromDate,
  toBpifHistoryChart,
  type BpifHistoryResponse,
} from "@shared/screener-bpif-history";

function response(overrides: Partial<BpifHistoryResponse> = {}): BpifHistoryResponse {
  return {
    secid: "TEST",
    inavId: "TESTA",
    inavCurrency: "RUB",
    inavFxConverted: false,
    benchmarkId: "RUSFARIND",
    benchmarkLabel: "RUSFAR",
    price: [],
    inav: [],
    benchmark: [],
    ...overrides,
  };
}

describe("screener-bpif-history: FX-конвертация iNAV", () => {
  it("пересчитывает CNY в ₽ по последнему курсу ≤ даты и отсекает лаг > 14 дн.", () => {
    const points = [
      { date: "2026-12-10", close: 11.4 },
      { date: "2026-12-14", close: 11.5 },
      { date: "2026-12-29", close: 11.6 },
    ];
    const fx = [
      { rateDate: "2026-12-11", rate: 12.4 },
      { rateDate: "2026-12-14", rate: 12.5 },
    ];
    const out = convertInavToRub(points, fx);
    expect(out).toEqual([
      { date: "2026-12-14", close: 143.75 },
    ]);
  });

  it("без курсов ЦБ возвращает пустой ряд (никакой ложной шкалы)", () => {
    expect(convertInavToRub([{ date: "2026-12-10", close: 11.4 }], [])).toEqual([]);
  });
});

describe("screener-bpif-history: выравнивание и окно", () => {
  it("rangeFromDate отсекает по календарным дням", () => {
    expect(rangeFromDate("2026-12-18", "1m")).toBe("2026-11-18");
    expect(rangeFromDate("2026-12-18", "3m")).toBe("2026-09-18");
    expect(rangeFromDate("2026-12-18", "6m")).toBe("2026-06-19");
    expect(rangeFromDate("2026-12-18", "1y")).toBe("2025-12-18");
  });

  it("alignBpifHistory: as-of iNAV/бенчмарк, премия и отсечение окна", () => {
    const data = response({
      price: [
        { date: "2026-09-01", close: 1.0 },
        { date: "2026-12-17", close: 2.162 },
        { date: "2026-12-18", close: 2.16 },
      ],
      inav: [
        { date: "2026-09-01", close: 1.0 },
        { date: "2026-12-17", close: 2.1593 },
        { date: "2026-12-18", close: 2.1595 },
      ],
      benchmark: [
        { date: "2026-08-20", close: 100 },
        { date: "2026-12-17", close: 115.49 },
        { date: "2026-12-18", close: 115.5 },
      ],
    });
    const rows = alignBpifHistory(data, "1m");
    expect(rows).toHaveLength(2);
    expect(rows[0]?.date).toBe("2026-12-17");
    expect(rows[0]?.premiumPct).toBe(0.13);
    expect(rows[0]?.benchmark).toBe(115.49);
    expect(rows[1]?.premiumPct).toBe(0.02);
  });

  it("alignBpifHistory: протухший бенчмарк (лаг > 7 дн.) → null", () => {
    const data = response({
      price: [{ date: "2026-12-18", close: 10 }],
      inav: [{ date: "2026-12-18", close: 10 }],
      benchmark: [{ date: "2026-12-01", close: 100 }],
    });
    const rows = alignBpifHistory(data, "1m");
    expect(rows[0]?.benchmark).toBeNull();
    expect(rows[0]?.premiumPct).toBe(0);
  });
});

describe("screener-bpif-history: сводка и ряды графика", () => {
  const rows = alignBpifHistory(response({
    price: [
      { date: "2026-11-17", close: 100 },
      { date: "2026-12-17", close: 110 },
    ],
    inav: [
      { date: "2026-11-17", close: 100 },
      { date: "2026-12-17", close: 108 },
    ],
    benchmark: [
      { date: "2026-11-17", close: 200 },
      { date: "2026-12-17", close: 209 },
    ],
  }), "1m");

  it("summary: доходности, TD и статистика премии", () => {
    const s = computeBpifHistorySummary(rows);
    expect(s).not.toBeNull();
    expect(s?.priceReturnPct).toBe(10);
    expect(s?.inavReturnPct).toBe(8);
    expect(s?.benchmarkReturnPct).toBe(4.5);
    expect(s?.trackingDiffPp).toBe(5.5);
    expect(s?.latestPremiumPct).toBe(1.85);
    expect(s?.minPremiumPct).toBe(0);
    expect(s?.maxPremiumPct).toBe(1.85);
    expect(s?.days).toBe(2);
    expect(s?.firstDate).toBe("2026-11-17");
  });

  it("toBpifHistoryChart: ₽ — бенчмарк к старту фонда; % — все ряды от 0", () => {
    const priceMode = toBpifHistoryChart(rows, "price");
    expect(priceMode.price[0]?.value).toBe(100);
    expect(priceMode.benchmark[0]?.value).toBe(100);
    expect(priceMode.benchmark[1]?.value).toBeCloseTo(104.5, 4);
    const returnMode = toBpifHistoryChart(rows, "return");
    expect(returnMode.price.map((p) => p.value)).toEqual([0, 10]);
    expect(returnMode.inav.map((p) => p.value)).toEqual([0, 8]);
    expect(returnMode.benchmark.map((p) => p.value)).toEqual([0, 4.5]);
  });
});
