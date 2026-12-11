import { describe, expect, it } from "vitest";
import { computeOfz3to5yYtm, evaluateRotationSignals } from "../regime-signals";
import { FIXED_COUPON } from "../screener-bonds";
import type { EquitySeriesPoint, RawBondCandidate } from "../screener-types";

function makeSeries(len: number, startClose: number, endClose: number): EquitySeriesPoint[] {
  return Array.from({ length: len }, (_, i) => {
    const close = len <= 1 ? endClose : startClose + ((endClose - startClose) * i) / (len - 1);
    const d = new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10);
    return { date: d, close };
  });
}

function makeOfz(overrides: Partial<RawBondCandidate> = {}): RawBondCandidate {
  return {
    secid: "SU26242", isin: null, shortName: "ОФЗ 26242", boardId: "TQOB",
    bondType: FIXED_COUPON, faceUnit: "SUR", faceValue: 1000, pricePercent: 85,
    lotSize: 1, listLevel: 1, matDate: "2030-06-01", offerDate: null,
    yieldPercent: 16.0, durationYears: 3.5, dailyVolumeRub: 50_000_000,
    bid: 84.9, ask: 85.1, ...overrides,
  };
}

describe("regime-signals", () => {
  it("1. High KS (14.0%) + OFZ premium -> HOLD_CASH with selective buy note", () => {
    const res = evaluateRotationSignals({
      keyRatePercent: 14.0, rusfarAnnualPct: 14.15, ytmOfz3to5y: 16.17,
      imoexSeries: makeSeries(210, 3000, 2800), mcftrSeries: makeSeries(210, 5000, 5050),
    });
    expect(res.verdict).toBe("HOLD_CASH");
    expect(res.fdmTargetRangeRu).toBe("50–60 %");
    expect(res.indicators.map((i) => i.status)).toEqual(["red", "green", "red", "red"]);
    expect(res.summaryRu).toContain("точечные покупки");
  });

  it("2. Falling KS (13.5%) + OFZ premium -> ROTATE_TO_BONDS", () => {
    const res = evaluateRotationSignals({
      keyRatePercent: 13.5, rusfarAnnualPct: 13.4, ytmOfz3to5y: 14.5,
      imoexSeries: makeSeries(210, 3000, 2970), mcftrSeries: makeSeries(210, 5000, 5300),
    });
    expect(res.verdict).toBe("ROTATE_TO_BONDS");
    expect(res.fdmTargetRangeRu).toBe("30–40 %");
  });

  it("3. Transition zone (13.5% flat curve) -> HOLD_CASH (no dead zone)", () => {
    const res = evaluateRotationSignals({
      keyRatePercent: 13.5, rusfarAnnualPct: 13.5, ytmOfz3to5y: 13.5,
      imoexSeries: makeSeries(210, 3000, 3000), mcftrSeries: makeSeries(210, 5000, 5337),
    });
    expect(res.verdict).toBe("HOLD_CASH");
  });

  it("4. Inversion at moderate KS (12.5%) -> HOLD_CASH", () => {
    const res = evaluateRotationSignals({
      keyRatePercent: 12.5, rusfarAnnualPct: 12.5, ytmOfz3to5y: 11.8,
      imoexSeries: makeSeries(210, 3000, 2750), mcftrSeries: makeSeries(210, 5000, 5100),
    });
    expect(res.verdict).toBe("HOLD_CASH");
  });

  it("5. Low KS (11.0%) even with inversion -> ROTATE_TO_BONDS", () => {
    const res = evaluateRotationSignals({
      keyRatePercent: 11.0, rusfarAnnualPct: 11.0, ytmOfz3to5y: 10.3,
      imoexSeries: makeSeries(210, 3000, 2750), mcftrSeries: makeSeries(210, 5000, 5100),
    });
    expect(res.verdict).toBe("ROTATE_TO_BONDS");
  });

  it("6. Flat curve at KS < 13% (12.5%) -> ROTATE_TO_BONDS", () => {
    const res = evaluateRotationSignals({
      keyRatePercent: 12.5, rusfarAnnualPct: 12.5, ytmOfz3to5y: 12.6,
      imoexSeries: makeSeries(210, 3000, 2970), mcftrSeries: makeSeries(210, 5000, 5300),
    });
    expect(res.verdict).toBe("ROTATE_TO_BONDS");
  });

  it("7. Equity window (KS 12.5%, IMOEX uptrend, MCFTR > cash) -> ROTATE_TO_EQUITIES + dCapReminderRu", () => {
    const res = evaluateRotationSignals({
      keyRatePercent: 12.5, rusfarAnnualPct: 12.4, ytmOfz3to5y: 13.2,
      imoexSeries: makeSeries(210, 2700, 3150), mcftrSeries: makeSeries(210, 4800, 5800),
    });
    expect(res.verdict).toBe("ROTATE_TO_EQUITIES");
    expect(res.fdmTargetRangeRu).toBe("20–25 %");
    expect(res.equityTargetRangeRu).toBe("10–15 %");
    expect(res.dCapReminderRu).toBeTruthy();
  });

  it("8. Strict threshold boundaries for KS and yield curve", () => {
    const at14 = evaluateRotationSignals({
      keyRatePercent: 14.0, rusfarAnnualPct: 14.0, ytmOfz3to5y: 14.5,
      imoexSeries: makeSeries(210, 3000, 3000), mcftrSeries: makeSeries(210, 5000, 5000),
    });
    expect(at14.indicators[0]!.status).toBe("red");
    expect(at14.indicators[1]!.status).toBe("green");

    const below14 = evaluateRotationSignals({
      keyRatePercent: 13.99, rusfarAnnualPct: 14.0, ytmOfz3to5y: 13.5,
      imoexSeries: makeSeries(210, 3000, 3000), mcftrSeries: makeSeries(210, 5000, 5000),
    });
    expect(below14.indicators[0]!.status).toBe("yellow");
    expect(below14.indicators[1]!.status).toBe("red");
  });

  it("9. computeOfz3to5yYtm filters non-PD/offers/low-vol, computes median, and handles marketClosed", () => {
    const rows: RawBondCandidate[] = [
      makeOfz({ secid: "SU52003", bondType: "Индексируемый номинал", yieldPercent: 7.6 }),
      makeOfz({ secid: "SU29013", bondType: "Переменный купон", yieldPercent: 0 }),
      makeOfz({ secid: "SU46012", bondType: "Амортизируемая", yieldPercent: 8.51 }),
      makeOfz({ secid: "SU_OFFER", offerDate: "2028-01-01", yieldPercent: 19.0 }),
      makeOfz({ secid: "SU_ILLIQ", dailyVolumeRub: 5_000_000, yieldPercent: 18.0 }),
      makeOfz({ secid: "SU1", yieldPercent: 15.87 }),
      makeOfz({ secid: "SU2", yieldPercent: 15.99 }),
      makeOfz({ secid: "SU3", yieldPercent: 16.35 }),
      makeOfz({ secid: "SU4", yieldPercent: 16.35 }),
    ];
    const open = computeOfz3to5yYtm(rows, "2026-12-11");
    expect(open.sampleCount).toBe(4);
    expect(open.ytmPercent).toBe(16.17);

    const weekend = computeOfz3to5yYtm(
      [makeOfz({ dailyVolumeRub: 0, marketClosed: true, yieldPercent: 16.17 })],
      "2026-12-11",
    );
    expect(weekend.sampleCount).toBe(1);
    expect(weekend.ytmPercent).toBe(16.17);
  });

  it("10. Degrades cleanly to unknown on missing OFZ or short history", () => {
    const res = evaluateRotationSignals({
      keyRatePercent: 13.5, rusfarAnnualPct: 13.5, ytmOfz3to5y: null,
      imoexSeries: makeSeries(50, 3000, 3100), mcftrSeries: makeSeries(50, 5000, 5200),
    });
    expect(res.indicators.slice(1).every((i) => i.status === "unknown")).toBe(true);
    expect(res.verdict).toBe("HOLD_CASH");
  });
});
