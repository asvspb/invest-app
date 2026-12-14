import { describe, expect, it } from "vitest";
import { compareFxChannels } from "@shared/fx-channels";

// Регресс-защита формулы break-even: buyPrice / (1 − halfSpread).
// Если кто-то вернёт «s/2» (цена покупки как точка нуля), эти тесты упадут.
describe("compareFxChannels — К1: банк (USD 83.39, s=2, c=0.05)", () => {
  const r = compareFxChannels({
    amount: 100_000,
    marketPrice: 83.39,
    bankSpreadPercent: 2,
    brokerFeePercent: 0.05,
  }).bank;

  it("цены покупки/продажи делят спред пополам", () => {
    expect(r.buyPrice).toBeCloseTo(84.2239, 4);
    expect(r.sellPrice).toBeCloseTo(82.5561, 4);
  });

  it("издержки круга ≈ 1.98%", () => {
    expect(r.costPercent).toBeCloseTo(1.9802, 2);
  });

  it("break-even — рыночная цена +2.02%, а не цена покупки", () => {
    expect(r.breakEvenPrice).toBeCloseTo(85.0746, 4);
    expect(r.breakEvenGrowthPercent).toBeCloseTo(2.0202, 2);
  });
});

describe("compareFxChannels — К2: биржа лучше банка", () => {
  const res = compareFxChannels({
    amount: 100_000,
    marketPrice: 83.39,
    bankSpreadPercent: 2,
    brokerFeePercent: 0.05,
  });

  it("цены биржи — рыночная ± полкомиссии", () => {
    expect(res.exchange.buyPrice).toBeCloseTo(83.4317, 4);
    expect(res.exchange.sellPrice).toBeCloseTo(83.3483, 4);
  });

  it("издержки биржи ≈ 0.10%, break-even +0.10%", () => {
    expect(res.exchange.costPercent).toBeCloseTo(0.1, 2);
    expect(res.exchange.breakEvenPrice).toBeCloseTo(83.4734, 4);
    expect(res.exchange.breakEvenGrowthPercent).toBeCloseTo(0.1001, 2);
  });

  it("выгоднее биржа, экономия ≈ 1 880 ₽", () => {
    expect(res.better).toBe("exchange");
    expect(res.savingsRub).toBeCloseTo(1_880.25, 2);
  });
});

describe("compareFxChannels — К3: CNY 12.4205, s=3", () => {
  const r = compareFxChannels({
    amount: 100_000,
    marketPrice: 12.4205,
    bankSpreadPercent: 3,
    brokerFeePercent: 0.05,
  });

  it("банк: издержки ≈ 2.96%, break-even +3.05%", () => {
    expect(r.bank.costPercent).toBeCloseTo(2.9557, 2);
    expect(r.bank.breakEvenPrice).toBeCloseTo(12.7988, 4);
    expect(r.bank.breakEvenGrowthPercent).toBeCloseTo(3.0457, 2);
  });
});

describe("compareFxChannels — равенство каналов", () => {
  it("при s = 2c каналы равны, экономия 0", () => {
    const r = compareFxChannels({
      amount: 100_000,
      marketPrice: 83.39,
      bankSpreadPercent: 0.1,
      brokerFeePercent: 0.05,
    });
    expect(r.better).toBe("equal");
    expect(r.savingsRub).toBe(0);
    expect(r.bank.costPercent).toBeCloseTo(r.exchange.costPercent, 6);
  });
});

describe("TD-39: санитизация compareFxChannels", () => {
  const allFinite = (res: ReturnType<typeof compareFxChannels>): void => {
    for (const ch of [res.bank, res.exchange]) {
      for (const v of Object.values(ch)) if (typeof v === "number") expect(Number.isFinite(v)).toBe(true);
    }
    expect(Number.isFinite(res.savingsRub)).toBe(true);
  };
  it("amount = 0, marketPrice = 90 → все поля конечны, costPercent 0, equal", () => {
    const r = compareFxChannels({ amount: 0, marketPrice: 90, bankSpreadPercent: 2, brokerFeePercent: 0.05 });
    allFinite(r);
    expect(r.bank.costPercent).toBe(0);
    expect(r.exchange.costPercent).toBe(0);
    expect(r.better).toBe("equal");
    expect(r.savingsRub).toBe(0);
  });
  it("marketPrice = 0 → все поля нулевые/конечные, better equal", () => {
    const r = compareFxChannels({ amount: 100_000, marketPrice: 0, bankSpreadPercent: 2, brokerFeePercent: 0.05 });
    allFinite(r);
    expect(r.bank.units).toBe(0);
    expect(r.bank.breakEvenPrice).toBe(0);
    expect(r.better).toBe("equal");
  });
  it("bankSpreadPercent = 200 → sellPrice 0, безубыток недостижим (0), costPercent 100, exchange", () => {
    const r = compareFxChannels({ amount: 100_000, marketPrice: 90, bankSpreadPercent: 200, brokerFeePercent: 0.3 });
    allFinite(r);
    expect(r.bank.sellPrice).toBe(0);
    expect(r.bank.breakEvenPrice).toBe(0);
    expect(r.bank.breakEvenGrowthPercent).toBe(0);
    expect(r.bank.costPercent).toBe(100);
    expect(r.better).toBe("exchange");
  });
});
