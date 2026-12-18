import { describe, expect, it } from "vitest";
import {
  BOND_HISTORY_UI_TEXT,
  computeBondHistorySummary,
  computeRangeFromDate,
  formatFaceUnit,
  normalizeFaceUnit,
  parseBondHistoryPage,
  toBondParSeries,
  toBondPriceSeries,
  toBondYtmSeries,
  type BondHistoryPoint,
} from "@shared/bond-history";

/** ISS `/history/` page as returned with `history.columns=...` (subset, order matters). */
const HISTORY_COLUMNS = [
  "TRADEDATE", "TRADINGSESSION", "OPEN", "HIGH", "LOW", "CLOSE",
  "LEGALCLOSEPRICE", "WAPRICE", "FACEVALUE", "FACEUNIT", "YIELDCLOSE", "VOLUME", "VALUE",
];

function page(rows: unknown[][]): unknown {
  return { history: { columns: HISTORY_COLUMNS, data: rows }, "history.cursor": { columns: [], data: [] } };
}

function row(overrides: Partial<Record<string, unknown>> = {}): unknown[] {
  const base: Record<string, unknown> = {
    TRADEDATE: "2026-12-17", TRADINGSESSION: 3, OPEN: 49.878, HIGH: 49.899, LOW: 49.55,
    CLOSE: 49.649, LEGALCLOSEPRICE: 49.649, WAPRICE: 49.8, FACEVALUE: 1000,
    FACEUNIT: "RUB", YIELDCLOSE: 16.89, VOLUME: 3841956, VALUE: 1908730595.28,
  };
  return HISTORY_COLUMNS.map((key) => (key in overrides ? overrides[key] : base[key]));
}

const point = (overrides: Partial<BondHistoryPoint> = {}): BondHistoryPoint => ({
  date: "2026-12-17", open: 49.878, high: 49.899, low: 49.55, close: 49.649,
  faceValue: 1000, faceUnit: "RUB", ytm: 16.89, volume: 3841956, valueRub: 1908730595.28,
  ...overrides,
});

describe("bond-history: парсинг страницы ISS", () => {
  it("1. SU26238RMFS4: первая строка 2021-06-23, close 99.6, YTM 7.27", () => {
    const parsed = parseBondHistoryPage(page([
      row({ TRADEDATE: "2021-06-23", OPEN: 99.6, HIGH: 99.6, LOW: 99.6, CLOSE: 99.6,
        LEGALCLOSEPRICE: 99.6, WAPRICE: 99.6, YIELDCLOSE: 7.27, VOLUME: 79974,
        VALUE: 79654104 }),
    ]));
    expect(parsed.rawRowCount).toBe(1);
    expect(parsed.points).toHaveLength(1);
    const p = parsed.points[0] as BondHistoryPoint;
    expect(p.date).toBe("2021-06-23");
    expect(p.close).toBe(99.6);
    expect(p.ytm).toBe(7.27);
    expect(p.faceUnit).toBe("RUB");
  });

  it("2. TRADINGSESSION != 3 пропускается, rawRowCount считает исходные строки", () => {
    const parsed = parseBondHistoryPage(page([
      row({ TRADEDATE: "2026-12-15", TRADINGSESSION: 2 }),
      row({ TRADEDATE: "2026-12-16" }),
    ]));
    expect(parsed.rawRowCount).toBe(2);
    expect(parsed.points.map((p) => p.date)).toEqual(["2026-12-16"]);
  });

  it("3. Неликвидный день: OHL null → плоский бар O=H=L=C из LEGALCLOSEPRICE", () => {
    const parsed = parseBondHistoryPage(page([
      row({ OPEN: null, HIGH: null, LOW: null, CLOSE: null, LEGALCLOSEPRICE: 99.25, WAPRICE: 99.1 }),
    ]));
    const p = parsed.points[0] as BondHistoryPoint;
    expect(p.close).toBe(99.25);
    expect([p.open, p.high, p.low]).toEqual([99.25, 99.25, 99.25]);
  });

  it("4. Грязные HIGH/LOW нормализуются (high = max, low = min всех четырёх)", () => {
    const parsed = parseBondHistoryPage(page([
      row({ OPEN: 100, HIGH: 99, LOW: 101, CLOSE: 102 }),
    ]));
    const p = parsed.points[0] as BondHistoryPoint;
    expect(p.high).toBe(102);
    expect(p.low).toBe(99);
  });
});

describe("bond-history: единицы и валюта", () => {
  it("5. ОФЗ-ИН: 96.75% × 1001.81 → 93.056% × 1784.08; в ₽ +71.29%, faceValueChanged", () => {
    const parsed = parseBondHistoryPage(page([
      row({ TRADEDATE: "2018-04-04", OPEN: 99, HIGH: 99, LOW: 96.4, CLOSE: 96.75,
        LEGALCLOSEPRICE: 96.75, FACEVALUE: 1001.81, YIELDCLOSE: 2.9 }),
      row({ TRADEDATE: "2026-12-17", OPEN: 93.1, HIGH: 93.3, LOW: 92.9, CLOSE: 93.056,
        LEGALCLOSEPRICE: 93.056, FACEVALUE: 1784.08, YIELDCLOSE: 9.33 }),
    ]));
    expect(parsed.points).toHaveLength(2);
    const summary = computeBondHistorySummary(parsed.points, "currency");
    if (!summary) throw new Error("summary missing");
    expect(summary.firstFaceValue).toBeCloseTo(1001.81, 2);
    expect(summary.lastFaceValue).toBeCloseTo(1784.08, 2);
    expect(summary.faceValueChanged).toBe(true);
    expect(summary.startPrice).toBeCloseTo(969.25, 2);
    expect(summary.lastPrice).toBeCloseTo(1660.19, 2);
    expect(summary.changePct).toBeCloseTo(71.29, 1);
    const pctSummary = computeBondHistorySummary(parsed.points, "pct");
    if (!pctSummary) throw new Error("pct summary missing");
    expect(pctSummary.faceValueChanged).toBe(true);
  });

  it("6. formatFaceUnit: RUB/SUR → ₽, CNY → CNY", () => {
    expect(normalizeFaceUnit("sur")).toBe("RUB");
    expect(normalizeFaceUnit(" RUB ")).toBe("RUB");
    expect(normalizeFaceUnit(null)).toBe("RUB");
    expect(formatFaceUnit("SUR")).toBe("₽");
    expect(formatFaceUnit("RUB")).toBe("₽");
    expect(formatFaceUnit("CNY")).toBe("CNY");
    expect(formatFaceUnit(null)).toBe("₽");
  });
});

describe("bond-history: YTM и сводка", () => {
  it("7. toBondYtmSeries: null/0/-61.67/250 → whitespace без поля value", () => {
    const series = toBondYtmSeries([
      point({ date: "2026-12-10", ytm: null }),
      point({ date: "2026-12-11", ytm: 0 }),
      point({ date: "2026-12-12", ytm: -61.67 }),
      point({ date: "2026-12-13", ytm: 250 }),
      point({ date: "2026-12-14", ytm: 16.89 }),
    ]);
    expect(series).toHaveLength(5);
    for (const item of series.slice(0, 4)) {
      expect(item).toEqual({ time: expect.any(String) });
      expect("value" in item).toBe(false);
    }
    expect(series[4]).toEqual({ time: "2026-12-14", value: 16.89 });
  });

  it("8. computeBondHistorySummary: пустой массив → null; без YTM → hasYtm=false", () => {
    expect(computeBondHistorySummary([], "pct")).toBeNull();
    const summary = computeBondHistorySummary([
      point({ date: "2026-12-01", close: 101, ytm: null }),
      point({ date: "2026-12-02", close: 99, ytm: null }),
    ], "pct");
    if (!summary) throw new Error("summary missing");
    expect(summary.hasYtm).toBe(false);
    expect(summary.ytmCoveragePct).toBe(0);
    expect(summary.distanceFromParPp).toBeCloseTo(-1, 6);
    expect(summary.tradingDays).toBe(2);
    expect(summary.minPrice).toBe(99);
    expect(summary.maxPrice).toBe(101);
    expect(summary.changePct).toBeCloseTo(-1.9802, 3);
  });

  it("8b. Прогрев номинала: первая строка без FACEVALUE наследует carry; parSeries в ₽", () => {
    const parsed = parseBondHistoryPage(
      page([row({ FACEVALUE: null, FACEUNIT: null, CLOSE: 100 })]),
      1000,
      "CNY",
    );
    const p = parsed.points[0] as BondHistoryPoint;
    expect(p.faceValue).toBe(1000);
    expect(p.faceUnit).toBe("CNY");
    expect(toBondParSeries(parsed.points)).toEqual([{ time: "2026-12-17", value: 1000 }]);
    const { candles, line } = toBondPriceSeries(parsed.points, "currency");
    expect(candles[0]?.close).toBe(1000);
    expect(line[0]).toEqual({ time: "2026-12-17", value: 1000 });
  });

  it("8c. computeRangeFromDate: all → null, 3y/1y/6m отсчитываются назад", () => {
    expect(computeRangeFromDate("2026-12-17", "all")).toBeNull();
    expect(computeRangeFromDate("2026-12-17", "3y")).toBe("2023-12-17");
    expect(computeRangeFromDate("2026-12-17", "1y")).toBe("2025-12-17");
    expect(computeRangeFromDate("2026-12-17", "6m")).toBe("2026-06-17");
    expect(computeRangeFromDate("bad", "1y")).toBeNull();
  });

  it("8d. BOND_HISTORY_UI_TEXT: все подписи на месте", () => {
    expect(BOND_HISTORY_UI_TEXT.TITLE).toContain("Динамика тела");
    expect(BOND_HISTORY_UI_TEXT.UNIT_PCT).toBe("% от номинала");
    expect(BOND_HISTORY_UI_TEXT.CHART_CANDLES).toBe("Свечи");
    expect(BOND_HISTORY_UI_TEXT.RANGE_ALL).toBe("С выпуска");
    expect(BOND_HISTORY_UI_TEXT.UNIT_RUB).toBe("₽ (ЦБ)");
  });
});

describe("bond-history: режим ₽ (ЦБ) для валютных облигаций", () => {
  const fxPoints = (): BondHistoryPoint[] => [
    point({ date: "2026-12-15", open: 89, high: 91, low: 88, close: 90, faceUnit: "USD", fxRate: 80 }),
    point({ date: "2026-12-16", open: 92, high: 96, low: 91, close: 95, faceUnit: "USD", fxRate: 85 }),
    point({ date: "2026-12-17", open: 94, high: 95, low: 93, close: 94, faceUnit: "USD", fxRate: null }),
  ];

  it("9. toBondPriceSeries('rub'): O/H/L/C × номинал/100 × курс ЦБ до 2 знаков; без курса — whitespace", () => {
    const { candles, line } = toBondPriceSeries(fxPoints(), "rub");
    expect(candles).toHaveLength(2);
    expect(candles[0]).toEqual({ time: "2026-12-15", open: 71200, high: 72800, low: 70400, close: 72000 });
    expect(candles[1]).toEqual({ time: "2026-12-16", open: 78200, high: 81600, low: 77350, close: 80750 });
    expect(line).toEqual([
      { time: "2026-12-15", value: 72000 },
      { time: "2026-12-16", value: 80750 },
      { time: "2026-12-17" },
    ]);
    expect("value" in (line[2] as object)).toBe(false);
  });

  it("10. toBondParSeries('rub'): номинал × курс ЦБ, точки без курса отбрасываются", () => {
    expect(toBondParSeries(fxPoints(), "rub")).toEqual([
      { time: "2026-12-15", value: 80000 },
      { time: "2026-12-16", value: 85000 },
    ]);
    expect(toBondParSeries(fxPoints())).toHaveLength(3);
  });

  it("11. Сводка в 'rub': цены/номинал в ₽, isFx, hasRubFx, lastFxRate", () => {
    const summary = computeBondHistorySummary(fxPoints(), "rub");
    if (!summary) throw new Error("summary missing");
    expect(summary.currencyLabel).toBe("₽");
    expect(summary.startPrice).toBe(72000);
    expect(summary.lastPrice).toBe(80750);
    expect(summary.changeAbs).toBe(8750);
    expect(summary.changePct).toBeCloseTo(12.1528, 3);
    expect(summary.minPrice).toBe(72000);
    expect(summary.maxPrice).toBe(80750);
    expect(summary.firstFaceValue).toBe(80000);
    expect(summary.lastFaceValue).toBe(85000);
    expect(summary.isFx).toBe(true);
    expect(summary.hasRubFx).toBe(true);
    expect(summary.lastFxRate).toBe(85);
  });

  it("12. Рублёвая бумага: isFx=false, hasRubFx=false; без курсов rub-сводка → null", () => {
    const rub = computeBondHistorySummary([point()], "currency");
    if (!rub) throw new Error("summary missing");
    expect(rub.isFx).toBe(false);
    expect(rub.hasRubFx).toBe(false);
    expect(computeBondHistorySummary(fxPoints(), "rub")?.hasRubFx).toBe(true);
    const noFx = [point({ faceUnit: "USD", fxRate: null })];
    expect(computeBondHistorySummary(noFx, "rub")).toBeNull();
    expect(computeBondHistorySummary(noFx, "currency")?.hasRubFx).toBe(false);
    expect(computeBondHistorySummary(noFx, "currency")?.lastFxRate).toBeNull();
  });
});
