import { describe, expect, it } from "vitest";
import {
  FAST_MOEX_CETS,
  FAST_MOEX_INDICES,
  FAST_MOEX_TQBR,
  isTqbrTicker,
  QUOTE_SOURCE_LABELS,
  resolveQuoteRoute,
  SLOW_TICKERS,
} from "../quote-routing";

describe("resolveQuoteRoute — fast lane", () => {
  it("индекс MOEX идёт в fast lane из ISS", () => {
    for (const ticker of FAST_MOEX_INDICES) {
      const route = resolveQuoteRoute(ticker);
      expect(route?.lane).toBe("fast");
      expect(route?.source).toBe("moex_iss");
      expect(route?.moexGroup).toBe("index");
    }
  });

  it("валюта CETS получает свой SECID", () => {
    const route = resolveQuoteRoute("USDRUB.CETS");
    expect(route?.moexGroup).toBe("cets");
    expect(route?.cetsSecid).toBe(FAST_MOEX_CETS["USDRUB.CETS"]);
  });

  it("акция из списка TQBR идёт в fast lane", () => {
    const route = resolveQuoteRoute("SBER.TQBR");
    expect(route?.moexGroup).toBe("tqbr");
    expect(FAST_MOEX_TQBR).toContain("SBER.TQBR");
  });

  it("произвольный SECID.TQBR распознаётся как акция", () => {
    expect(isTqbrTicker("GAZP.TQBR")).toBe(true);
    expect(isTqbrTicker("GAZP.SPX")).toBe(false);
    expect(resolveQuoteRoute("LKOH.TQBR")?.moexGroup).toBe("tqbr");
  });

  it("Brent — прокси через фьючерс MOEX FORTS", () => {
    const route = resolveQuoteRoute("cb.f");
    expect(route?.lane).toBe("fast");
    expect(route?.source).toBe("moex_forts_br");
    expect(route?.proxyLabel).toContain("FORTS");
  });

  it("золото — прокси PAXG, биткоин — нативный Binance", () => {
    expect(resolveQuoteRoute("xauusd")?.source).toBe("binance_paxg");
    expect(resolveQuoteRoute("xauusd")?.binanceSymbol).toBe("PAXGUSDT");
    expect(resolveQuoteRoute("btc.v")?.source).toBe("binance_btc");
    expect(resolveQuoteRoute("btc.v")?.binanceSymbol).toBe("BTCUSDT");
  });
});

describe("resolveQuoteRoute — slow lane и прочее", () => {
  it("медленные тикеры идут в slow lane через Yahoo", () => {
    for (const ticker of SLOW_TICKERS) {
      const route = resolveQuoteRoute(ticker);
      expect(route?.lane).toBe("slow");
      expect(route?.source).toBe("yahoo");
    }
  });

  it("дневной тикер ЦБ не обслуживается минутным контуром", () => {
    expect(resolveQuoteRoute("RU10Y")).toBeNull();
    expect(resolveQuoteRoute("USDRUB.CBR")).toBeNull();
  });

  it("неизвестный тикер не обслуживается", () => {
    expect(resolveQuoteRoute("ZZZZ")).toBeNull();
  });

  it("маршрут не мутируется между вызовами", () => {
    const first = resolveQuoteRoute("cb.f");
    first!.lane = "slow";
    expect(resolveQuoteRoute("cb.f")?.lane).toBe("fast");
  });
});

describe("QUOTE_SOURCE_LABELS", () => {
  it("у каждого источника есть подпись", () => {
    const sources = ["moex_iss", "moex_forts_br", "binance_paxg", "binance_btc", "yahoo"] as const;
    for (const source of sources) {
      expect(QUOTE_SOURCE_LABELS[source]).toBeTruthy();
    }
  });
});
