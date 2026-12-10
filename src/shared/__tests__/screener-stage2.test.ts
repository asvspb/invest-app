import { describe, expect, it } from "vitest";
import { evaluateCorpRubCandidates } from "@shared/screener-bonds";
import { evaluateEquityCandidates } from "@shared/screener-equities";
import { evaluateIndexCandidates } from "@shared/screener-indices";
import type {
  EquitySeriesPoint,
  RawBondCandidate,
  RawEquityCandidate,
  RawIndexInput,
  ScreenerEvalContext,
} from "@shared/screener-types";

const CTX: ScreenerEvalContext = {
  asOfDate: "2026-12-10",
  keyRatePercent: 14,
  horizonYears: 4,
};

const FIXED_COUPON = "Облигация с фиксированным (известным) купоном";

function makeSeries(
  days: number,
  dailyRet: number,
  start = 100,
  dipAt?: { idx: number; factor: number },
): EquitySeriesPoint[] {
  const out: EquitySeriesPoint[] = [];
  const startMs = Date.parse("2026-01-01T00:00:00Z");
  let price = start;
  for (let i = 0; i < days; i += 1) {
    if (i > 0) price *= 1 + dailyRet;
    const effective = dipAt && i >= dipAt.idx && i < dipAt.idx + 10 ? price * dipAt.factor : price;
    out.push({
      date: new Date(startMs + i * 86_400_000).toISOString().slice(0, 10),
      close: Number(effective.toFixed(4)),
      valueRub: 2_500_000_000,
    });
  }
  return out;
}

const IMOEX_FLAT = makeSeries(240, 0.0002, 2800);

function makeEquity(overrides: Partial<RawEquityCandidate> = {}): RawEquityCandidate {
  return {
    secid: "SBER",
    isin: "RU0009029540",
    shortName: "Сбербанк",
    priceRub: 280,
    lotSize: 10,
    listLevel: 1,
    dailyVolumeRub: 2_500_000_000,
    bid: 279.9,
    ask: 280.1,
    history: makeSeries(240, 0.0008, 250),
    dividends: [
      { registryCloseDate: "2022-07-10", value: 25 },
      { registryCloseDate: "2023-07-10", value: 25 },
      { registryCloseDate: "2024-07-10", value: 33.3 },
      { registryCloseDate: "2025-07-10", value: 34.8 },
      { registryCloseDate: "2026-07-10", value: 36.0 },
    ],
    adv60dRub: 2_500_000_000,
    ...overrides,
  };
}

describe("screener-stage2: Акции РФ (TQBR)", () => {
  it("1. Голубая фишка (LOW долг, 5/5 лет дивов) получает грейд A (score >= 78)", () => {
    const res = evaluateEquityCandidates([makeEquity()], IMOEX_FLAT, CTX);
    const item = res.items[0]!;
    expect(item.passedGates).toBe(true);
    expect(item.grade).toBe("A");
    expect(item.score).toBeGreaterThanOrEqual(78);
    expect(item.dividendYearsHit).toBe(5);
  });

  it("2. Акция с долгом WATCH (GAZP) или 2-го уровня листинга → REJECT несмотря на высокий RS", () => {
    const watch = makeEquity({ secid: "GAZP", shortName: "Газпром", history: makeSeries(240, 0.0015, 120) });
    const tier2 = makeEquity({ secid: "SBER", listLevel: 2, history: makeSeries(240, 0.0015, 120) });
    const res = evaluateEquityCandidates([watch, tier2], IMOEX_FLAT, CTX);
    expect(res.counts.rejected).toBe(2);
    expect(res.items[0]!.score).toBe(0);
    expect(res.items[1]!.score).toBe(0);
  });

  it("3. Падающий нож (MaxDD > 35 % или RS_6M < -15 %) → REJECT с причиной", () => {
    const deepDip = makeEquity({
      secid: "LKOH",
      shortName: "ЛУКОЙЛ",
      history: makeSeries(240, 0.0002, 7000, { idx: 180, factor: 0.55 }),
    });
    const lagging = makeEquity({
      secid: "NVTK",
      shortName: "НОВАТЭК",
      history: makeSeries(240, -0.0014, 1200),
    });
    const res = evaluateEquityCandidates([deepDip, lagging], IMOEX_FLAT, CTX);
    expect(res.counts.rejected).toBe(2);
    expect(res.items.find((x) => x.secid === "LKOH")!.rejectReasonsRu.some((r) => r.includes("35 %"))).toBe(true);
    expect(res.items.find((x) => x.secid === "NVTK")!.rejectReasonsRu.some((r) => r.includes("IMOEX"))).toBe(true);
  });
});

describe("screener-stage2: Индексы и Рублёвые корпораты AAA–AA", () => {
  it("4. Секторный индекс с RS_6M = -12.5 % к IMOEX → REJECT", () => {
    const weakSector: RawIndexInput = {
      secid: "MOEXEU",
      nameRu: "Электроэнергетика",
      kind: "sector",
      series: makeSeries(240, -0.0009, 2000),
    };
    const res = evaluateIndexCandidates([weakSector], { imoexSeries: IMOEX_FLAT, rusfarAnnualPct: 15 }, CTX);
    expect(res.items[0]!.grade).toBe("REJECT");
  });

  it("5. Макро-индекс в бычьем тренде (A/B) vs медвежьем ниже SMA-200 (REJECT)", () => {
    const bull: RawIndexInput = {
      secid: "MCFTR",
      nameRu: "Индекс МосБиржи полной доходности",
      kind: "macro",
      series: makeSeries(240, 0.0012, 6000),
    };
    const bear: RawIndexInput = {
      secid: "RGBITR",
      nameRu: "Индекс ОФЗ полной доходности",
      kind: "macro",
      series: makeSeries(240, -0.0007, 600),
    };
    const res = evaluateIndexCandidates([bull, bear], { imoexSeries: IMOEX_FLAT, rusfarAnnualPct: 15 }, CTX);
    const bullItem = res.items.find((x) => x.secid === "MCFTR")!;
    const bearItem = res.items.find((x) => x.secid === "RGBITR")!;
    expect(["A", "B"]).toContain(bullItem.grade);
    expect(bearItem.grade).toBe("REJECT");
  });

  it("6. Рублёвый корпорат AAA в норме (17 %) vs скрытый дистресс (24.5 % > КС + 600 б.п.)", () => {
    const normal: RawBondCandidate = {
      secid: "SBER01", isin: null, shortName: "Сбер БО-01", boardId: "TQCB",
      bondType: FIXED_COUPON, faceUnit: "SUR", faceValue: 1000, pricePercent: 99,
      lotSize: 1, listLevel: 1, matDate: "2028-10-01", offerDate: null,
      yieldPercent: 17.0, durationYears: 1.8, dailyVolumeRub: 30_000_000, bid: 98.9, ask: 99.1,
    };
    const distress: RawBondCandidate = {
      ...normal, secid: "SBER_STRESS", yieldPercent: 24.5,
    };
    const res = evaluateCorpRubCandidates([normal, distress], CTX);
    expect(res.items.find((x) => x.secid === "SBER01")!.passedGates).toBe(true);
    const bad = res.items.find((x) => x.secid === "SBER_STRESS")!;
    expect(bad.grade).toBe("REJECT");
    expect(bad.rejectReasonsRu.some((r) => r.includes("600 б.п."))).toBe(true);
  });

  it("7. Дедупликация дат: 120 уникальных дней, продублированных до 240 строк, не обходят порог 180 дней", () => {
    const shortUnique = makeSeries(120, 0.0008, 250);
    const duplicated = [...shortUnique, ...shortUnique];
    const eq = makeEquity({ history: duplicated });
    const res = evaluateEquityCandidates([eq], IMOEX_FLAT, CTX);
    expect(res.items[0]!.grade).toBe("REJECT");
    expect(res.items[0]!.rejectReasonsRu.some((r) => r.includes("180 дней"))).toBe(true);
  });
});
