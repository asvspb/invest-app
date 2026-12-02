import { describe, expect, it } from "vitest";
import { calculateRetailMetrics } from "@shared/retail-metrics";

describe("calculateRetailMetrics — базовая сделка", () => {
  const m = calculateRetailMetrics(1_000_000, 500_000, 150_000, 12);

  it("прибыль 350 000 ₽", () => {
    expect(m.profit).toBe(350_000);
  });

  it("наценка 70%, маржа 35%", () => {
    expect(m.markup).toBeCloseTo(70, 6);
    expect(m.margin).toBeCloseTo(35, 6);
  });

  it("ROI и годовая доходность ≈ 53.846%", () => {
    expect(m.roi).toBeCloseTo(53.8461538, 5);
    expect(m.yearlyYield).toBeCloseTo(53.8461538, 5);
  });
});

describe("calculateRetailMetrics — период", () => {
  it("6 месяцев: ROI тот же, годовая удваивается", () => {
    const m = calculateRetailMetrics(1_000_000, 500_000, 150_000, 6);
    expect(m.roi).toBeCloseTo(53.8461538, 5);
    expect(m.yearlyYield).toBeCloseTo(107.6923077, 5);
  });
});

describe("calculateRetailMetrics — убыток", () => {
  it("отрицательная прибыль даёт отрицательные метрики", () => {
    const m = calculateRetailMetrics(100_000, 150_000, 0, 12);
    expect(m.profit).toBe(-50_000);
    expect(m.markup).toBeCloseTo(-33.3333333, 5);
    expect(m.margin).toBeCloseTo(-50, 6);
    expect(m.roi).toBeCloseTo(-33.3333333, 5);
  });
});

describe("calculateRetailMetrics — нулевые знаменатели", () => {
  it("cost = 0 → наценка 0", () => {
    expect(calculateRetailMetrics(100_000, 0, 0, 12).markup).toBe(0);
  });

  it("revenue = 0 → маржа 0", () => {
    expect(calculateRetailMetrics(0, 100_000, 0, 12).margin).toBe(0);
  });

  it("cost = expenses = 0 → ROI 0", () => {
    expect(calculateRetailMetrics(100_000, 0, 0, 12).roi).toBe(0);
  });

  it("period = 0 → годовая доходность 0", () => {
    expect(calculateRetailMetrics(1_000_000, 500_000, 0, 0).yearlyYield).toBe(0);
  });
});
