/**
 * @fileoverview Тесты привязки событий к тикерам/секторам (матрица §4.1 ТЗ-2).
 */

import { describe, expect, it } from "vitest";
import {
  WATCHLIST_TICKER_SECTOR, baseTickerOf, relevantEventsForTicker, sectorOfWatchlistTicker,
  tickerKindOf,
} from "../calendar-binding";
import type { CalendarEvent } from "../calendar-types";

function event(patch: Partial<CalendarEvent>): CalendarEvent {
  return {
    id: "test:event",
    date: "2027-03-18",
    timeMsk: null,
    timezone: "Europe/Moscow",
    type: "cbr_rate",
    category: "dkp",
    importance: "high",
    status: "planned",
    unconfirmed: false,
    movedFromDate: null,
    title: "Заседание КС",
    details: null,
    tickers: [],
    sectors: [],
    impactRules: [],
    sourceKind: "cbr",
    sourceName: "ЦБ РФ",
    sourceUrl: null,
    forecast: null,
    actual: null,
    previous: null,
    ...patch,
  };
}

describe("справочник watchlist", () => {
  it("SBER.TQBR → finance, LKOH → oilgas, stripping .TQBR", () => {
    expect(sectorOfWatchlistTicker("SBER.TQBR")).toBe("finance");
    expect(sectorOfWatchlistTicker("lkoh")).toBe("oilgas");
    expect(sectorOfWatchlistTicker("UNKNOWN")).toBeNull();
    expect(baseTickerOf("SBER.TQBR")).toBe("SBER");
    expect(baseTickerOf("IMOEX")).toBe("IMOEX");
  });
  it("классификация тикеров", () => {
    expect(tickerKindOf("SBER.TQBR")).toBe("equity");
    expect(tickerKindOf("SU26238RMFS4")).toBe("bond");
    expect(tickerKindOf("RU000A107RZ0")).toBe("bond");
    expect(tickerKindOf("RGBI")).toBe("macro_credit");
    expect(tickerKindOf("RU05Y")).toBe("macro_credit");
    expect(tickerKindOf("IMOEX")).toBe("macro_index");
    expect(tickerKindOf("MCFTR")).toBe("macro_index");
    expect(tickerKindOf("MOEXOG")).toBe("sector_index");
    expect(tickerKindOf("MREFTR")).toBe("sector_index");
    expect(tickerKindOf("USDRUB")).toBe("other");
  });
});

describe("акция: SBER.TQBR (§4.1 строка 1)", () => {
  const equity = [
    event({ id: "div", type: "dividend_ex", tickers: ["SBER"] }),
    event({ id: "sector", type: "cbr_publication", sectors: ["finance"] }),
    event({ id: "dkp", type: "cbr_rate" }),
    event({ id: "exp", type: "moex_expiration", tickers: ["IMOEX", "MIX"] }),
    event({ id: "exp-other", type: "moex_expiration", tickers: ["GOLD"] }),
    event({ id: "other-sector", type: "dividend_ex", tickers: ["GAZP"] }),
    event({ id: "holiday", type: "moex_holiday" }),
    event({ id: "cancelled", type: "dividend_ex", tickers: ["SBER"], status: "cancelled" }),
  ];
  it("див/сектор/ДКП/индексная экспирация проходят, чужие дивиденды и праздники — нет", () => {
    const ids = relevantEventsForTicker(equity, "SBER.TQBR").map((e) => e.id);
    expect(ids).toEqual(["div", "sector", "dkp", "exp"]);
  });
});

describe("облигация: SU26238RMFS4 (§4.1 строка 2)", () => {
  const bond = [
    event({ id: "coupon", type: "bond_coupon", tickers: ["SU26238RMFS4"] }),
    event({ id: "ldv", type: "ldv_date", tickers: ["SU26238RMFS4"] }),
    event({ id: "dkp", type: "cbr_rate" }),
    event({ id: "tax-law", type: "legislation", impactRules: ["ndfl_scale_2027"] }),
    event({ id: "sec-law", type: "legislation", sectors: ["finance"], impactRules: [] }),
    event({ id: "div", type: "dividend_ex", tickers: ["SBER"] }),
  ];
  it("потоки/ЛДВ/ДКП/налоговый закон проходят, чужие дивиденды — нет", () => {
    const ids = relevantEventsForTicker(bond, "SU26238RMFS4").map((e) => e.id);
    expect(ids).toEqual(["coupon", "ldv", "dkp", "tax-law"]);
  });
});

describe("индексы и макро (§4.1 строка 3)", () => {
  const macro = [
    event({ id: "dkp", type: "cbr_rate" }),
    event({ id: "survey", type: "cbr_survey" }),
    event({ id: "review", type: "moex_index_review" }),
    event({ id: "holiday", type: "moex_holiday" }),
    event({ id: "exp", type: "moex_expiration", tickers: ["MIX"] }),
    event({ id: "gold-exp", type: "moex_expiration", tickers: ["GOLD"] }),
    event({ id: "general-law", type: "legislation" }),
    event({ id: "div", type: "dividend_ex", tickers: ["SBER"] }),
  ];
  it("IMOEX: ДКП/пересмотр/праздник/индексная экспирация/общие законы", () => {
    const ids = relevantEventsForTicker(macro, "IMOEX").map((e) => e.id);
    expect(ids).toEqual(["dkp", "review", "holiday", "exp", "general-law"]);
  });
  it("RGBI: ДКП + налоговые законы, без экспираций", () => {
    const ids = relevantEventsForTicker(macro, "RGBI").map((e) => e.id);
    expect(ids).toEqual(["dkp", "survey"]);
  });
  it("отраслевой MOEXOG: события сектора oilgas + ДКП; MREFTR → realestate", () => {
    const sector = [
      event({ id: "oil-div", type: "dividend_ex", tickers: ["LKOH"] }),
      event({ id: "dkp", type: "cbr_rate" }),
      event({ id: "other", type: "dividend_ex", tickers: ["SBER"] }),
    ];
    const ids = relevantEventsForTicker(sector, "MOEXOG").map((e) => e.id);
    // Отраслевой индекс: ДКП всегда, события сектора — через sectors; чужие дивы — нет.
    expect(ids).toEqual(["dkp"]);
    const withSectors = relevantEventsForTicker([
      event({ id: "oil-sector", sectors: ["oilgas"], type: "dividend_ex" }),
      event({ id: "realestate", sectors: ["realestate"], type: "earnings" }),
    ], "MOEXOG").map((e) => e.id);
    expect(withSectors).toEqual(["oil-sector"]);
    expect(relevantEventsForTicker([{ ...event({ id: "re" }), sectors: ["realestate"] }], "MREFTR")
      .map((e) => e.id)).toEqual(["re"]);
  });
});

describe("реальный выход parseIssFortsExpirations (P1-2)", () => {
  it("moex_expiration с tickers=['IMOEX'] релевантен акции и IMOEX", () => {
    const exp = event({ id: "moex:exp:2027-03-18", type: "moex_expiration", tickers: ["IMOEX"] });
    expect(relevantEventsForTicker([exp], "SBER.TQBR").map((e) => e.id)).toEqual(["moex:exp:2027-03-18"]);
    expect(relevantEventsForTicker([exp], "IMOEX").map((e) => e.id)).toEqual(["moex:exp:2027-03-18"]);
    const gold = event({ id: "moex:exp:gold", type: "moex_expiration", tickers: ["XAU", "BR"] });
    expect(relevantEventsForTicker([gold], "SBER.TQBR")).toEqual([]);
  });
});

describe("справочник полон", () => {
  it("все ключи — валидные SectorKey, тикеры уникальны", () => {
    const sectors = new Set(Object.values(WATCHLIST_TICKER_SECTOR));
    const tickers = Object.keys(WATCHLIST_TICKER_SECTOR);
    expect(sectors.size).toBe(7); // без realestate — у сектора нет watchlist-тикеров
    expect(new Set(tickers).size).toBe(tickers.length);
    expect(tickers).toContain("SBER");
    expect(tickers).toContain("NKNCP");
  });
});
