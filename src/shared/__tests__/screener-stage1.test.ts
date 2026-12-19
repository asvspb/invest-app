import { describe, expect, it } from "vitest";
import { evaluateOfzCandidates, evaluateReplacementCandidates } from "@shared/screener-bonds";
import { evaluateFundCandidates, evaluateGoldCandidates } from "@shared/screener-funds-gold";
import type {
  RawBondCandidate,
  RawFundCandidate,
  RawGoldSpot,
  ScreenerEvalContext,
} from "@shared/screener-types";

const CTX: ScreenerEvalContext = {
  asOfDate: "2026-12-10",
  keyRatePercent: 14,
  horizonYears: 4,
  fxRates: { USD: 100, EUR: 108, CNY: 13.8 },
};

const FIXED_COUPON = "Облигация с фиксированным (известным) купоном";

function makeOfz(overrides: Partial<RawBondCandidate> = {}): RawBondCandidate {
  return {
    secid: "SU26242RMFS6",
    isin: "RU000A105XV5",
    shortName: "ОФЗ 26242",
    boardId: "TQOB",
    bondType: FIXED_COUPON,
    faceUnit: "SUR",
    faceValue: 1000,
    pricePercent: 88.5,
    lotSize: 1,
    listLevel: 1,
    matDate: "2029-08-29",
    offerDate: null,
    yieldPercent: 15.8,
    durationYears: 2.4,
    dailyVolumeRub: 450_000_000,
    bid: 88.47,
    ask: 88.53,
    ...overrides,
  };
}

function makeReplacement(overrides: Partial<RawBondCandidate> = {}): RawBondCandidate {
  return {
    secid: "RU000A105A11",
    isin: "RU000A105A11",
    shortName: "ГазКЗ-30Д",
    boardId: "TQCB",
    bondType: FIXED_COUPON,
    faceUnit: "USD",
    faceValue: 100,
    pricePercent: 98.0,
    lotSize: 1,
    listLevel: 1,
    matDate: "2030-05-15",
    offerDate: null,
    yieldPercent: 7.8,
    durationYears: 3.1,
    dailyVolumeRub: 40_000_000,
    bid: 97.9,
    ask: 98.1,
    ...overrides,
  };
}

describe("screener-stage1: ОФЗ и Замещающие облигации", () => {
  it("1. ОФЗ-ПД эталон проходит все гейты и получает грейд A (score >= 80)", () => {
    const res = evaluateOfzCandidates([makeOfz()], CTX);
    expect(res.counts.gradeA).toBe(1);
    const item = res.items[0]!;
    expect(item.passedGates).toBe(true);
    expect(item.grade).toBe("A");
    expect(item.score).toBeGreaterThanOrEqual(80);
    const sumBreakdown = item.breakdown.reduce((s, b) => s + b.points, 0);
    expect(sumBreakdown).toBe(item.score);
  });

  it("2. ОФЗ флоатер или с офертой уходит в REJECT даже при YTM 18 % и обороте 900 млн", () => {
    const floater = makeOfz({
      secid: "SU29014RMFS6",
      bondType: "Облигация с переменным купоном",
      yieldPercent: 18,
      dailyVolumeRub: 900_000_000,
    });
    const withOffer = makeOfz({
      secid: "SU26999RMFS1",
      offerDate: "2027-06-15",
      yieldPercent: 18,
      dailyVolumeRub: 900_000_000,
    });
    const res = evaluateOfzCandidates([floater, withOffer], CTX);
    expect(res.counts.rejected).toBe(2);
    for (const item of res.items) {
      expect(item.passedGates).toBe(false);
      expect(item.grade).toBe("REJECT");
      expect(item.score).toBe(0);
      expect(item.rejectReasonsRu.length).toBeGreaterThanOrEqual(1);
    }
    // ОФЗ-ПК — отдельный текст причины (моделировать в конструкторах), оферта — прежний.
    expect(res.items[0]!.rejectReasonsRu.some((r) => r.startsWith("Флоатер (ОФЗ-ПК)"))).toBe(true);
    expect(res.items[1]!.rejectReasonsRu).toContain("Наличие оферты");
  });

  it("3. ОФЗ неликвид с широким спредом получает обе причины отказа", () => {
    const illiquid = makeOfz({
      dailyVolumeRub: 8_000_000,
      bid: 88.0,
      ask: 88.45,
    });
    const res = evaluateOfzCandidates([illiquid], CTX);
    const item = res.items[0]!;
    expect(item.grade).toBe("REJECT");
    expect(item.rejectReasonsRu.some((r) => r.includes("оборот"))).toBe(true);
    expect(item.rejectReasonsRu.some((r) => r.includes("спред"))).toBe(true);
  });

  it("4. ОФЗ в выходной день (bid/ask = null) не валится по спреду", () => {
    const weekend = makeOfz({ bid: null, ask: null });
    const res = evaluateOfzCandidates([weekend], CTX);
    const item = res.items[0]!;
    expect(item.passedGates).toBe(true);
    expect(item.spreadBps).toBeNull();
  });

  it("8. Замещающая AAA мелкий лот (100 $) обгоняет тяжёлый лот (1000 $) минимум на 7 баллов", () => {
    const smallLot = makeReplacement({ secid: "GAZ100", faceValue: 100 });
    const largeLot = makeReplacement({ secid: "GAZ1000", faceValue: 1000 });
    const res = evaluateReplacementCandidates([smallLot, largeLot], CTX);
    const small = res.items.find((x) => x.secid === "GAZ100")!;
    const large = res.items.find((x) => x.secid === "GAZ1000")!;
    expect(small.passedGates).toBe(true);
    expect(large.passedGates).toBe(true);
    expect(small.score - large.score).toBeGreaterThanOrEqual(7);
  });

  it("9. Замещающая с дистресс-YTM (22 %), 3-м эшелоном или субордом БЗО → REJECT", () => {
    const distress = makeReplacement({ secid: "DIST", yieldPercent: 22 });
    const tier3 = makeReplacement({ secid: "TIER3", listLevel: 3 });
    const sub = makeReplacement({ secid: "SUB", shortName: "Газпром БЗО-СУБ" });
    const res = evaluateReplacementCandidates([distress, tier3, sub], CTX);
    expect(res.counts.rejected).toBe(3);
    for (const item of res.items) {
      expect(item.grade).toBe("REJECT");
      expect(item.score).toBe(0);
    }
  });
});

describe("screener-stage1: Фонды БПИФ и Золото", () => {
  it("5. БПИФ ФДМ лидер LQDT проходит все гейты и получает грейд A", () => {
    const lqdt: RawFundCandidate = {
      secid: "LQDT",
      isin: "RU000A1014L8",
      shortName: "ВИМ Ликвидность",
      priceRub: 1.82,
      lotSize: 1,
      dailyVolumeRub: 4_000_000_000,
      bid: 1.8198,
      ask: 1.8202,
    };
    const res = evaluateFundCandidates([lqdt], CTX);
    const item = res.items[0]!;
    expect(item.passedGates).toBe(true);
    expect(item.grade).toBe("A");
    expect(item.score).toBeGreaterThanOrEqual(75);
  });

  it("6. Дорогой БПИФ ФДМ (BCSD, TER 0.75 %) или акций (DIVD, TER 1.35 %) → REJECT по TER", () => {
    const bcsd: RawFundCandidate = {
      secid: "BCSD", isin: null, shortName: "БКС Деньги",
      priceRub: 100, lotSize: 1, dailyVolumeRub: 80_000_000, bid: 99.99, ask: 100.01,
    };
    const divd: RawFundCandidate = {
      secid: "DIVD", isin: null, shortName: "Дивиденды РФ",
      priceRub: 100, lotSize: 1, dailyVolumeRub: 80_000_000, bid: 99.99, ask: 100.01,
    };
    const res = evaluateFundCandidates([bcsd, divd], CTX);
    expect(res.counts.rejected).toBe(2);
    for (const item of res.items) {
      expect(item.grade).toBe("REJECT");
      expect(item.rejectReasonsRu.some((r) => r.includes("TER"))).toBe(true);
    }
  });

  it("7. Неизвестный тикер TQTF вне паспорта → REJECT с ссылкой на TD-44", () => {
    const unknown: RawFundCandidate = {
      secid: "UNKN", isin: null, shortName: "Неизвестный фонд",
      priceRub: 100, lotSize: 1, dailyVolumeRub: 100_000_000, bid: 99.95, ask: 100.05,
    };
    const res = evaluateFundCandidates([unknown], CTX);
    const item = res.items[0]!;
    expect(item.grade).toBe("REJECT");
    expect(item.rejectReasonsRu.some((r) => r.includes("TD-44"))).toBe(true);
  });

  it("10. Золото: ОМС в REJECT, GLDRUB_TOM и GOLD проходят, при росте H преимущество спота растёт", () => {
    const spot: RawGoldSpot = {
      secid: "GLDRUB_TOM",
      shortName: "Биржевое золото (спот)",
      priceRubPerGram: 8_500,
      lotSize: 1,
      dailyVolumeRub: 500_000_000,
      bid: 8493.6,
      ask: 8506.4,
    };
    const goldFund: RawFundCandidate = {
      secid: "GOLD",
      isin: "RU000A101NZ2",
      shortName: "ВИМ Золото",
      priceRub: 2.35,
      lotSize: 1,
      dailyVolumeRub: 180_000_000,
      bid: 2.3485,
      ask: 2.3515,
    };
    const res1y = evaluateGoldCandidates({ spot, funds: [goldFund], goldBonds: [] }, { ...CTX, horizonYears: 1 });
    const res8y = evaluateGoldCandidates({ spot, funds: [goldFund], goldBonds: [] }, { ...CTX, horizonYears: 8 });

    const oms1y = res1y.items.find((x) => x.secid === "BANK_OMS")!;
    expect(oms1y.grade).toBe("REJECT");
    expect(oms1y.yieldOrTerPercent).toBeGreaterThan(0);

    const spotItem = res1y.items.find((x) => x.secid === "GLDRUB_TOM")!;
    expect(spotItem.iis3Eligible).toBe(true);
    expect(spotItem.ldvEligible).toBe(false);

    const tcoPts = (res: typeof res1y, secid: string) =>
      res.items.find((x) => x.secid === secid)!.breakdown.find((b) => b.key === "tco")!.points;
    const diff1y = tcoPts(res1y, "GLDRUB_TOM") - tcoPts(res1y, "GOLD");
    const diff8y = tcoPts(res8y, "GLDRUB_TOM") - tcoPts(res8y, "GOLD");
    expect(diff8y).toBeGreaterThan(diff1y);
  });

  it("11. ОФЗ и БПИФ при marketClosed = true не валятся по нулевому обороту", () => {
    const ofzClosed = makeOfz({ dailyVolumeRub: 0, bid: null, ask: null, marketClosed: true });
    const res = evaluateOfzCandidates([ofzClosed], CTX);
    expect(res.items[0]!.passedGates).toBe(true);
  });
});
