import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  activeTickersList,
  allCachedQuotes,
  cachedQuote,
  isPlausibleBar,
  markActive,
  MAX_JUMP_RATIO,
  resetQuoteScheduler,
  runFastLane,
  storeQuote,
} from "../quote-scheduler";
import { parseIssMarketData } from "../quote-iss-parse";
import { quoteFromIssRow, type QuoteBar } from "../quote-providers";

function bar(close: number, date = "2026-12-11"): QuoteBar {
  return {
    ticker: "IMOEX",
    date,
    open: close,
    high: close,
    low: close,
    close,
    source: "moex_iss",
    lane: "fast",
    updatedAt: new Date().toISOString(),
    stale: false,
  };
}

describe("markActive — приоритет опроса", () => {
  beforeEach(() => { resetQuoteScheduler(); });
  afterEach(() => { resetQuoteScheduler(); });

  it("активный тикер попадает в список", () => {
    const now = new Date("2026-12-11T10:00:00Z");
    markActive("IMOEX", now);
    expect(activeTickersList(now)).toContain("IMOEX");
  });

  it("по истечении TTL тикер выпадает из списка", () => {
    const now = new Date("2026-12-11T10:00:00Z");
    markActive("IMOEX", now);
    const later = new Date(now.getTime() + 10 * 60_000);
    expect(activeTickersList(later)).not.toContain("IMOEX");
  });
});

describe("isPlausibleBar — антискачок шкалы", () => {
  beforeEach(() => { resetQuoteScheduler(); });
  afterEach(() => { resetQuoteScheduler(); });

  it("первый бар всегда принимается", () => {
    expect(isPlausibleBar("IMOEX", 100)).toBe(true);
  });

  it("умеренное изменение принимается", () => {
    storeQuote(bar(100));
    expect(isPlausibleBar("IMOEX", 100 * (1 + MAX_JUMP_RATIO / 2))).toBe(true);
  });

  it("скачок больше порога отвергается", () => {
    storeQuote(bar(100));
    expect(isPlausibleBar("IMOEX", 100 * (1 + MAX_JUMP_RATIO + 0.05))).toBe(false);
  });
});

describe("storeQuote — RAM-кеш", () => {
  beforeEach(() => { resetQuoteScheduler(); });
  afterEach(() => { resetQuoteScheduler(); });

  it("бар попадает в RAM-кеш", () => {
    storeQuote(bar(3000));
    expect(cachedQuote("IMOEX")?.close).toBe(3000);
  });

  it("аномальный скачок не принимается", () => {
    storeQuote(bar(100));
    storeQuote(bar(400));
    expect(cachedQuote("IMOEX")?.close).toBe(100);
  });
});

describe("parseIssMarketData — индексы и акции", () => {
  const columns = ["SECID", "LAST", "CURRENTVALUE", "OPENVALUE", "HIGH", "LOW", "TRADEDATE"];

  it("индекс: цена берётся из CURRENTVALUE, когда LAST пуст", () => {
    const raw = {
      marketdata: {
        columns,
        data: [["IMOEX", null, 2212.07, 2220.07, 2221.14, 2210.26, "2026-12-11"]],
      },
    };
    const rows = parseIssMarketData(raw);
    expect(rows[0]?.last).toBe(2212.07);
    expect(rows[0]?.date).toBe("2026-12-11");
  });

  it("акция: цена берётся из LAST", () => {
    const raw = {
      marketdata: {
        columns,
        data: [["SBER", 276.97, 277.1, 276.9, 278.61, 276.83, "2026-12-11"]],
      },
    };
    expect(parseIssMarketData(raw)[0]?.last).toBe(276.97);
  });

  it("пустой marketdata — пустой список", () => {
    expect(parseIssMarketData({})).toEqual([]);
    expect(parseIssMarketData(null)).toEqual([]);
  });
});

describe("parseIssMarketData — TQBR/CETS без TRADEDATE", () => {
  const columns = ["SECID", "LAST", "OPEN", "HIGH", "LOW", "SYSTIME"];

  it("дата берётся из SYSTIME, open — из OPEN (не схлопывается в close)", () => {
    const raw = {
      marketdata: {
        columns,
        data: [["SBER", 276.97, 278, 278.61, 276.83, "2026-12-11 18:45:00"]],
      },
    };
    const row = parseIssMarketData(raw)[0];
    expect(row?.date).toBe("2026-12-11");
    expect(row?.open).toBe(278);
    expect(row?.open).not.toBe(row?.last);
  });

  it("выходной день отбрасывается: MOEX по субботам не торгует", () => {
    const raw = {
      marketdata: {
        columns,
        data: [["SBER", 276.97, 278, 278.61, 276.83, "2026-12-12 19:00:19"]],
      },
    };
    expect(parseIssMarketData(raw)[0]?.date).toBe("");
  });

  it("ни TRADEDATE, ни SYSTIME — дата пустая", () => {
    const raw = {
      marketdata: {
        columns: ["SECID", "LAST", "OPEN", "HIGH", "LOW"],
        data: [["SBER", 276.97, 278, 278.61, 276.83]],
      },
    };
    expect(parseIssMarketData(raw)[0]?.date).toBe("");
  });
});

describe("quoteFromIssRow — без даты торгового дня", () => {
  const route = { ticker: "SBER.TQBR", lane: "fast" as const, source: "moex_iss" as const };

  it("строка без даты отвергается (не штампуем UTC-дату выходного дня)", () => {
    const row = {
      secid: "SBER", last: 276.97, open: 278, high: 278.61, low: 276.83, date: "",
    };
    expect(quoteFromIssRow(row, route, new Date("2026-12-13T00:30:00Z"))).toBeNull();
  });

  it("строка с датой принимается", () => {
    const row = {
      secid: "SBER", last: 276.97, open: 278, high: 278.61, low: 276.83, date: "2026-12-11",
    };
    const bar = quoteFromIssRow(row, route, new Date("2026-12-11T21:00:00Z"));
    expect(bar?.date).toBe("2026-12-11");
    expect(bar?.close).toBe(276.97);
    expect(bar?.open).toBe(278);
  });
});

describe("runFastLane — сбой одного батча не роняет остальные", () => {
  beforeEach(() => { resetQuoteScheduler(); });
  afterEach(() => { vi.unstubAllGlobals(); resetQuoteScheduler(); });

  it("упавший ISS не мешает Binance (BTCUSDT/PAXGUSDT)", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.includes("iss.moex.com")) throw new Error("iss: network down");
      if (url.includes("binance")) {
        return new Response(JSON.stringify([
          [1797033600000, "46962.88", "48287.99", "46941.81", "47504.85", "306.79", 0, "0", 0, "0", "0", "0"],
        ]), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response("{}", { status: 500 });
    }));
    await runFastLane(new Date("2026-12-13T10:00:00Z"));
    const quotes = allCachedQuotes();
    // MOEX-баров нет (все борды упали), но Binance-бар сохранился.
    expect(quotes.IMOEX).toBeUndefined();
    expect(quotes["btc.v"]?.close).toBe(47504.85);
    expect(quotes["btc.v"]?.source).toBe("binance_btc");
  });
});
