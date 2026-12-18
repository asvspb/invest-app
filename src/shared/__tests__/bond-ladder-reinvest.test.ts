import { describe, expect, it } from "vitest";
import type { BondIssDetails } from "../bond-moex";
import { calculateLadder, type LadderCalcParams, type LadderRungInput } from "../bond-ladder";
import { estimateAccruedInt, type LadderReinvestConfig } from "../bond-ladder-reinvest";

function mkBond(secid: string, matDate: string, dates: string[], valueRub = 70): BondIssDetails {
  return {
    secid,
    isin: `RU-${secid}`,
    shortName: secid,
    name: secid,
    boardId: "TQOB",
    faceValue: 1000,
    bondType: null,
    faceUnit: "RUB",
    currencyId: "SUR",
    lotSize: 1,
    pricePercent: 100,
    priceSource: "LAST",
    quoteTime: null,
    accruedInt: 0,
    yieldPercent: 14,
    couponPercent: 14,
    couponPeriodDays: 182,
    matDate,
    offerDate: null,
    coupons: dates.map((date) => ({ date, valueRub })),
    hasAmortization: false,
    hasUnknownCoupons: false,
    lastCouponDate: dates.at(-1) ?? null,
  };
}

function rung(index: number, bond: BondIssDetails): LadderRungInput {
  return { index, targetDate: bond.matDate ?? "", bond, ytmPercent: 14, lotSize: bond.lotSize };
}

function params(rungs: LadderRungInput[], extra: Partial<LadderCalcParams> = {}): LadderCalcParams {
  return {
    capital: 1_000_000,
    rungCount: rungs.length,
    startDate: "2026-01-01",
    brokerCommissionPercent: 0,
    noTax: true,
    rungs,
    unfilled: [],
    ...extra,
  };
}

const R1 = mkBond("R1", "2027-01-01", ["2026-07-01", "2027-01-01"]);
const R2 = mkBond("R2", "2028-01-01", ["2026-07-01", "2027-01-01", "2027-07-01", "2028-01-01"]);
const N1 = mkBond("N1", "2027-06-01", ["2026-12-01", "2027-06-01"]);
const N2 = mkBond("N2", "2029-06-01", [
  "2026-12-01", "2027-06-01", "2027-12-01", "2028-06-01", "2028-12-01", "2029-06-01",
]);
const NONE: LadderReinvestConfig = { mode: "none", reinvestRatePercent: 0, yieldShiftPp: 0 };
const NEAREST: LadderReinvestConfig = { mode: "nearest_rung", reinvestRatePercent: 0, yieldShiftPp: 0 };

describe("портфельный XIRR лестницы (база)", () => {
  it("кейс 1: 2 ступени, купон 14% 2×/год → XIRR ≈ 14,49%, с налогом строго ниже", () => {
    const base = calculateLadder(params([rung(1, R1), rung(2, R2)]));
    expect(base.xirrPercent).not.toBeNull();
    expect(base.xirrPercent ?? 0).toBeCloseTo(14.49, 1);

    const broker = calculateLadder(params([rung(1, R1), rung(2, R2)], { noTax: false }));
    expect(broker.xirrPercent ?? 0).toBeLessThan(base.xirrPercent ?? 0);
  });
});

describe("реинвестирование в денежный буфер", () => {
  it("кейс 2: ставка 0% не меняет итог", () => {
    const base = calculateLadder(params([rung(1, R1), rung(2, R2)]));
    const withBuffer = calculateLadder(params([rung(1, R1), rung(2, R2)], {
      reinvest: { mode: "buffer", reinvestRatePercent: 0, yieldShiftPp: 0 },
    }));
    const rv = withBuffer.reinvest;
    expect(rv).toBeDefined();
    if (!rv) return;
    expect(rv.effectRub).toBeCloseTo(0, 6);
    expect(rv.finalAmount).toBeCloseTo(base.totalInvested + base.netProfit, 6);
  });

  it("кейс 3: буфер 14% — эффект ИИС-3 строго выше брокерского", () => {
    const cfg: LadderReinvestConfig = { mode: "buffer", reinvestRatePercent: 14, yieldShiftPp: 0 };
    const iis = calculateLadder(params([rung(1, R1), rung(2, R2)], { reinvest: cfg })).reinvest;
    const broker = calculateLadder(params([rung(1, R1), rung(2, R2)], {
      reinvest: cfg,
      noTax: false,
    })).reinvest;
    expect(iis).toBeDefined();
    expect(broker).toBeDefined();
    if (!iis || !broker) return;
    expect(iis.effectRub).toBeGreaterThan(0);
    expect(iis.effectRub).toBeGreaterThan(broker.effectRub);
    expect(iis.endingCashBuffer).toBeGreaterThan(0);
  });
});

describe("перелив купонов в ближайшую открытую ступень", () => {
  it("кейс 4: сначала Ступень 1, затем при < 30 дней до погашения — Ступень 2", () => {
    const rv = calculateLadder(params([rung(1, N1), rung(2, N2)], { reinvest: NEAREST })).reinvest;
    expect(rv).toBeDefined();
    if (!rv) return;
    expect(rv.mode).toBe("nearest_rung");
    expect(rv.horizonDate).toBe("2029-06-01");

    const p1 = rv.purchasesByRung.find((p) => p.secid === "N1");
    const p2 = rv.purchasesByRung.find((p) => p.secid === "N2");
    expect(p1?.extraLots ?? 0).toBeGreaterThan(0);
    expect(p2?.extraLots ?? 0).toBeGreaterThan(0);
    // Ступень 1 покупалась только на 2026-12-01: кэш 70 000 ₽, второго захода не было.
    expect(p1?.spentRub ?? 0).toBeLessThanOrEqual(70_000 + 1e-6);
    expect(rv.totalExtraLots).toBe((p1?.extraLots ?? 0) + (p2?.extraLots ?? 0));
  });

  it("кейс 5: просадка (+3 п.п.) при удержании до погашения не ухудшает итог", () => {
    const at0 = calculateLadder(params([rung(1, N1), rung(2, N2)], { reinvest: NEAREST })).reinvest;
    const at3 = calculateLadder(params([rung(1, N1), rung(2, N2)], {
      reinvest: { ...NEAREST, yieldShiftPp: 3 },
    })).reinvest;
    expect(at0).toBeDefined();
    expect(at3).toBeDefined();
    if (!at0 || !at3) return;
    expect(at3.finalAmount).toBeGreaterThanOrEqual(at0.finalAmount - 1e-6);
    expect(at3.totalExtraLots).toBeGreaterThanOrEqual(at0.totalExtraLots);
  });

  it("кейс 6: денежная сверка с комиссией 0,3% и налогом", () => {
    const shared: Partial<LadderCalcParams> = { noTax: false, brokerCommissionPercent: 0.3 };
    const base = calculateLadder(params([rung(1, N1), rung(2, N2)], shared));
    const withR = calculateLadder(params([rung(1, N1), rung(2, N2)], { ...shared, reinvest: NEAREST }));
    const rv = withR.reinvest;
    expect(rv).toBeDefined();
    if (!rv) return;

    const faceBySecid = new Map(withR.rungs.map((r) => [r.bond.secid, r.bond.faceValue]));
    const extraRedeem = rv.purchasesByRung.reduce(
      (sum, p) => sum + p.extraQuantity * (faceBySecid.get(p.secid) ?? 0), 0,
    );
    const spent = rv.purchasesByRung.reduce((sum, p) => sum + p.spentRub, 0);
    const baseFinal = base.totalInvested + base.netProfit;
    const expected = baseFinal + rv.extraCouponsGross + extraRedeem - spent - rv.extraTaxAmount;
    expect(rv.finalAmount).toBeCloseTo(expected, 6);
  });
});

describe("обратная совместимость и вспомогательные функции", () => {
  it("кейс 7: без reinvest и при mode none базовый результат не меняется", () => {
    const plain = calculateLadder(params([rung(1, R1), rung(2, R2)]));
    const none = calculateLadder(params([rung(1, R1), rung(2, R2)], { reinvest: NONE }));
    expect(none.reinvest).toBeUndefined();
    expect(none.netProfit).toBeCloseTo(plain.netProfit, 6);
    expect(none.taxAmount).toBeCloseTo(plain.taxAmount, 6);
    expect(none.xirrPercent).toBeCloseTo(plain.xirrPercent ?? 0, 6);

    const empty = calculateLadder(params([], { reinvest: NEAREST }));
    expect(empty.reinvest).toBeUndefined();
    expect(empty.xirrPercent).toBeNull();
  });

  it("кейс 8: НКД линеен на середине периода и равен нулю на дате купона", () => {
    const coupons = [
      { date: "2026-01-01", valueRub: 70 },
      { date: "2026-07-01", valueRub: 70 },
    ];
    expect(estimateAccruedInt(coupons, "2026-07-01")).toBeCloseTo(0, 9);
    // период 181 день, накоплено 91 день → 70 × 91 / 181
    expect(estimateAccruedInt(coupons, "2026-04-02")).toBeCloseTo((70 * 91) / 181, 6);
    // после последнего купона будущих выплат нет → НКД 0
    expect(estimateAccruedInt(coupons, "2026-08-01")).toBeCloseTo(0, 9);
  });

  it("кейс 9: порог 30 дней — 31 день докупает ближнюю, 29 дней уходит на следующую", () => {
    const near31 = mkBond("N31", "2026-08-01", ["2026-07-01"]);
    const near29 = mkBond("N29", "2026-07-30", ["2026-07-01"]);
    const far = mkBond("FAR", "2028-01-01", ["2026-07-01", "2027-01-01", "2028-01-01"]);

    const at31 = calculateLadder(params([rung(1, near31), rung(2, far)], { reinvest: NEAREST })).reinvest;
    expect(at31?.purchasesByRung.some((p) => p.secid === "N31")).toBe(true);

    const at29 = calculateLadder(params([rung(1, near29), rung(2, far)], { reinvest: NEAREST })).reinvest;
    expect(at29?.purchasesByRung.some((p) => p.secid === "N29")).toBe(false);
    expect(at29?.purchasesByRung.some((p) => p.secid === "FAR")).toBe(true);
  });
});
