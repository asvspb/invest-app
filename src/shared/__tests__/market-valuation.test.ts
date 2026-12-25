import { describe, expect, it } from "vitest";
import type { RawBondCandidate } from "../screener-types";
import type { ZcycPoint } from "../credit-stress";
import {
  computeFisherBreakeven,
  computeRealYieldSnapshot,
  isOfzLinker,
} from "../real-yield-breakeven";
import {
  computeErpSnapshot,
  computeImpliedDivYieldSeries,
  ERP_MIN_STATS_POINTS,
  VALUATION_GUIDE_TEXT,
  ERP_REGIME_LABELS,
} from "../equity-risk-premium";

const AS_OF = "2026-01-15";
const ZCYC: ZcycPoint[] = [
  { tenorYears: 3, ytmPercent: 15.0 },
  { tenorYears: 5, ytmPercent: 16.0 },
];

function linkerRow(secid: string, matDate: string, yieldPercent: number, volumeRub = 10_000_000): RawBondCandidate {
  return {
    secid, isin: secid, shortName: `ОФЗ-ИН ${secid}`, boardId: "TQOB",
    bondType: "ОФЗ-ПД (амортизация) — не подходит", faceUnit: "RUB", faceValue: 1000,
    pricePercent: 100, lotSize: 1, listLevel: 1, matDate, offerDate: null, yieldPercent,
    durationYears: null, dailyVolumeRub: volumeRub, bid: null, ask: null,
  };
}

/** bondType с «индексируемым» — как у реальных ОФЗ-ИН на TQOB. */
function realLinkerRow(secid: string, matDate: string, yieldPercent: number, volumeRub = 10_000_000): RawBondCandidate {
  const row = linkerRow(secid, matDate, yieldPercent, volumeRub);
  row.bondType = "ОФЗ-ИН (индексируемым номиналом)";
  return row;
}

function linkerRowByYears(secid: string, years: number, yieldPercent: number, volumeRub = 10_000_000): RawBondCandidate {
  const matMs = Date.parse(`${AS_OF}T00:00:00Z`) + Math.round(years * 365.25) * 86_400_000;
  return realLinkerRow(secid, new Date(matMs).toISOString().slice(0, 10), yieldPercent, volumeRub);
}

function candleSeries(startIso: string, count: number, valueFn: (i: number) => number) {
  const base = Date.parse(`${startIso}T00:00:00Z`);
  return Array.from({ length: count }, (_, i) => {
    const date = new Date(base + i * 86_400_000).toISOString().slice(0, 10);
    const v = valueFn(i);
    return { date, open: v, high: v, low: v, close: v };
  });
}

describe("BR1: Фишер + интерполяция КБД", () => {
  it("4 г., 7.0 % → nominal 15.50, breakeven 7.94 (±0.01)", () => {
    const rows = [linkerRowByYears("SU52004RMFS4", 4.0, 7.0)];
    const snap = computeRealYieldSnapshot(rows, ZCYC, AS_OF, {});
    expect(snap.sampleCount).toBe(1);
    expect(snap.linkers[0]!.nominalZcycPct).toBeCloseTo(15.5, 2);
    expect(snap.linkers[0]!.breakevenPct).toBeCloseTo(7.94, 2);
    expect(snap.medianBreakevenPct).toBeCloseTo(7.94, 2);
    expect(snap.benchmarkSecid).toBe("SU52004RMFS4");
  });

  it("computeFisherBreakeven: точная формула, не разность", () => {
    expect(computeFisherBreakeven(16, 7)).toBeCloseTo(8.41, 2);
    expect(computeFisherBreakeven(Number.NaN, 7)).toBeNull();
  });
});

describe("BR2: фильтры ОФЗ-ИН", () => {
  it("срок < 1 г. и FIXED_COUPON отсечены; медиана 2 валидных = 7.00, бенчмарк ~5 лет", () => {
    const rows = [
      linkerRowByYears("SU52001RMFS1", 0.5, 6.0),       // < 1 г. — отсечён
      linkerRow("SU26238RMFS1", "2031-02-05", 6.5),     // FIXED_COUPON — отсечён
      linkerRowByYears("SU52005RMFS5", 5.0, 6.5),
      linkerRowByYears("SU52006RMFS6", 6.0, 7.5),
    ];
    expect(isOfzLinker(rows[0]!, AS_OF)).toBeNull();
    expect(isOfzLinker(rows[1]!, AS_OF)).toBeNull();
    const snap = computeRealYieldSnapshot(rows, ZCYC, AS_OF, {});
    expect(snap.sampleCount).toBe(2);
    expect(snap.medianRealYieldPct).toBeCloseTo(7.0, 2);
    expect(snap.benchmarkSecid).toBe("SU52005RMFS5");
    expect(snap.linkers.every((q) => q.breakevenPct !== null)).toBe(true);
  });

  it("при открытом рынке неликвидный выпуск отсечён, если есть ликвидные", () => {
    const rows = [
      linkerRowByYears("SU52005RMFS5", 5.0, 6.5, 20_000_000),
      linkerRowByYears("SU52006RMFS6", 6.0, 9.9, 0),
    ];
    const snap = computeRealYieldSnapshot(rows, ZCYC, AS_OF, {});
    expect(snap.sampleCount).toBe(1);
    expect(snap.medianRealYieldPct).toBeCloseTo(6.5, 2);
    const closedSnap = computeRealYieldSnapshot(rows, ZCYC, AS_OF, { marketClosed: true });
    expect(closedSnap.sampleCount).toBe(2);
  });
});

describe("BR3: закрытый рынок / пустая КБД", () => {
  it("marketClosed=true и dailyVolumeRub=0 включаются; пустая КБД → breakeven null", () => {
    const rows = [
      linkerRowByYears("SU52005RMFS5", 5.0, 6.5, 0),
      linkerRowByYears("SU52006RMFS6", 6.0, 7.5, 0),
    ];
    const snap = computeRealYieldSnapshot(rows, [], AS_OF, { marketClosed: true });
    expect(snap.sampleCount).toBe(2);
    expect(snap.medianRealYieldPct).toBeCloseTo(7.0, 2);
    expect(snap.medianBreakevenPct).toBeNull();
    expect(snap.linkers.every((q) => q.nominalZcycPct === null && q.breakevenPct === null)).toBe(true);
  });
});

describe("ERP1: дивидендная доходность из разрыва MCFTR/IMOEX", () => {
  it("IMOEX +10 %, MCFTR +21 % → divYield 10.00; ERP к RU05Y=15 → −5.00, к RUSFAR=16.5 → −6.50", () => {
    const n = 253;
    const imoex = candleSeries("2025-01-01", n, (i) => 3000 + i * (300 / 252));
    const mcftr = candleSeries("2025-01-01", n, (i) => 6000 + i * (1260 / 252));
    const ru05y = candleSeries("2025-01-01", n, () => 15.0);
    const rusfar = candleSeries("2025-01-01", n, () => 16.5);
    const series = computeImpliedDivYieldSeries(mcftr, imoex);
    expect(series.length).toBe(1);
    expect(series[0]!.divYield12mPct).toBeCloseTo(10.0, 2);
    const snap = computeErpSnapshot(mcftr, imoex, ru05y, rusfar);
    expect(snap.divYield12mPct).toBeCloseTo(10.0, 2);
    expect(snap.ru05yPct).toBeCloseTo(15.0, 2);
    expect(snap.erpOfz5yPct).toBeCloseTo(-5.0, 2);
    expect(snap.erpRusfarPct).toBeCloseTo(-6.5, 2);
  });
});

describe("ERP2: 5Y-статистика и shortWindow", () => {
  function erpWithHistory(totalPoints: number, ru05yGapDays = 0) {
    const n = 252 + totalPoints;
    // IMOEX/MCFTR растут экспоненциально → 12M-доходность постоянна; детерминированная
    // микровариация MCFTR даёт ненулевой разброс ERP (~10 % ± 0.1), без выбросов.
    const imoex = candleSeries("2025-01-01", n, (i) => 3000 * Math.pow(1.1, i / 252));
    const mcftr = candleSeries("2025-01-01", n, (i) => {
      const wiggle = 1 + (((i * 7) % 13) / 13 - 0.5) * 0.002;
      return 6000 * Math.pow(1.21, i / 252) * wiggle;
    });
    const ru05y = candleSeries("2025-01-01", n - ru05yGapDays, () => 15.0);
    const rusfar = candleSeries("2025-01-01", n, () => 16.5);
    return computeErpSnapshot(mcftr, imoex, ru05y, rusfar);
  }

  it("n = 100 (в [60; 503)): percentile/zScore/p10/p50/p90 заполнены, shortWindow = true", () => {
    const snap = erpWithHistory(100);
    expect(snap.sampleCount).toBe(100);
    expect([snap.percentile, snap.zScore, snap.p10, snap.p50, snap.p90]).not.toContain(null);
    expect(snap.shortWindow).toBe(true);
    expect(snap.regime).not.toBe("insufficient");
  });

  it(`n = 59 (< ${ERP_MIN_STATS_POINTS}) → все статистики null и regime = insufficient`, () => {
    const snap = erpWithHistory(59);
    expect(snap.sampleCount).toBe(59);
    expect([snap.percentile, snap.zScore, snap.p10, snap.p90]).toContain(null);
    expect(snap.shortWindow).toBe(true);
    expect(snap.regime).toBe("insufficient");
  });

  it("n = 760 (> 504 и внутри окна 1826 дн.): статистика по полной истории, shortWindow = false", () => {
    const snap = erpWithHistory(760);
    expect(snap.sampleCount).toBe(760);
    expect(snap.shortWindow).toBe(false);
    expect([snap.percentile, snap.zScore, snap.p10, snap.p50, snap.p90]).not.toContain(null);
    expect(snap.history.length).toBe(252);
  });

  it("≥60 валидных точек истории, но последняя без RU05Y (лаг > 14 дн.): percentile/zScore null, insufficient", () => {
    const snap = erpWithHistory(100, 15);
    expect(snap.erpOfz5yPct).toBeNull();
    expect(snap.sampleCount).toBe(99);
    expect([snap.percentile, snap.zScore, snap.p10, snap.p90]).toContain(null);
    expect(snap.regime).toBe("insufficient");
    expect(snap.shortWindow).toBe(true);
  });
});

describe("ERP3: as-of лаг RU05Y (≤ 14 кал. дней)", () => {
  function erpWithRu05yGap(gapDays: number) {
    const n = 253;
    const imoex = candleSeries("2025-01-01", n, (i) => 3000 + i * (300 / 252));
    const mcftr = candleSeries("2025-01-01", n, (i) => 6000 + i * (1260 / 252));
    const ru05y = candleSeries("2025-01-01", n - gapDays, () => 15.0);
    return computeErpSnapshot(mcftr, imoex, ru05y, candleSeries("2025-01-01", n, () => 16.5));
  }

  it("пропуск 4 кал. дней берёт последнее значение RU05Y", () => {
    const snap = erpWithRu05yGap(4);
    expect(snap.ru05yPct).toBeCloseTo(15.0, 2);
    expect(snap.erpOfz5yPct).toBeCloseTo(-5.0, 2);
  });

  it("пропуск > 14 кал. дней отбрасывает точку: ru05yPct и erpOfz5yPct null", () => {
    const snap = erpWithRu05yGap(15);
    expect(snap.ru05yPct).toBeNull();
    expect(snap.erpOfz5yPct).toBeNull();
  });
});

describe("ERP4: regex-замок тона (0 торговых глаголов)", () => {
  it("гайд и режимы ERP без торговых глаголов", () => {
    const all = [VALUATION_GUIDE_TEXT, ...Object.values(ERP_REGIME_LABELS)].join(" ");
    expect(all).not.toMatch(
      /покупай|продавай|фиксируй|сокращай|докупи|рекомендуем|советую|держите|покупать|продавать|входить|фиксировать|бери|скидывай/i,
    );
  });
});
