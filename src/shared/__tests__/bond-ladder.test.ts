import { describe, expect, it } from "vitest";
import type { BondIssDetails } from "../bond-moex";
import { calculateLadder, type LadderRungInput } from "../bond-ladder";

function bond(overrides: Partial<BondIssDetails> = {}): BondIssDetails {
  return {
    secid: "X",
    isin: "RU0000000001",
    shortName: "X",
    name: "X",
    boardId: "TQOB",
    faceValue: 1000,
    bondType: "Облигация с фиксированным (известным) купоном",
    faceUnit: "RUB",
    currencyId: "SUR",
    lotSize: 1,
    pricePercent: 100,
    priceSource: "LAST",
    quoteTime: null,
    accruedInt: 0,
    yieldPercent: 12,
    couponPercent: 8.5,
    couponPeriodDays: 182,
    matDate: "2027-01-01",
    offerDate: null,
    coupons: [],
    hasAmortization: false,
    hasUnknownCoupons: false,
    lastCouponDate: null,
    ...overrides,
  };
}

function rung(
  index: number,
  targetDate: string,
  selected: BondIssDetails,
  ytmPercent = 12,
): LadderRungInput {
  return { index, targetDate, bond: selected, ytmPercent, lotSize: selected.lotSize };
}

function manualRung(
  index: number,
  selected: BondIssDetails,
  quantity: number,
  overrides: Partial<LadderRungInput> = {},
): LadderRungInput {
  return {
    index,
    targetDate: selected.matDate ?? "2026-12-01",
    bond: selected,
    ytmPercent: 12,
    lotSize: selected.lotSize,
    isManual: true,
    manualId: `manual-${index}`,
    fixedQuantity: quantity,
    buyPricePercent: selected.pricePercent ?? 100,
    buyNkd: selected.accruedInt,
    buyDate: "2026-01-01",
    commissionPercent: 0,
    ...overrides,
  };
}

describe("calculateLadder", () => {
  it("кейс 1: 3 ступени, 1 млн, купоны 100 ₽/год", () => {
    const result = calculateLadder({
      capital: 1_000_000,
      rungCount: 3,
      startDate: "2026-01-01",
      brokerCommissionPercent: 0,
      noTax: false,
      rungs: [
        rung(1, "2027-01-01", bond({
          matDate: "2027-01-01",
          coupons: [{ date: "2027-01-01", valueRub: 100 }],
        })),
        rung(2, "2028-01-01", bond({
          secid: "Y", isin: "RU0000000002", matDate: "2028-01-01",
          coupons: [
            { date: "2027-01-01", valueRub: 100 },
            { date: "2028-01-01", valueRub: 100 },
          ],
        })),
        rung(3, "2029-01-01", bond({
          secid: "Z", isin: "RU0000000003", matDate: "2029-01-01",
          coupons: [
            { date: "2027-01-01", valueRub: 100 },
            { date: "2028-01-01", valueRub: 100 },
            { date: "2029-01-01", valueRub: 100 },
          ],
        })),
      ],
      unfilled: [],
    });

    expect(result.totalInvested).toBeCloseTo(999_000, 2);
    expect(result.leftoverCash).toBeCloseTo(1_000, 2);
    expect(result.totalCoupons).toBeCloseTo(199_800, 2);
    expect(result.taxAmount).toBeCloseTo(25_974, 2);
    expect(result.netProfit).toBeCloseTo(173_826, 2);
    expect(result.yearTaxes.map((row) => row.year)).toEqual([2027, 2028, 2029]);
  });

  it("кейс 2: НДФЛ агрегируется по портфелю, а не по ступеням", () => {
    const result = calculateLadder({
      capital: 30_000_000,
      rungCount: 2,
      startDate: "2026-01-01",
      brokerCommissionPercent: 0,
      noTax: false,
      rungs: [
        rung(1, "2027-01-01", bond({
          secid: "A", isin: "RU000000000A",
          coupons: [{ date: "2027-01-01", valueRub: 100 }],
        })),
        rung(2, "2027-01-01", bond({
          secid: "B", isin: "RU000000000B",
          coupons: [{ date: "2027-01-01", valueRub: 100 }],
        })),
      ],
      unfilled: [],
    });

    expect(result.totalCoupons).toBeCloseTo(3_000_000, 2);
    expect(result.yearTaxes).toHaveLength(1);
    expect(result.taxAmount).toBeCloseTo(402_000, 2);
    expect(result.netProfit).toBeCloseTo(2_598_000, 2);
  });

  it("кейс 3: незаполненная ступень остаётся в unfilled и cash", () => {
    const result = calculateLadder({
      capital: 300_000,
      rungCount: 3,
      startDate: "2026-01-01",
      brokerCommissionPercent: 0,
      noTax: false,
      rungs: [
        rung(1, "2027-01-01", bond()),
        rung(3, "2029-01-01", bond({
          secid: "Y", isin: "RU0000000002", matDate: "2029-01-01",
        })),
      ],
      unfilled: [{ targetDate: "2028-01-01", reason: "Нет бумаг в окне ±90 дней" }],
    });

    expect(result.rungs).toHaveLength(2);
    expect(result.unfilled).toHaveLength(1);
    expect(result.totalInvested).toBeCloseTo(200_000, 2);
    expect(result.leftoverCash).toBeCloseTo(100_000, 2);
  });

  it("кейс 4: капитала меньше одного лота", () => {
    const result = calculateLadder({
      capital: 500,
      rungCount: 1,
      startDate: "2026-01-01",
      brokerCommissionPercent: 0,
      noTax: false,
      rungs: [rung(1, "2027-01-01", bond({ faceValue: 10_000 }))],
      unfilled: [],
    });

    expect(result.rungs).toHaveLength(0);
    expect(result.unfilled[0]?.reason).toContain("1 лота");
    expect(result.totalInvested).toBe(0);
    expect(result.leftoverCash).toBe(500);
  });

  it("кейс 5: 2 года, дисконт, НКД и комиссия 0,3%", () => {
    const result = calculateLadder({
      capital: 20_000,
      rungCount: 2,
      startDate: "2026-01-01",
      brokerCommissionPercent: 0.3,
      noTax: false,
      rungs: [
        rung(1, "2027-01-01", bond({
          pricePercent: 95,
          accruedInt: 10,
          matDate: "2027-01-01",
          coupons: [{ date: "2027-01-01", valueRub: 50 }],
        })),
        rung(2, "2028-01-01", bond({
          secid: "Y", isin: "RU0000000002", matDate: "2028-01-01",
          coupons: [
            { date: "2027-01-01", valueRub: 80 },
            { date: "2028-01-01", valueRub: 80 },
          ],
        })),
      ],
      unfilled: [],
    });

    expect(result.totalInvested).toBeCloseTo(18_655.8, 2);
    expect(result.leftoverCash).toBeCloseTo(1_344.2, 2);
    expect(result.profitBeforeTax).toBeCloseTo(2_284.2, 2);
    expect(result.taxAmount).toBeCloseTo(296.95, 2);
    expect(result.netProfit).toBeCloseTo(1_987.25, 2);
    const yearTaxes = result.yearTaxes.map((row) => row.taxAmount);
    expect(yearTaxes[0]).toBeCloseTo(206.86, 2);
    expect(yearTaxes[1]).toBeCloseTo(90.09, 2);
  });

  it("предупреждает об оферте, амортизации и неполном графике", () => {
    const result = calculateLadder({
      capital: 100_000,
      rungCount: 1,
      startDate: "2026-01-01",
      brokerCommissionPercent: 0,
      noTax: false,
      rungs: [rung(1, "2027-01-01", bond({
        offerDate: "2026-06-01",
        hasAmortization: true,
        lastCouponDate: "2026-06-01",
      }))],
      unfilled: [],
    });

    const warnings = result.rungs[0]?.warnings.join(" ") ?? "";
    expect(warnings).toContain("оферта 2026-06-01");
    expect(warnings).toContain("Амортизация");
    expect(warnings).toContain("График купонов заканчивается 2026-06-01");
  });

  it("noTax обнуляет налог", () => {
    const result = calculateLadder({
      capital: 1_000_000,
      rungCount: 1,
      startDate: "2026-01-01",
      brokerCommissionPercent: 0,
      noTax: true,
      rungs: [rung(1, "2027-01-01", bond({
        coupons: [{ date: "2027-01-01", valueRub: 100 }],
      }))],
      unfilled: [],
    });

    expect(result.taxAmount).toBe(0);
    expect(result.yearTaxes.every((row) => row.taxAmount === 0)).toBe(true);
  });

  it("средневзвешенная YTM считается по вложенному капиталу", () => {
    const result = calculateLadder({
      capital: 200_000,
      rungCount: 2,
      startDate: "2026-01-01",
      brokerCommissionPercent: 0,
      noTax: true,
      rungs: [
        rung(1, "2027-01-01", bond(), 10),
        rung(2, "2028-01-01", bond({ secid: "Y", isin: "RU0000000002", matDate: "2028-01-01" }), 20),
      ],
      unfilled: [],
    });

    expect(result.averageYieldPercent).toBeCloseTo(15, 2);
  });

  it("кейс 1 v3: ручная ступень + 3 авто делят остаток капитала", () => {
    const manualBond = bond({
      secid: "M", isin: "RU00000000M1", matDate: "2026-12-01",
      coupons: [{ date: "2026-12-01", valueRub: 100 }],
    });
    const auto = (secid: string, isin: string, matDate: string, dates: string[]) =>
      bond({
        secid, isin, matDate,
        coupons: dates.map((date) => ({ date, valueRub: 100 })),
      });

    const result = calculateLadder({
      capital: 1_000_000,
      rungCount: 3,
      startDate: "2026-01-01",
      brokerCommissionPercent: 0,
      noTax: false,
      rungs: [
        manualRung(1, manualBond, 100),
        rung(2, "2027-01-01", auto("A", "RU00000000A1", "2027-01-01", ["2027-01-01"])),
        rung(3, "2028-01-01", auto("B", "RU00000000B1", "2028-01-01", ["2027-01-01", "2028-01-01"])),
        rung(4, "2029-01-01", auto("C", "RU00000000C1", "2029-01-01", ["2027-01-01", "2028-01-01", "2029-01-01"])),
      ],
      unfilled: [],
    });

    expect(result.totalInvested).toBeCloseTo(1_000_000, 2);
    expect(result.leftoverCash).toBeCloseTo(0, 2);
    expect(result.overBudget).toBe(0);
    expect(result.profitBeforeTax).toBeCloseTo(190_000, 2);
    expect(result.taxAmount).toBeCloseTo(24_700, 2);
    expect(result.netProfit).toBeCloseTo(165_300, 2);
  });

  it("кейс 2 v3: ручная ступень съедает весь капитал", () => {
    const result = calculateLadder({
      capital: 100_000,
      rungCount: 1,
      startDate: "2026-01-01",
      brokerCommissionPercent: 0,
      noTax: false,
      rungs: [manualRung(1, bond({
        matDate: "2026-12-01",
        coupons: [{ date: "2026-12-01", valueRub: 100 }],
      }), 100)],
      unfilled: [],
    });

    expect(result.totalInvested).toBeCloseTo(100_000, 2);
    expect(result.leftoverCash).toBe(0);
    expect(result.profitBeforeTax).toBeCloseTo(10_000, 2);
    expect(result.netProfit).toBeCloseTo(8_700, 2);
  });

  it("кейс 3 v3: ручная ступень дороже капитала — overBudget", () => {
    const result = calculateLadder({
      capital: 100_000,
      rungCount: 0,
      startDate: "2026-01-01",
      brokerCommissionPercent: 0,
      noTax: false,
      rungs: [manualRung(1, bond({
        matDate: "2026-12-01",
        coupons: [{ date: "2026-12-01", valueRub: 100 }],
      }), 150)],
      unfilled: [],
    });

    expect(result.overBudget).toBeCloseTo(50_000, 2);
    expect(result.leftoverCash).toBe(0);
    expect(result.profitBeforeTax).toBeCloseTo(15_000, 2);
    expect(result.taxAmount).toBeCloseTo(1_950, 2);
    expect(result.warnings.some((w) => w.includes("превышают капитал"))).toBe(true);
  });

  it("кейс 4 v3: две ручные ступени — прогрессия НДФЛ по портфелю", () => {
    const a = bond({ secid: "A", isin: "RU00000000A2", matDate: "2027-01-01",
      coupons: [{ date: "2027-01-01", valueRub: 100 }] });
    const b = bond({ secid: "B", isin: "RU00000000B2", matDate: "2027-01-01",
      coupons: [{ date: "2027-01-01", valueRub: 100 }] });

    const result = calculateLadder({
      capital: 30_000_000,
      rungCount: 0,
      startDate: "2026-01-01",
      brokerCommissionPercent: 0,
      noTax: false,
      rungs: [manualRung(1, a, 15_000), manualRung(2, b, 15_000)],
      unfilled: [],
    });

    expect(result.profitBeforeTax).toBeCloseTo(3_000_000, 2);
    expect(result.taxAmount).toBeCloseTo(402_000, 2);
    expect(result.netProfit).toBeCloseTo(2_598_000, 2);
  });

  it("кейс 5 v3: ручная ступень использует свой buyDate", () => {
    const result = calculateLadder({
      capital: 10_000,
      rungCount: 0,
      startDate: "2026-06-01",
      brokerCommissionPercent: 0,
      noTax: false,
      rungs: [manualRung(1, bond({
        matDate: "2026-12-01",
        coupons: [
          { date: "2026-03-01", valueRub: 50 },
          { date: "2026-09-01", valueRub: 50 },
        ],
      }), 10, { buyDate: "2026-01-01" })],
      unfilled: [],
    });

    expect(result.totalCoupons).toBeCloseTo(1_000, 2);
    expect(result.taxAmount).toBeCloseTo(130, 2);
    expect(result.netProfit).toBeCloseTo(870, 2);
  });

  it("кейс 6 v3: режим budget задаёт бюджет авто-ступени", () => {
    const result = calculateLadder({
      capital: 1_000_000,
      rungCount: 3,
      startDate: "2026-01-01",
      brokerCommissionPercent: 0,
      noTax: true,
      autoBudgetPerRung: 300_000,
      rungs: [
        rung(1, "2027-01-01", bond()),
        rung(2, "2028-01-01", bond({ secid: "Y", isin: "RU0000000002", matDate: "2028-01-01" })),
        rung(3, "2029-01-01", bond({ secid: "Z", isin: "RU0000000003", matDate: "2029-01-01" })),
      ],
      unfilled: [],
    });

    expect(result.rungs).toHaveLength(3);
    expect(result.totalInvested).toBeCloseTo(900_000, 2);
    expect(result.leftoverCash).toBeCloseTo(100_000, 2);
  });

  it("предупреждает о некратности количества размеру лота", () => {
    const result = calculateLadder({
      capital: 100_000,
      rungCount: 0,
      startDate: "2026-01-01",
      brokerCommissionPercent: 0,
      noTax: true,
      rungs: [manualRung(1, bond({ lotSize: 10, matDate: "2026-12-01" }), 15,
        { lotSize: 10 })],
      unfilled: [],
    });

    expect(result.rungs[0]?.warnings.join(" ")).toContain("не кратно");
  });

  it("предупреждает о непригодном типе бумаги", () => {
    const result = calculateLadder({
      capital: 100_000,
      rungCount: 0,
      startDate: "2026-01-01",
      brokerCommissionPercent: 0,
      noTax: true,
      rungs: [manualRung(1, bond({
        bondType: "Облигация с плавающим купоном",
        matDate: "2026-12-01",
      }), 100)],
      unfilled: [],
    });

    expect(result.rungs[0]?.warnings.join(" ")).toContain("Тип бумаги");
  });
});
