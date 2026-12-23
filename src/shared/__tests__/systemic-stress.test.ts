import { describe, expect, it } from "vitest";
import {
  aggregateOverallLevel,
  assembleSystemicStress,
  delta20dClose,
  evaluateExportFiscalAxis,
  evaluateFlightToSafetyAxis,
  evaluateKsPolicyAxis,
  evaluateMoneyLiquidityAxis,
  evaluateZcycCurveAxis,
  medianLast,
  SYSTEMIC_STRESS_DISCLAIMER_RU,
  type MarketStressSnapshot,
  type StressLevel,
} from "../systemic-stress";

/** Regex-замок нейтрального тона (A7): никаких торговых рекомендаций. */
const NO_ADVICE_RE = /купить|продать|покупа\w*|прода\w*|рекоменду\w*|инвестируйте|открывайте позицию|заходи\w*/i;

function candles(count: number, last: number, step: number): Array<{ close: number }> {
  return Array.from({ length: count }, (_, i) => ({ close: last - (count - 1 - i) * step }));
}

function allCalm(): StressAxis[] {
  return [
    evaluateZcycCurveAxis({ ru02yPct: 12, ru10yPct: 13.5, slope10y2yPp: 1.5, delta20dMaxPp: 0.2 }),
    evaluateKsPolicyAxis({ ksExpect1yPp: 0.4, keyRatePct: 14, deltaKeyRate20dPp: 0, deltaRu10y20dPp: 0.1 }),
    evaluateMoneyLiquidityAxis(-0.18),
    evaluateExportFiscalAxis(60),
    evaluateFlightToSafetyAxis(50, 50),
  ];
}

describe("A1–A6 systemic stress aggregation", () => {
  it("A1: все 5 осей calm → overallLevel calm", () => {
    const snap = assembleSystemicStress("2026-12-23", allCalm());
    expect(snap.overallLevel).toBe("calm");
    expect(snap.overallLabelRu).toBe("Спокойно");
    expect(snap.axes).toHaveLength(5);
  });

  it("A2: срез «декабрь 2026» (наклон −0.4, ожидание КС +0.46, LIQ −0.18) → elevated", () => {
    const snap = assembleSystemicStress("2026-12-01", [
      evaluateZcycCurveAxis({ ru02yPct: 15.1, ru10yPct: 14.7, slope10y2yPp: -0.4, delta20dMaxPp: 0.3 }),
      evaluateKsPolicyAxis({ ksExpect1yPp: 0.46, keyRatePct: 16.5, deltaKeyRate20dPp: 0, deltaRu10y20dPp: 0.2 }),
      evaluateMoneyLiquidityAxis(-0.18),
      evaluateExportFiscalAxis(55),
      evaluateFlightToSafetyAxis(55, 45),
    ]);
    expect(snap.axes[0]?.status).toBe("elevated");
    expect(snap.axes[1]?.status).toBe("elevated");
    expect(snap.axes[2]?.status).toBe("calm");
    expect(snap.overallLevel).toBe("elevated");
  });

  it("A3: медиана [−0.20, −0.15, +0.90] → −0.15 → calm (защита от 1-дневного пика)", () => {
    expect(medianLast([-0.2, -0.15, 0.9])).toBe(-0.15);
    expect(medianLast([-0.2, -0.15])).not.toBe(null); // 2 точки → средняя пара
    expect(medianLast([])).toBe(null);
    expect(evaluateMoneyLiquidityAxis(medianLast([-0.2, -0.15, 0.9])).status).toBe("calm");
  });

  it("A4: урок 1998 — Δ20д(КС)=+2.0 и Δ20д(10Y)=+1.4 → ks_policy critical → overallLevel critical", () => {
    const ks = evaluateKsPolicyAxis({
      ksExpect1yPp: 0.4, keyRatePct: 14,
      deltaKeyRate20dPp: 2.0, deltaRu10y20dPp: 1.4,
    });
    expect(ks.status).toBe("critical");
    const snap = assembleSystemicStress("2026-12-23", [
      evaluateZcycCurveAxis({ ru02yPct: 12, ru10yPct: 13.5, slope10y2yPp: 1.5, delta20dMaxPp: 1.4 }),
      ks,
      evaluateMoneyLiquidityAxis(-0.1),
      evaluateExportFiscalAxis(60),
      evaluateFlightToSafetyAxis(50, 50),
    ]);
    expect(snap.overallLevel).toBe("critical");
  });

  it("A5: агрегация 3 elevated → high и 3 high → critical", () => {
    expect(aggregateOverallLevel(["elevated", "elevated", "elevated", "calm", "calm"])).toBe("high");
    expect(aggregateOverallLevel(["high", "high", "high", "calm", "calm"])).toBe("critical");
    expect(aggregateOverallLevel(["high", "elevated", "calm", "calm", "calm"])).toBe("high");
  });

  it("A6: 2 na → считается по 3; 3 na (< 3 живых) → overallLevel na", () => {
    expect(aggregateOverallLevel(["elevated", "na", "calm", "na", "calm"])).toBe("elevated");
    expect(aggregateOverallLevel(["critical", "na", "na", "na", "calm"])).toBe("na");
    expect(aggregateOverallLevel(["critical", "critical", "na", "na", "na"])).toBe("na");
  });
});

describe("A7 helpers and neutral-tone regex lock", () => {
  it("delta20dClose: строго при ≥21 точек", () => {
    expect(delta20dClose(candles(20, 14, 0.1))).toBe(null);
    expect(delta20dClose(candles(21, 14.2, 0.1))).toBe(2.0);
    expect(delta20dClose(candles(25, 14.2, 0.1))).toBe(2.0);
  });

  it("na-оси при null-входах и regex-замок на все подписи и дисклеймер", () => {
    const axes = [
      evaluateZcycCurveAxis({ ru02yPct: null, ru10yPct: null, slope10y2yPp: null, delta20dMaxPp: null }),
      evaluateKsPolicyAxis({ ksExpect1yPp: null, keyRatePct: null, deltaKeyRate20dPp: null, deltaRu10y20dPp: null }),
      evaluateMoneyLiquidityAxis(null),
      evaluateExportFiscalAxis(null),
      evaluateFlightToSafetyAxis(null, null),
    ];
    for (const a of axes) expect(a.status).toBe("na");
    const snap: MarketStressSnapshot = assembleSystemicStress("2026-12-23", axes);
    expect(snap.overallLevel).toBe("na");

    const texts: string[] = [
      SYSTEMIC_STRESS_DISCLAIMER_RU,
      snap.overallLabelRu,
      ...axes.flatMap((a) => [a.labelRu, a.actualRu, a.detailRu]),
    ];
    for (const t of texts) expect(NO_ADVICE_RE.test(t)).toBe(false);
    expect(SYSTEMIC_STRESS_DISCLAIMER_RU).toContain("Не является оценкой вероятности суверенного дефолта");
  });
});
