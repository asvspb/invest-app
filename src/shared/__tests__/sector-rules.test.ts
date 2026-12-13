import { describe, expect, it } from "vitest";
import { computeRs6m, trafficLight, RS_6M_RED, RS_6M_YELLOW, SECTOR_LABELS_RU, SECTOR_WATCHLIST } from "@shared/sector-rules";
import type { SectorSeriesPoint, SectorRow } from "@shared/types";

const series = (base: string, baseValue: number, last: string, lastValue: number): SectorSeriesPoint[] => [
  { date: base, value: baseValue },
  { date: last, value: lastValue },
];

describe("computeRs6m — относительная сила за 6 мес", () => {
  it("сектор +5% против IMOEX +15% → −10 п.п.", () => {
    const r = computeRs6m(
      series("2026-06-02", 100, "2026-12-02", 105),
      series("2026-06-02", 100, "2026-12-02", 115),
    );
    expect(r.rsPercent).toBeCloseTo(-10, 2);
    expect(r.coverageDays).toBe(183);
    expect(r.to).toBe("2026-12-02");
  });

  it("история короче 180 дней → null", () => {
    const r = computeRs6m(
      series("2026-10-02", 100, "2026-12-02", 105),
      series("2026-10-02", 100, "2026-12-02", 115),
    );
    expect(r.rsPercent).toBeNull();
    expect(r.coverageDays).toBe(61);
  });

  it("нет общих дат → null", () => {
    const r = computeRs6m(
      series("2026-06-02", 100, "2026-12-01", 105),
      series("2026-06-02", 100, "2026-12-02", 115),
    );
    expect(r.rsPercent).toBeNull();
  });
});

const row = (over: Partial<SectorRow>): Pick<SectorRow, "rs_6m" | "margin_streak" | "regulatory_flag"> => ({
  rs_6m: 0,
  margin_streak: 0,
  regulatory_flag: 0,
  ...over,
});

describe("trafficLight — правила цвета", () => {
  it("RS −12 и маржа 1 квартал → yellow с причиной RS", () => {
    const s = trafficLight({ row: row({ rs_6m: -12, margin_streak: 1 }), previousColor: "yellow" });
    expect(s.color).toBe("yellow");
    expect(s.reasons.join(" ")).toContain("RS -12%");
  });

  it("RS −12 и маржа 2 квартала → red", () => {
    expect(trafficLight({ row: row({ rs_6m: -12, margin_streak: 2 }), previousColor: "red" }).color).toBe("red");
  });

  it("RS в жёлтой зоне → yellow", () => {
    const s = trafficLight({ row: row({ rs_6m: RS_6M_YELLOW - 1 }), previousColor: "green" });
    expect(s.color).toBe("yellow");
  });

  it("всё в норме → green", () => {
    expect(trafficLight({ row: row({ rs_6m: -1 }), previousColor: "green" }).color).toBe("green");
  });

  it("нет данных RS → yellow «мало данных»", () => {
    const s = trafficLight({ row: row({ rs_6m: null }), previousColor: "yellow" });
    expect(s.color).toBe("yellow");
    expect(s.reasons.join(" ")).toContain("мало данных");
  });

  it("регуляторный флаг → red немедленно, не provisional", () => {
    const s = trafficLight({ row: row({ rs_6m: 5, regulatory_flag: 1 }), previousColor: "green" });
    expect(s.color).toBe("red");
    expect(s.provisional).toBe(false);
    expect(s.reasons.join(" ")).toContain("регуляторное");
  });

  it("смена цвета → provisional до второго замера", () => {
    const changed = trafficLight({ row: row({ rs_6m: RS_6M_RED - 1, margin_streak: 2 }), previousColor: "green" });
    expect(changed.color).toBe("red");
    expect(changed.provisional).toBe(true);
    const stable = trafficLight({ row: row({ rs_6m: RS_6M_RED - 1, margin_streak: 2 }), previousColor: "red" });
    expect(stable.provisional).toBe(false);
  });

  it("первый замер без предыдущего цвета → provisional", () => {
    expect(trafficLight({ row: row({ rs_6m: 2 }), previousColor: null }).provisional).toBe(true);
  });
});

describe("лист секторов — состав и словарь", () => {
  it("в листе есть химия и недвижимость, телеком не возвращён", () => {
    const tickers = SECTOR_WATCHLIST.map((s) => s.moexTicker);
    expect(tickers).toContain("MOEXCH");
    expect(tickers).toContain("MREFTR");
    expect(tickers).not.toContain("MOEXTL");
  });

  it("ключи и тикеры уникальны, у каждого сектора есть русское название", () => {
    const keys = SECTOR_WATCHLIST.map((s) => s.key);
    const tickers = SECTOR_WATCHLIST.map((s) => s.moexTicker);
    expect(new Set(keys).size).toBe(keys.length);
    expect(new Set(tickers).size).toBe(tickers.length);
    for (const sector of SECTOR_WATCHLIST) {
      expect(SECTOR_LABELS_RU[sector.key]).toBeTruthy();
    }
    expect(Object.keys(SECTOR_LABELS_RU).sort()).toEqual([...keys].sort());
  });
});

describe("провизорность при короткой истории", () => {
  it("rs === null и coverageDays 42 → provisional с причиной 42/180 (даже при previousColor yellow)", () => {
    const s = trafficLight({
      row: row({ rs_6m: null }), previousColor: "yellow", coverageDays: 42,
    });
    expect(s.color).toBe("yellow");
    expect(s.provisional).toBe(true);
    expect(s.reasons.join(" ")).toContain("42/180");
  });

  it("регуляторный флаг сильнее провизорности", () => {
    const s = trafficLight({
      row: row({ rs_6m: null, regulatory_flag: 1 }), previousColor: "yellow", coverageDays: 42,
    });
    expect(s.color).toBe("red");
    expect(s.provisional).toBe(false);
  });

  it("без coverageDays — прежняя формулировка причины", () => {
    const s = trafficLight({ row: row({ rs_6m: null }), previousColor: null });
    expect(s.reasons.join(" ")).toContain("истории меньше 6 месяцев");
  });
});
