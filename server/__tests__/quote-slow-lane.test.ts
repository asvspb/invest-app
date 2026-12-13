import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchSlowLaneQuote, newestByDate } from "../quote-slow-lane";
import { quotaCount, resetQuotaUsage } from "../quote-providers";

/** Ответ FMP: массив от новых к старым (как отдаёт API). */
const FMP_PAYLOAD = [
  { symbol: "BZUSD", date: "2026-12-12", open: 85, high: 86, low: 84, close: 85.5 },
  { symbol: "BZUSD", date: "2021-01-04", open: 60, high: 61, low: 59, close: 60.5 },
];

/** Ответ TwelveData: values от новых к старым. */
const TWELVEDATA_PAYLOAD = {
  status: "ok",
  values: [
    { datetime: "2026-12-12", open: "85", high: "86", low: "84", close: "85.5" },
    { datetime: "2026-12-11", open: "84", high: "85", low: "83", close: "84.5" },
  ],
};

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

describe("newestByDate — самый свежий бар", () => {
  it("из массива от новых к старым берёт последний по дате", () => {
    const rows = [
      { date: "2026-12-12", close: 1 },
      { date: "2021-01-04", close: 2 },
    ];
    expect(newestByDate(rows)?.date).toBe("2026-12-12");
  });

  it("пустой массив — null", () => {
    expect(newestByDate([])).toBeNull();
  });
});

describe("fetchSlowLaneQuote — порядок баров провайдеров", () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    resetQuotaUsage();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    process.env = { ...savedEnv };
    resetQuotaUsage();
  });

  it("FMP: берётся новейший бар, а не последний в массиве", async () => {
    process.env.FMP_API_KEY = "test-key";
    process.env.TWELVEDATA = "test-key";
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.includes("yahoo")) return new Response("{}", { status: 503 });
      if (url.includes("financialmodelingprep")) return jsonResponse(FMP_PAYLOAD);
      return new Response("{}", { status: 500 });
    }));
    const bar = await fetchSlowLaneQuote("cb.f");
    expect(bar?.date).toBe("2026-12-12");
    expect(bar?.close).toBe(85.5);
  });

  it("TwelveData: берётся новейший бар из values", async () => {
    process.env.FMP_API_KEY = "test-key";
    process.env.TWELVEDATA = "test-key";
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.includes("yahoo")) return new Response("{}", { status: 503 });
      if (url.includes("financialmodelingprep")) return new Response("{}", { status: 500 });
      if (url.includes("twelvedata")) return jsonResponse(TWELVEDATA_PAYLOAD);
      return new Response("{}", { status: 500 });
    }));
    const bar = await fetchSlowLaneQuote("cb.f");
    expect(bar?.date).toBe("2026-12-12");
    expect(bar?.close).toBe(85.5);
  });

  it("без ключей квота FMP/TwelveData не расходуется", async () => {
    delete process.env.FMP_API_KEY;
    delete process.env.TWELVEDATA;
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      calls.push(url);
      if (url.includes("yahoo")) return new Response("{}", { status: 503 });
      return new Response("{}", { status: 500 });
    }));
    await fetchSlowLaneQuote("cb.f");
    expect(quotaCount("fmp")).toBe(0);
    expect(quotaCount("twelvedata")).toBe(0);
    expect(calls.some((u) => u.includes("financialmodelingprep"))).toBe(false);
    expect(calls.some((u) => u.includes("twelvedata"))).toBe(false);
  });
});
