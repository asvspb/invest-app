import { describe, expect, it } from "vitest";
import { computeRs6m, trafficLight, RS_6M_RED, RS_6M_YELLOW } from "@shared/sector-rules";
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
