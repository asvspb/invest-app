import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {setYahooMinGapMs, 
  EXTERNAL_TICKERS,
  fetchExternalDaily,
  isExternalTicker,
  parseStooqCsv,
  parseYahooChart,
  yahooPeriod1,
} from "../external-candles";

const STOOQ_CSV = [
  "Date,Open,High,Low,Close,Volume",
  "2026-12-09,100,105,99,104,1200",
  "2026-12-10,104,108,103,107,1500",
].join("\n");

describe("external-candles: парсер Stooq", () => {
  it("разбирает валидный CSV", () => {
    const candles = parseStooqCsv(STOOQ_CSV);
    expect(candles).toHaveLength(2);
    expect(candles[0]).toEqual({
      date: "2026-12-09", open: 100, high: 105, low: 99, close: 104, volume: 1200,
    });
  });

  it("отбрасывает ответ лимита (HTTP 200 с текстом)", () => {
    expect(() => parseStooqCsv("Exceeded the daily hits limit")).toThrow(/unexpected header/);
  });

  it("отбрасывает CSV без строк данных", () => {
    expect(() => parseStooqCsv("Date,Open,High,Low,Close")).toThrow(/no data rows/);
  });

  it("пропускает нечисловые строки", () => {
    const csv = ["Date,Open,High,Low,Close,Volume", "2026-12-09,abc,def,ghi,jkl,1"].join("\n");
    expect(() => parseStooqCsv(csv)).toThrow(/no parsable rows/);
  });

  it("пустой payload — ошибка", () => {
    expect(() => parseStooqCsv("")).toThrow(/empty payload/);
  });
});

describe("external-candles: парсер Yahoo v8", () => {
  const envelope = {
    chart: {
      result: [{
        timestamp: [1_767_225_600, 1_767_312_000],
        indicators: {
          quote: [{
            open: [100, 101],
            high: [105, 106],
            low: [99, 100],
            close: [104, 105],
            volume: [10, 20],
          }],
        },
      }],
    },
  };

  it("разбирает OHLCV", () => {
    const candles = parseYahooChart(envelope);
    expect(candles).toHaveLength(2);
    expect(candles[0]!.open).toBe(100);
    expect(candles[0]!.close).toBe(104);
    expect(candles[1]!.volume).toBe(20);
    expect(candles[0]!.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("битый конверт — ошибка", () => {
    expect(() => parseYahooChart({ chart: { result: [] } })).toThrow(/empty result/);
    expect(() => parseYahooChart({})).toThrow(/bad envelope/);
  });

  it("yahooPeriod1 считает от последней даты", () => {
    expect(yahooPeriod1("2026-12-10")).toBe(Math.floor(Date.parse("2026-12-10T00:00:00Z") / 1000));
  });
});

describe("external-candles: whitelist и fallback", () => {
  const realFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
    setYahooMinGapMs(0); // тесты не ждут паузу между запросами к Yahoo
  });
  afterEach(() => { globalThis.fetch = realFetch; });

  it("whitelist содержит 8 тикеров плана", () => {
    expect(Object.keys(EXTERNAL_TICKERS).sort()).toEqual(
      ["btc.v", "cb.f", "cl.f", "dx.f", "hg.f", "xagusd", "xptusd", "xauusd"].sort(),
    );
    expect(isExternalTicker("xauusd")).toBe(true);
    expect(isExternalTicker("IMOEX")).toBe(false);
  });

  it("Yahoo отдаёт данные", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith("https://query1.finance.yahoo.com")) {
        const json = {
          chart: {
            result: [{
              timestamp: [1_767_225_600],
              indicators: { quote: [{ open: [1], high: [2], low: [0.5], close: [1.5], volume: [7] }] },
            }],
          },
        };
        return new Response(JSON.stringify(json), { status: 200 });
      }
      return new Response("Forbidden", { status: 403 });
    }) as typeof fetch;

    const result = await fetchExternalDaily("xauusd", null);
    expect(result.source).toBe("yahoo");
    expect(result.candles).toHaveLength(1);
    expect(result.candles[0]!.close).toBe(1.5);
  });

  it("Yahoo недоступен (не лимит) → запасной Stooq", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith("https://stooq.com")) {
        return new Response("Date,Open,High,Low,Close\n2026-12-08,104,108,103,107", { status: 200 });
      }
      return new Response("Server Error", { status: 500 });
    }) as typeof fetch;

    const result = await fetchExternalDaily("xauusd", null);
    expect(result.source).toBe("stooq");
    expect(result.candles).toHaveLength(1);
    expect(result.candles[0]!.close).toBe(107);
  });

  it("Yahoo отдал 429 → Stooq не дёргаем (лимит частоты)", async () => {
    const urls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      urls.push(url);
      return new Response("Too Many Requests", { status: 429 });
    }) as typeof fetch;

    await expect(fetchExternalDaily("xauusd", null)).rejects.toThrow(/rate limit/);
    expect(urls.some((u) => u.startsWith("https://stooq.com"))).toBe(false);
    // Оба фронтенда Yahoo попробованы: лимиты у них раздельные.
    expect(urls.filter((u) => u.includes("finance.yahoo.com")).length).toBe(2);
  });

  it("ошибка обоих источников пробрасывается наружу", async () => {
    globalThis.fetch = vi.fn(async () => new Response("nope", { status: 500 })) as typeof fetch;
    await expect(fetchExternalDaily("xauusd", null)).rejects.toThrow(/yahoo failed/);
  });
});
