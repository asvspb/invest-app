import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  activeTickersList,
  cachedQuote,
  isPlausibleBar,
  markActive,
  MAX_JUMP_RATIO,
  resetQuoteScheduler,
  storeQuote,
} from "../quote-scheduler";
import { parseIssMarketData } from "../quote-providers";
import type { QuoteBar } from "../quote-providers";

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
        data: [["IMOEX", null, 2212.07, 2220.07, 2221.14, 2210.26, "2026-12-12"]],
      },
    };
    const rows = parseIssMarketData(raw);
    expect(rows[0]?.last).toBe(2212.07);
    expect(rows[0]?.date).toBe("2026-12-12");
  });

  it("акция: цена берётся из LAST", () => {
    const raw = {
      marketdata: {
        columns,
        data: [["SBER", 276.97, 277.1, 276.9, 278.61, 276.83, "2026-12-12"]],
      },
    };
    expect(parseIssMarketData(raw)[0]?.last).toBe(276.97);
  });

  it("пустой marketdata — пустой список", () => {
    expect(parseIssMarketData({})).toEqual([]);
    expect(parseIssMarketData(null)).toEqual([]);
  });
});
