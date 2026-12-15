import { describe, expect, it } from "vitest";
import {
  buildValuation,
  evaluateG8,
  valueLot,
  type LotSource,
} from "../portfolio-valuation";
import type { AdvResult, SecurityQuote } from "../portfolio-prices";

const TODAY = "2026-12-03";

const quote = (overrides: Partial<SecurityQuote> = {}): SecurityQuote => ({
  secid: "SU26242RMFS6",
  market: "bonds",
  boardId: "TQCB",
  shortName: "ОФЗ 26242",
  price: 98.5,
  live: false,
  asOf: "2026-12-02",
  faceValue: 1_000,
  lotSize: 1,
  faceUnit: "SUR",
  ...overrides,
});

const lot = (overrides: Partial<LotSource> = {}): LotSource => ({
  id: 1,
  secid: "SU26242RMFS6",
  assetClass: "ofz_pd_ladder",
  quantity: 100,
  avgBuyPrice: 980,
  faceValue: null,
  ...overrides,
});

const adv = (overrides: Partial<AdvResult> = {}): AdvResult => ({
  secid: "SU26242RMFS6",
  advRub: 10_000_000,
  days: 60,
  asOfDate: "2026-12-02",
  stale: false,
  ...overrides,
});

describe("portfolio-valuation: prices", () => {
  it("values a ruble bond as face × price percent", () => {
    const valuation = valueLot(lot(), quote(), {}, TODAY);
    expect(valuation.priceRub).toBeCloseTo(985, 6);
    expect(valuation.valueRub).toBeCloseTo(98_500, 6);
    expect(valuation.currency).toBe("RUB");
    expect(valuation.fxRateUsed).toBe(1);
    expect(valuation.stale).toBe(false);
  });

  it("converts a USD bond with the CBR rate and reports it", () => {
    const valuation = valueLot(
      lot({ assetClass: "replacement_bonds", secid: "RU000A0ZZZ1", quantity: 10 }),
      quote({ secid: "RU000A0ZZZ1", faceUnit: "USD" }),
      { USD: 80 },
      TODAY,
    );
    expect(valuation.currency).toBe("USD");
    expect(valuation.fxRateUsed).toBe(80);
    expect(valuation.valueRub).toBeCloseTo(788_000, 6);
  });

  it("values a gold fund by its own unit price, not by grams", () => {
    const valuation = valueLot(
      lot({ assetClass: "gold", secid: "TGLD", quantity: 10, avgBuyPrice: 200 }),
      quote({ secid: "TGLD", market: "shares", price: 250, faceValue: null, faceUnit: "SUR" }),
      {},
      TODAY,
    );
    expect(valuation.valueRub).toBeCloseTo(2_500, 6);
    expect(valuation.priceSource).toBe("moex_iss");
  });

  it("degrades to cost basis when the quote is missing", () => {
    const valuation = valueLot(lot(), null, {}, TODAY);
    expect(valuation.priceSource).toBe("cost_basis");
    expect(valuation.valueRub).toBeCloseTo(98_000, 6);
    expect(valuation.stale).toBe(true);
  });

  it("keeps deposits at principal without flagging them stale", () => {
    const valuation = valueLot(
      lot({ assetClass: "bank_deposits", secid: "SBER", quantity: 1, avgBuyPrice: 1_000_000 }),
      null,
      {},
      TODAY,
    );
    expect(valuation.priceSource).toBe("cost_basis");
    expect(valuation.valueRub).toBeCloseTo(1_000_000, 6);
    expect(valuation.stale).toBe(false);
  });

  it("treats a recent PREVPRICE as fresh, flags only a >5-trading-day lag", () => {
    expect(valueLot(lot(), quote({ asOf: "2026-12-02" }), {}, TODAY).stale).toBe(false);
    expect(valueLot(lot(), quote({ asOf: "2026-11-20" }), {}, TODAY).stale).toBe(true);
  });
});

describe("portfolio-valuation: G8", () => {
  const lots = [lot({ id: 1 }), lot({ id: 2, quantity: 50 })];
  const quotes = new Map([["SU26242RMFS6", quote()]]);

  it("is UNVERIFIED for an empty or deposit-only portfolio", () => {
    const deposits = [lot({ assetClass: "bank_deposits", secid: "SBER" })];
    const result = evaluateG8(deposits, [], new Map(), new Map());
    expect(result.status).toBe("UNVERIFIED");
    expect(result.checkedLots).toBe(0);
  });

  it("aggregates the position across lots and fails above 10 % ADV", () => {
    const valuations = buildValuation({ lots, quotes, advs: new Map(), rates: {}, today: TODAY }).lots;
    const result = evaluateG8(
      lots,
      valuations,
      quotes,
      new Map([["SU26242RMFS6", adv({ advRub: 1_000_000 })]]),
    );
    expect(result.status).toBe("FAIL");
    expect(result.positions[0]?.ratio).toBeCloseTo(0.14775, 4);
  });

  it("is UNVERIFIED when ADV is missing or thin", () => {
    const valuations = buildValuation({ lots, quotes, advs: new Map(), rates: {}, today: TODAY }).lots;
    expect(evaluateG8(lots, valuations, quotes, new Map()).status).toBe("UNVERIFIED");
    const thin = evaluateG8(lots, valuations, quotes, new Map([
      ["SU26242RMFS6", adv({ stale: true, days: 10 })],
    ]));
    expect(thin.status).toBe("UNVERIFIED");
  });

  it("passes when prices are fresh and the position is below 10 % ADV", () => {
    const valuations = buildValuation({ lots, quotes, advs: new Map(), rates: {}, today: TODAY }).lots;
    const result = evaluateG8(lots, valuations, quotes, new Map([
      ["SU26242RMFS6", adv({ advRub: 10_000_000 })],
    ]));
    expect(result.status).toBe("PASS");
    expect(result.reasons).toHaveLength(0);
  });
});
