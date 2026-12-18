import { describe, expect, it } from "vitest";
import {
  classifyBpifCategory,
  computeAnnualizedReturn,
  computeBpifReturn,
  computePremiumPct,
  computeTrackingDiffPp,
  detectBpifAnomalies,
  matchBpifInav,
  type InavQuote,
} from "@shared/screener-bpif";

function inavMap(entries: Record<string, [number, string]>): Map<string, InavQuote> {
  const map = new Map<string, InavQuote>();
  for (const [id, [value, currencyId]] of Object.entries(entries)) {
    map.set(id, { value, currencyId });
  }
  return map;
}

describe("screener-bpif: категории и бенчмарки", () => {
  it("1. classifyBpifCategory раскладывает топовые фонды по 6 категориям", () => {
    for (const secid of ["LQDT", "SBMM", "AKMM", "BCSD", "CASH"]) {
      expect(classifyBpifCategory(secid, `${secid} ETF`)).toEqual({
        category: "money_market", benchmarkId: "RUSFARIND",
      });
    }
    for (const secid of ["TMOS", "SBMX", "EQMX"]) {
      expect(classifyBpifCategory(secid, `${secid} ETF`)).toEqual({ category: "equities", benchmarkId: "MCFTR" });
    }
    for (const secid of ["GOLD", "TGLD", "SBGD", "AKGD"]) {
      expect(classifyBpifCategory(secid, `${secid} ETF`)).toEqual({ category: "gold", benchmarkId: "GLDRUB_TOM" });
    }
    expect(classifyBpifCategory("SBLB", "SBLB ETF")).toEqual({ category: "bonds", benchmarkId: "RGBITR" });
    for (const secid of ["SBFR", "SBRB", "TPAY"]) {
      expect(classifyBpifCategory(secid, `${secid} iNAV`)).toEqual({ category: "bonds", benchmarkId: "RUCBITR1Y" });
    }
    for (const secid of ["CNYM", "TCNY", "SBCB"]) {
      expect(classifyBpifCategory(secid, `${secid} ETF`)).toEqual({ category: "fx", benchmarkId: null });
    }
    expect(classifyBpifCategory("STME", "STME ETF")).toEqual({ category: "mixed", benchmarkId: null });
  });

  it("1b. regex-фолбэк по названию работает для неизвестных тикеров", () => {
    expect(classifyBpifCategory("XXXX", "БПИФ на золото")).toEqual({ category: "gold", benchmarkId: "GLDRUB_TOM" });
    expect(classifyBpifCategory("YYYY", "Фонд юаней")).toEqual({ category: "fx", benchmarkId: null });
    expect(classifyBpifCategory("ZZZZ", "Фонд денежного рынка")).toEqual({
      category: "money_market", benchmarkId: "RUSFARIND",
    });
    expect(classifyBpifCategory("AAAA", "ОФЗ активный")).toEqual({ category: "bonds", benchmarkId: "RGBITR" });
    expect(classifyBpifCategory("BBBB", "Флоатеры облигации")).toEqual({
      category: "bonds", benchmarkId: "RUCBITR1Y",
    });
    expect(classifyBpifCategory("CCCC", "Индекс Мосбиржи")).toEqual({ category: "equities", benchmarkId: "MCFTR" });
    expect(classifyBpifCategory("DDDD", "Непонятный фонд")).toEqual({ category: "mixed", benchmarkId: null });
    expect(classifyBpifCategory("XFLT", "БПИФ Первая Облигации флоатеры")).toEqual({
      category: "bonds", benchmarkId: "RUCBITR1Y",
    });
    expect(classifyBpifCategory("XMM", "БПИФ Альфа Денежный рынок")).toEqual({
      category: "money_market", benchmarkId: "RUSFARIND",
    });
  });
});

describe("screener-bpif: iNAV и премия", () => {
  it("2. matchBpifInav: Т-Капитал TCNY берёт рублёвый TCNYB без FX", () => {
    const map = inavMap({
      TCNYA: [1.0533, "CNY"],
      TCNYB: [13.0423, "RUB"],
    });
    const match = matchBpifInav("TCNY", map, { CNY: 12.3969 });
    expect(match).not.toBeNull();
    expect(match?.inavId).toBe("TCNYB");
    expect(match?.fxConverted).toBe(false);
    expect(match?.inavRub).toBeCloseTo(13.0423, 4);
  });

  it("2b. matchBpifInav: CNYM (CNYMM в CNY) пересчитывается через курс ЦБ, без курса → null", () => {
    const map = inavMap({ CNYMM: [11.416, "CNY"] });
    const match = matchBpifInav("CNYM", map, { CNY: 12.3969 });
    expect(match).not.toBeNull();
    expect(match?.inavId).toBe("CNYMM");
    expect(match?.fxConverted).toBe(true);
    expect(match?.inavCurrency).toBe("CNY");
    expect(match?.inavRub).toBeCloseTo(141.52, 2);
    expect(matchBpifInav("CNYM", map, {})).toBeNull();
  });

  it("3. computePremiumPct: +0.13 % для LQDT и null для битого PRIE (+24690 %)", () => {
    expect(computePremiumPct(2.162, 2.1593)).toBe(0.13);
    expect(computePremiumPct(947, 3.82)).toBeNull();
    expect(computePremiumPct(0, 100)).toBeNull();
  });
});

describe("screener-bpif: доходность, годовая, tracking difference", () => {
  it("4. computeBpifReturn: LQDT +15.33 % за 1Г и null на сплите 10×", () => {
    expect(computeBpifReturn(2.1619, 1.8745)).toBe(15.33);
    expect(computeBpifReturn(100, 10)).toBeNull();
    expect(computeBpifReturn(1, 10)).toBeNull();
  });

  it("5. computeAnnualizedReturn: +3.49 % за 91 день → ~14.75 % годовых", () => {
    const annual = computeAnnualizedReturn(3.49, 91);
    expect(annual).not.toBeNull();
    expect(annual!).toBeCloseTo(14.75, 1);
  });

  it("6. computeTrackingDiffPp: LQDT −0.16 п.п., AKMM −0.51 п.п.", () => {
    expect(computeTrackingDiffPp(15.33, 15.49)).toBe(-0.16);
    expect(computeTrackingDiffPp(14.98, 15.49)).toBe(-0.51);
    expect(computeTrackingDiffPp(15.33, null)).toBeNull();
  });
});

describe("screener-bpif: аномалии", () => {
  it("7. пятничная премия ФДМ +0.15 % не поднимает алерт", () => {
    expect(detectBpifAnomalies({
      category: "money_market", premiumPct: 0.15, spreadPct: 0.01, trackingDiff1yPp: -0.16,
    })).toEqual([]);
  });

  it("7b. пороги премии ФДМ: +0.50 % → warn, +1.20 % → danger", () => {
    const warn = detectBpifAnomalies({
      category: "money_market", premiumPct: 0.5, spreadPct: null, trackingDiff1yPp: null,
    });
    expect(warn.map((a) => [a.kind, a.severity])).toEqual([["premium_high", "warn"]]);
    const danger = detectBpifAnomalies({
      category: "money_market", premiumPct: 1.2, spreadPct: null, trackingDiff1yPp: null,
    });
    expect(danger.map((a) => [a.kind, a.severity])).toEqual([["premium_high", "danger"]]);
  });

  it("7c. акции: дисконт −2.0 % → info, отставание −3.2 п.п. → lag_high warn", () => {
    const res = detectBpifAnomalies({
      category: "equities", premiumPct: -2.0, spreadPct: null, trackingDiff1yPp: -3.2,
    });
    const kinds = res.map((a) => [a.kind, a.severity]);
    expect(kinds).toContainEqual(["discount_deep", "info"]);
    expect(kinds).toContainEqual(["lag_high", "warn"]);
  });
});
