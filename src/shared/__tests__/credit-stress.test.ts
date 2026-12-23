/**
 * @fileoverview Golden-кейсы B1–B12 плана docs/plan-default-probability.md:
 * интерполяция КБД, G-spread, риск-нейтральные PD 1г/кум., флаги стресса,
 * обогащение скринера (скоринг A/B/C/REJECT не меняется).
 */
import { describe, expect, it } from "vitest";
import {
  DEFAULT_RECOVERY_RATE, GSPREAD_HIGH_BPS, GSPREAD_WARN_BPS, LOW_VOLUME_RUB,
  PRICE_HIGH_PCT, PRICE_WARN_PCT, STALE_TRADE_DAYS, WIDE_BOOK_SPREAD_BPS,
  type CreditStressInput, type ZcycPoint,
  evaluateBondCreditStress, enrichScreenerBondsCreditStress,
  impliedAnnualPdFromSpread, impliedCumulativePd, interpolateZcyc,
} from "../credit-stress";
import type { RawBondCandidate, ScreenerResponse } from "../screener-types";

const ZCYC: ZcycPoint[] = [
  { tenorYears: 1, ytmPercent: 14.46 },
  { tenorYears: 2, ytmPercent: 14.2 },
  { tenorYears: 3, ytmPercent: 14.0 },
  { tenorYears: 5, ytmPercent: 13.8 },
  { tenorYears: 10, ytmPercent: 13.5 },
];
const AS_OF = "2026-01-01";

function corpInput(overrides: Partial<CreditStressInput>): CreditStressInput {
  return {
    secid: "TEST01", kind: "corp", faceUnit: "SUR",
    bondType: "Облигация с фиксированным (известным) купоном",
    yieldPercent: 18.0, pricePercent: 96, durationYears: 2.0,
    maturityDate: "2028-01-01", offerDate: null, hasAmortization: false,
    dailyVolumeRub: 50_000_000, spreadBps: 30, lastTradeDate: AS_OF, marketClosed: false,
    ...overrides,
  };
}
const flagIds = (s: ReturnType<typeof evaluateBondCreditStress>): string[] => s.flags.map((f) => f.id);

// B1: интерполяция КБД: внутренняя точка, клампы краёв, пустая кривая.
describe("B1 interpolateZcyc", () => {
  it("D=2.5 → 14.10 % без клампа; D=0.4 → 14.46 % (кламп низа); D=12 → 13.50 % (кламп верха); пустая → null", () => {
    const mid = interpolateZcyc(ZCYC, 2.5);
    expect(mid?.ytmPercent).toBe(14.1);
    expect(mid?.clamped).toBe(false);
    expect(interpolateZcyc(ZCYC, 0.4)).toEqual({ ytmPercent: 14.46, clamped: true });
    expect(interpolateZcyc(ZCYC, 12)).toEqual({ ytmPercent: 13.5, clamped: true });
    expect(interpolateZcyc([], 2)).toBeNull();
  });
});

// B2: базовый корпорат: G-спред 380 б.п., PD_1y 0.0633, PD_cum 0.1226, calm.
describe("B2 base corp spread and PD", () => {
  it("YTM 18 % vs ZCYC(2)=14.20 %, T=2, R=0.40", () => {
    const s = evaluateBondCreditStress(corpInput({}), ZCYC, AS_OF);
    expect(s.applicable).toBe(true);
    expect(s.gSpreadBps).toBe(380);
    expect(s.impliedAnnualPd).toBe(0.0633);
    expect(s.impliedCumulativePd).toBe(0.1226);
    expect(s.severity).toBe("calm");
    expect(DEFAULT_RECOVERY_RATE).toBe(0.4);
  });
});

// B3: смена recovery для того же спреда +3.80 п.п.
describe("B3 recovery presets", () => {
  it("R=0.20 → 0.0475; R=0.60 → 0.0950", () => {
    expect(impliedAnnualPdFromSpread(3.8, 0.2)).toBe(0.0475);
    expect(impliedAnnualPdFromSpread(3.8, 0.6)).toBe(0.095);
  });
});

// B4: отрицательный спред: YTM 13.50 % vs 14.20 % → −70 б.п., PD_1y = 0, PD_cum = 0.
describe("B4 negative spread", () => {
  it("PD обнуляется без отрицательных значений", () => {
    const s = evaluateBondCreditStress(corpInput({ yieldPercent: 13.5 }), ZCYC, AS_OF);
    expect(s.gSpreadBps).toBe(-70);
    expect(s.impliedAnnualPd).toBe(0);
    expect(s.impliedCumulativePd).toBe(0);
  });
});

// B5: ВДО: спред +1180 б.п., цена 68 %, T≈1.5 → high.
describe("B5 VDO high severity", () => {
  it("экстремальный спред + глубокий дисконт + низкая ликвидность", () => {
    const s = evaluateBondCreditStress(
      corpInput({
        yieldPercent: 26, pricePercent: 68, durationYears: 2.0,
        maturityDate: "2027-07-02", // 547 дней = T 1.4976
        dailyVolumeRub: 300_000,
      }),
      ZCYC,
      AS_OF,
    );
    expect(s.gSpreadBps).toBe(1180);
    expect(s.impliedAnnualPd).toBe(0.1967);
    // НАХОДКА: golden плана 0.2797 арифметически недостижим при формуле плана
    // (T = 547/365.25 = 1.49760, PD от raw 0.196667 → 0.2796; при базе 365 → 0.2798).
    // Расхождение 1 в 4-м знаке — допустимая погрешность, эталон сохранён с допуском.
    expect(s.impliedCumulativePd).toBeCloseTo(0.2797, 3);
    expect(flagIds(s)).toEqual(expect.arrayContaining(["extreme_spread", "deep_discount", "low_liquidity"]));
    expect(s.severity).toBe("high");
  });
});

// B6: длинный фикс с ценой 65 % и T=10 — ценовых флагов нет (дюрационная защита).
describe("B6 duration guard on price flags", () => {
  it("price=65 %, T=10, gSpread 180 б.п. → calm", () => {
    const s = evaluateBondCreditStress(
      corpInput({ yieldPercent: 15.3, pricePercent: 65, durationYears: 10, maturityDate: "2036-01-01" }),
      ZCYC,
      AS_OF,
    );
    expect(s.gSpreadBps).toBe(180);
    expect(flagIds(s)).not.toContain("deep_discount");
    expect(flagIds(s)).not.toContain("moderate_discount");
    expect(s.severity).toBe("calm");
  });
});

// B7: кап PD ≤ 1: спред +70 п.п. при R=0.40 → PD_1y=1, PD_cum=1.
describe("B7 PD cap at 1", () => {
  it("spread +70 п.п.", () => {
    expect(impliedAnnualPdFromSpread(70, 0.4)).toBe(1);
    expect(impliedCumulativePd(1, 2)).toBe(1);
  });
});

// B8: спецтипы отсечены до вычитания КБД → applicable=false, severity="na".
describe("B8 special types not applicable", () => {
  it.each([
    ["ofz", { kind: "ofz" as const, yieldPercent: 14.1 }],
    ["USD-номинал (fx)", { faceUnit: "USD" }],
    ["флоатер", { bondType: "Облигация с плавающей ставкой" }],
    ["линкер", { bondType: "Облигация с индексируемым номиналом" }],
    ["YTM null", { yieldPercent: null }],
  ])("%s", (_name, overrides) => {
    const s = evaluateBondCreditStress(corpInput(overrides), ZCYC, AS_OF);
    expect(s.applicable).toBe(false);
    expect(s.severity).toBe("na");
    expect(s.gSpreadBps).toBeNull();
    expect(s.impliedAnnualPd).toBeNull();
  });
});

// B9: оферта короче погашения — горизонт до оферты + info-флаг offer_horizon.
describe("B9 offer horizon", () => {
  it("offer 2026-07-01 (< maturity) → T до оферты + offer_horizon", () => {
    const s = evaluateBondCreditStress(corpInput({ offerDate: "2026-07-01" }), ZCYC, AS_OF);
    expect(flagIds(s)).toContain("offer_horizon");
    expect(s.horizonYears).not.toBeNull();
    expect(s.horizonYears!).toBeLessThan(2);
    expect(s.impliedCumulativePd).not.toBeNull();
  });
  it("прошедшая оферта (offer < asOf < maturity) игнорируется: T до maturity, без offer_horizon", () => {
    const s = evaluateBondCreditStress(
      corpInput({ offerDate: "2025-06-01", maturityDate: "2028-01-01" }),
      ZCYC,
      AS_OF,
    );
    expect(flagIds(s)).not.toContain("offer_horizon");
    expect(s.horizonYears).toBeCloseTo(730 / 365.25, 4);
    // PD_cum от T≈2 при PD 0.0633 — не null, корректный (golden B2)
    expect(s.impliedCumulativePd).toBe(0.1226);
  });
});

// B10: T=0 → PD_cum null без NaN; закрытый рынок → без low_liquidity.
describe("B10 edge cases", () => {
  it("T=0 → PD_cum=null", () => {
    expect(impliedCumulativePd(0.0633, 0)).toBeNull();
    const s = evaluateBondCreditStress(corpInput({ maturityDate: AS_OF }), ZCYC, AS_OF);
    expect(s.impliedCumulativePd).toBeNull();
    expect(Number.isNaN(s.impliedCumulativePd ?? 0)).toBe(false);
  });
  it("marketClosed=true, vol=0 → нет low_liquidity", () => {
    const s = evaluateBondCreditStress(corpInput({ marketClosed: true, dailyVolumeRub: 0 }), ZCYC, AS_OF);
    expect(flagIds(s)).not.toContain("low_liquidity");
  });
});

function rawRow(secid: string, yieldPercent: number): RawBondCandidate {
  return {
    secid, isin: null, shortName: secid, boardId: "TQCB", bondType: null,
    faceUnit: "SUR", faceValue: 1000, pricePercent: 96, lotSize: 1, listLevel: 1,
    matDate: "2028-01-01", offerDate: null, yieldPercent, durationYears: 2,
    dailyVolumeRub: 50_000_000, bid: 95.9, ask: 96.2, marketClosed: false,
  };
}
function item(secid: string, grade: "A" | "REJECT") {
  return {
    secid, isin: null, shortName: secid, group: "corp_bonds" as const,
    subCategoryRu: "Корпорат AA", grade, score: grade === "A" ? 80 : 0,
    passedGates: grade === "A", rejectReasonsRu: [], yieldOrTerPercent: 18,
    durationYears: 2, maturityDate: "2028-01-01", lotCostRub: 960,
    dailyVolumeRub: 50_000_000, spreadBps: 30, currency: "RUB" as const,
    iis3Eligible: true, ldvEligible: true, breakdown: [],
  };
}
const baseResponse: ScreenerResponse = {
  group: "corp_bonds", asOf: AS_OF, stale: false, keyRatePercent: 14, horizonYears: 4,
  counts: { total: 2, gradeA: 1, gradeB: 0, gradeC: 0, rejected: 1 },
  items: [item("GOOD01", "A"), item("BAD01", "REJECT")],
};

// B11: enrichScreenerBondsCreditStress — creditStress у REJECT, скоринг не меняется.
describe("B11 enrichment keeps scoring intact", () => {
  it("кредитный стресс проставлен и у REJECT", () => {
    const out = enrichScreenerBondsCreditStress(
      baseResponse, [rawRow("GOOD01", 18), rawRow("BAD01", 26)], ZCYC, AS_OF,
    );
    const good = out.items.find((i) => i.secid === "GOOD01");
    const bad = out.items.find((i) => i.secid === "BAD01");
    expect(good?.creditStress?.applicable).toBe(true);
    expect(good?.creditStress?.gSpreadBps).toBe(380);
    expect(bad?.creditStress?.applicable).toBe(true);
    expect(bad?.creditStress?.gSpreadBps).toBe(1180);
  });
  it("score/grade/counts не изменились ни на бит", () => {
    const out = enrichScreenerBondsCreditStress(baseResponse, [rawRow("GOOD01", 18)], ZCYC, AS_OF);
    expect(out.counts).toEqual(baseResponse.counts);
    for (const original of baseResponse.items) {
      const enriched = out.items.find((i) => i.secid === original.secid);
      expect(enriched?.score).toBe(original.score);
      expect(enriched?.grade).toBe(original.grade);
      expect(enriched?.passedGates).toBe(original.passedGates);
      expect(enriched?.rejectReasonsRu).toEqual(original.rejectReasonsRu);
    }
  });
  it("ofz/replacement — компактный applicable: false", () => {
    const ofzResponse: ScreenerResponse = {
      ...baseResponse,
      group: "ofz",
      items: [{ ...baseResponse.items[0]!, group: "ofz" }],
    };
    const out = enrichScreenerBondsCreditStress(ofzResponse, [rawRow("GOOD01", 14.1)], ZCYC, AS_OF);
    expect(out.items[0]?.creditStress?.applicable).toBe(false);
    expect(out.items[0]?.creditStress?.severity).toBe("na");
    expect(out.items[0]?.creditStress?.gSpreadBps).toBeNull();
  });
});

// B12: свежесть котировки и ширина стакана.
describe("B12 stale_quote and wide_orderbook", () => {
  it("lastTradeDate старше 7 дн. → stale_quote; свежая — нет; spreadBps=140 → wide_orderbook", () => {
    expect(STALE_TRADE_DAYS).toBe(7);
    expect(WIDE_BOOK_SPREAD_BPS).toBe(100);
    const stale = evaluateBondCreditStress(corpInput({ lastTradeDate: "2025-12-20" }), ZCYC, AS_OF);
    expect(flagIds(stale)).toContain("stale_quote");
    const fresh = evaluateBondCreditStress(corpInput({ lastTradeDate: "2025-12-28" }), ZCYC, AS_OF);
    expect(flagIds(fresh)).not.toContain("stale_quote");
    const wide = evaluateBondCreditStress(corpInput({ spreadBps: 140 }), ZCYC, AS_OF);
    expect(flagIds(wide)).toContain("wide_orderbook");
  });
});

// Пороговые константы — фиксация контракта плана.
describe("constants", () => {
  it("пороги спреда/цены/ликвидности из ТЗ", () => {
    expect(GSPREAD_WARN_BPS).toBe(600);
    expect(GSPREAD_HIGH_BPS).toBe(1000);
    expect(PRICE_HIGH_PCT).toBe(70);
    expect(PRICE_WARN_PCT).toBe(85);
    expect(LOW_VOLUME_RUB).toBe(1_000_000);
  });
});
