import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {setYahooMinGapMs, 
  EXTERNAL_TICKERS,
  fetchExternalDaily,
  hasUsableVolume,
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

  it("Tiingo: ключ уходит заголовком, а не в query-строку", async () => {
    const prevKey = process.env.TIINGO_API_KEY;
    process.env.TIINGO_API_KEY = "secret-key-123";
    let seenUrl = "";
    let seenAuth = "";
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("api.tiingo.com")) {
        seenUrl = url;
        const headers = init?.headers as Record<string, string> | undefined;
        seenAuth = headers?.Authorization ?? "";
        return new Response(JSON.stringify([{ priceData: [
          { date: "2026-12-01T00:00:00+00:00", open: 10, high: 12, low: 9, close: 11, volume: 5 },
        ] }]), { status: 200 });
      }
      return new Response("Server Error", { status: 500 });
    }) as typeof fetch;

    try {
      const result = await fetchExternalDaily("btc.v", null);
      expect(result.source).toBe("tiingo");
      expect(result.candles).toHaveLength(1);
      expect(result.candles[0]!.close).toBe(11);
      // Секрет не должен попадать в URL (он ушёл бы в логи сервера).
      expect(seenUrl).not.toContain("secret-key-123");
      expect(seenUrl).not.toContain("token=");
      expect(seenAuth).toBe("Token secret-key-123");
    } finally {
      if (prevKey === undefined) delete process.env.TIINGO_API_KEY;
      else process.env.TIINGO_API_KEY = prevKey;
    }
  });

  it("Tiingo: битые и нулевые котировки отбрасываются", async () => {
    const prevKey = process.env.TIINGO_API_KEY;
    process.env.TIINGO_API_KEY = "secret-key-123";
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("api.tiingo.com")) {
        return new Response(JSON.stringify([{ priceData: [
          { date: "2026-12-01T00:00:00+00:00", open: 0, high: 0, low: 0, close: 0 },
          { date: "2026-12-02T00:00:00+00:00", open: 10, high: 12, low: 9, close: null },
          { date: "2026-12-03T00:00:00+00:00", open: 10, high: 12, low: 9, close: 11 },
        ] }]), { status: 200 });
      }
      return new Response("Server Error", { status: 500 });
    }) as typeof fetch;

    try {
      const result = await fetchExternalDaily("btc.v", null);
      expect(result.candles).toHaveLength(1);
      expect(result.candles[0]!.date).toBe("2026-12-03");
    } finally {
      if (prevKey === undefined) delete process.env.TIINGO_API_KEY;
      else process.env.TIINGO_API_KEY = prevKey;
    }
  });
});

describe("external-candles: политика объёма (expectsVolume)", () => {
  const realFetch = globalThis.fetch;
  const env = { TWELVEDATA: process.env.TWELVEDATA, FMP_API_KEY: process.env.FMP_API_KEY };
  beforeEach(() => {
    vi.restoreAllMocks();
    setYahooMinGapMs(0);
    process.env.TWELVEDATA = "test";
    process.env.FMP_API_KEY = "test";
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    for (const key of ["TWELVEDATA", "FMP_API_KEY"] as const) {
      if (env[key] === undefined) delete process.env[key]; else process.env[key] = env[key];
    }
  });
  const urlOf = (input: RequestInfo | URL): string => typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  const yahooJson = (vol: number | null): string => JSON.stringify({
    chart: { result: [{ timestamp: [1_767_225_600], indicators: { quote: [{ open: [1], high: [2], low: [0.5], close: [1.5], volume: [vol] }] } }] },
  });
  const twelveJson = JSON.stringify({ status: "ok", values: [{ datetime: "2026-12-10", open: "1", high: "2", low: "0.5", close: "1.5" }] });

  it("hasUsableVolume: пустой/малое покрытие → false, >=50% → true", () => {
    expect(hasUsableVolume([])).toBe(false);
    const w = (v?: number) => ({ date: "2026-12-10", open: 1, high: 1, low: 1, close: 1, ...(v !== undefined ? { volume: v } : {}) });
    expect(hasUsableVolume([w(5), w(5)])).toBe(true);
    expect(hasUsableVolume([w(5), w(), w(), w(5), w()])).toBe(false);
    expect(hasUsableVolume([w(5), w(), w(), w(5), w()], 0.3)).toBe(true);
  });

  it("S4: провайдер без объёма (twelvedata) пропускается → stooq с объёмом + warn", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = urlOf(input);
      if (url.startsWith("https://stooq.com")) {
        return new Response("Date,Open,High,Low,Close,Volume\n2026-12-10,1,2,0.5,1.5,1200", { status: 200 });
      }
      if (url.includes("api.twelvedata.com")) return new Response(twelveJson, { status: 200 });
      return new Response("Server Error", { status: 500 });
    }) as typeof fetch;
    const result = await fetchExternalDaily("xauusd", null);
    expect(result.source).toBe("stooq");
    expect(warn.mock.calls.some((c) => String(c[0]).includes("without usable volume"))).toBe(true);
  });

  it("S5: все объёмные упали → price-only fallback twelvedata + warn", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = urlOf(input);
      if (url.includes("api.twelvedata.com")) return new Response(twelveJson, { status: 200 });
      return new Response("Server Error", { status: 500 });
    }) as typeof fetch;
    const result = await fetchExternalDaily("xauusd", null);
    expect(result.source).toBe("twelvedata");
    expect(warn.mock.calls.some((c) => String(c[0]).includes("price-only fallback twelvedata"))).toBe(true);
  });

  it("S6: dx.f (expectsVolume: false) принимает ряд без объёма без warn", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      if (urlOf(input).includes("financialmodelingprep.com")) {
        return new Response(JSON.stringify([{ date: "2026-12-10", open: 1, high: 2, low: 0.5, close: 1.5 }]), { status: 200 });
      }
      return new Response("Server Error", { status: 500 });
    }) as typeof fetch;
    const result = await fetchExternalDaily("dx.f", null);
    expect(result.source).toBe("fmp");
    expect(warn).not.toHaveBeenCalled();
  });
});
