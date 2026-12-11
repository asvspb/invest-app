import { describe, expect, it } from "vitest";
import { evaluateCorpRubCandidates, evaluateOfzCandidates } from "@shared/screener-bonds";
import type { RawBondCandidate, ScreenerEvalContext } from "@shared/screener-types";

const FIXED_COUPON = "Облигация с фиксированным (известным) купоном";

const CTX: ScreenerEvalContext = {
  asOfDate: "2026-12-10",
  keyRatePercent: 14,
  horizonYears: 4,
  fxRates: { USD: 100, EUR: 108, CNY: 13.8 },
};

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

describe("screener-stage1: режим «До погашения (HtM)»", () => {
  const HTM_CTX: ScreenerEvalContext = { ...CTX, strategyMode: "htm" };

  it("12. HtM: низкий оборот 1.5 млн ₽ проходит (гейт снижен до 1 млн ₽)", () => {
    const res = evaluateOfzCandidates([makeOfz({ dailyVolumeRub: 1_500_000 })], HTM_CTX);
    const item = res.items[0]!;
    expect(item.passedGates).toBe(true);
    expect(item.breakdown.some((b) => b.key === "term_h")).toBe(true);
  });

  it("13. HtM: оборот ниже 1 млн ₽ → REJECT «Низкий дневной оборот (< 1 млн ₽)»", () => {
    const res = evaluateOfzCandidates([makeOfz({ dailyVolumeRub: 500_000 })], HTM_CTX);
    const item = res.items[0]!;
    expect(item.passedGates).toBe(false);
    expect(item.rejectReasonsRu).toContain("Низкий дневной оборот (< 1 млн ₽)");
  });

  it("14. HtM: call-оферта → REJECT, даже если активный режим отсеял бы по offerDate", () => {
    const res = evaluateOfzCandidates([makeOfz({ callOfferDate: "2028-06-01" })], HTM_CTX);
    const item = res.items[0]!;
    expect(item.passedGates).toBe(false);
    expect(item.rejectReasonsRu.some((r) => r.includes("call-оферта"))).toBe(true);
  });

  it("15. HtM: put-оферта допустима, эффективное погашение = put-дата (< matDate)", () => {
    const res = evaluateOfzCandidates([makeOfz({ putOfferDate: "2027-12-01", matDate: "2029-08-29" })], HTM_CTX);
    const item = res.items[0]!;
    expect(item.passedGates).toBe(true);
    expect(item.maturityDate).toBe("2027-12-01");
  });

  it("16. HtM: устаревшая котировка без стакана → REJECT «Котировка устарела»", () => {
    const stale = makeOfz({ lastTradeDate: "2026-11-01", bid: null, ask: null, marketClosed: true });
    const res = evaluateOfzCandidates([stale], HTM_CTX);
    const item = res.items[0]!;
    expect(item.passedGates).toBe(false);
    expect(item.rejectReasonsRu.some((r) => r.includes("Котировка устарела"))).toBe(true);
  });

  it("17. HtM: свежая сделка при закрытом стакане НЕ режется", () => {
    const fresh = makeOfz({ lastTradeDate: "2026-12-09", bid: null, ask: null, marketClosed: true });
    const res = evaluateOfzCandidates([fresh], HTM_CTX);
    expect(res.items[0]!.passedGates).toBe(true);
  });

  it("18. HtM: до эффективного погашения менее 180 дней → REJECT", () => {
    const near = makeOfz({ matDate: "2027-02-01" }); // ~53 дня от 2026-12-10
    const res = evaluateOfzCandidates([near], HTM_CTX);
    const item = res.items[0]!;
    expect(item.passedGates).toBe(false);
    expect(item.rejectReasonsRu.some((r) => r.includes("180"))).toBe(true);
  });

  it("19. HtM: погашение позже H + 6 мес. даёт штраф по term_h, но не REJECT", () => {
    const far = makeOfz({ matDate: "2032-06-16" }); // ~5.5 г. > H(4)+0.5
    const res = evaluateOfzCandidates([far], HTM_CTX);
    const item = res.items[0]!;
    expect(item.passedGates).toBe(true);
    const term = item.breakdown.find((b) => b.key === "term_h")!;
    expect(term.points).toBeLessThan(term.maxPoints);
    expect(term.actualRu).toContain("Погашение позже горизонта H");
  });

  it("20. HtM: активный режим не меняется — низкий оборот по-прежнему REJECT", () => {
    const res = evaluateOfzCandidates([makeOfz({ dailyVolumeRub: 1_500_000 })], CTX);
    expect(res.items[0]!.passedGates).toBe(false);
  });

  it("21. HtM: корпорат с пут-офертой проходит, сумма breakdown = score", () => {
    const res = evaluateCorpRubCandidates(
      [makeOfz({
        secid: "RU000A106XY0", shortName: "ГазКЗ-БО2", boardId: "TQCB",
        faceUnit: "SUR", putOfferDate: "2027-12-01", matDate: "2029-08-29",
        pricePercent: 95, bid: 94.9, ask: 95.1, yieldPercent: 16.2, durationYears: 1.5,
      })],
      HTM_CTX,
    );
    const item = res.items[0]!;
    expect(item.passedGates).toBe(true);
    expect(item.breakdown.length).toBeGreaterThan(0);
    expect(item.breakdown.reduce((s, b) => s + b.points, 0)).toBe(item.score);
    expect(item.breakdown.some((b) => b.key === "credit_htm")).toBe(true);
  });
  it("22. Категория флоатера маркируется как ОФЗ-ПК, а не ОФЗ-ПД", () => {
    const res = evaluateOfzCandidates(
      [makeOfz({ secid: "SU29020RMFS3", bondType: "Облигация с переменным купоном" })],
      CTX,
    );
    expect(res.items[0]!.subCategoryRu).toBe("ОФЗ-ПК (флоатер)");
    expect(res.items[0]!.passedGates).toBe(false);
  });
  it("23. Купонные поля прокидываются в элемент (значение/частота/ставка)", () => {
    const res = evaluateOfzCandidates(
      [makeOfz({
        secid: "SU26235RMFS0",
        couponValueRub: 349.04, couponPeriodDays: 182, couponRatePercent: 7.05,
      })],
      CTX,
    );
    const item = res.items[0]!;
    expect(item.couponValueRub).toBe(349.04);
    expect(item.couponPerYear).toBe(2);
    expect(item.couponRatePercent).toBe(7.05);
  });
});
