import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DailyCandle } from "../../src/shared/candles-aggregate";
import {
  COPPER_CENTS_MIN, COPPER_TICKER, COPPER_TONNE_MIN,
  normalizeExternalCandleScale,
} from "../external-candles-parse";
import { fetchExternalByProvider } from "../external-candles";
import { fetchSlowLaneQuote } from "../quote-slow-lane";
import { fetchStooq } from "../external-candles-providers";
import { resetQuotaUsage } from "../quote-providers";

vi.mock("../external-candles-providers", () => ({
  fetchYahoo: vi.fn(async () => { throw new Error("yahoo unavailable (test)"); }),
  fetchFmp: vi.fn(async () => { throw new Error("fmp unavailable (test)"); }),
  fetchTwelveData: vi.fn(async () => { throw new Error("twelvedata unavailable (test)"); }),
  fetchStooq: vi.fn(),
  fetchFred: vi.fn(async () => { throw new Error("fred unavailable (test)"); }),
  fetchTiingoCrypto: vi.fn(async () => { throw new Error("tiingo unavailable (test)"); }),
  fetchMoexBrent: vi.fn(async () => { throw new Error("moex unavailable (test)"); }),
  fetchFinnhub: vi.fn(async () => { throw new Error("finnhub unavailable (test)"); }),
  setYahooMinGapMs: vi.fn(),
}));

function flatCloses(closes: number[], volume?: number): DailyCandle[] {
  return closes.map((close, i) => {
    const date = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
    const c: DailyCandle = { date, open: close, high: close, low: close, close };
    if (volume !== undefined) c.volume = volume;
    return c;
  });
}

describe("normalizeExternalCandleScale (copper scale guard)", () => {
  beforeEach(() => {
    vi.mocked(fetchStooq).mockReset();
  });

  it("S1: hg.f в ¢/lb (медиана [50, 2000)) → OHLC / 100, volume не тронут", () => {
    const candles = flatCloses([450, 480, 520], 1200);
    const out = normalizeExternalCandleScale(COPPER_TICKER, "stooq", candles);
    expect(out.map((c) => c.close)).toEqual([4.5, 4.8, 5.2]);
    expect(out.map((c) => c.open)).toEqual([4.5, 4.8, 5.2]);
    expect(out.every((c) => c.volume === 1200)).toBe(true);
    expect(COPPER_CENTS_MIN).toBe(50);
    expect(COPPER_TONNE_MIN).toBe(2000);
  });

  it("S2: hg.f уже в $/lb (медиана < 50) → без изменений", () => {
    const candles = flatCloses([4.5, 5.389]);
    const out = normalizeExternalCandleScale(COPPER_TICKER, "yahoo", candles);
    expect(out.map((c) => c.close)).toEqual([4.5, 5.389]);
  });

  it("S3: hg.f в $/tonne (медиана >= 2000) → throws /unexpected scale/i", () => {
    expect(() => normalizeExternalCandleScale(COPPER_TICKER, "stooq", flatCloses([9400, 9600])))
      .toThrow(/unexpected scale/i);
  });

  it("S4: не-медный тикер не затрагивается; пустой hg.f → []", () => {
    const xau = flatCloses([2600, 2650]);
    expect(normalizeExternalCandleScale("xauusd", "stooq", xau).map((c) => c.close)).toEqual([2600, 2650]);
    expect(normalizeExternalCandleScale(COPPER_TICKER, "stooq", [])).toEqual([]);
  });

  it("проброс через fetchExternalByProvider: stooq ¢/lb нормализуется до возврата", async () => {
    vi.mocked(fetchStooq).mockResolvedValue(flatCloses([450, 480, 520], 1200));
    const result = await fetchExternalByProvider(COPPER_TICKER, null, "stooq");
    expect(result.source).toBe("stooq");
    expect(result.candles.map((c) => c.close)).toEqual([4.5, 4.8, 5.2]);
    expect(result.candles.every((c) => c.volume === 1200)).toBe(true);
  });

  it("проброс через fetchExternalByProvider: $/tonne отклоняет провайдера ошибкой", async () => {
    vi.mocked(fetchStooq).mockResolvedValue(flatCloses([9400, 9600]));
    await expect(fetchExternalByProvider(COPPER_TICKER, null, "stooq")).rejects.toThrow(/unexpected scale/i);
  });
});

describe("normalizeExternalCandleScale — n = 1 (медиана одиночного бара)", () => {
  it("одиночный бар ¢/lb [480] → [4.8], volume сохранён", () => {
    const candles = flatCloses([480], 77);
    const out = normalizeExternalCandleScale(COPPER_TICKER, "stooq", candles);
    expect(out.map((c) => c.close)).toEqual([4.8]);
    expect(out.map((c) => c.open)).toEqual([4.8]);
    expect(out.every((c) => c.volume === 77)).toBe(true);
  });

  it("одиночный бар $/tonne [9500] → throws /unexpected scale/i", () => {
    expect(() => normalizeExternalCandleScale(COPPER_TICKER, "stooq", flatCloses([9500], 77)))
      .toThrow(/unexpected scale/i);
  });
});

describe("fetchSlowLaneQuote (hg.f) — guard шкалы в каскаде медленной полосы", () => {
  const savedEnv = { ...process.env };

  function stooqCsv(close: string): Response {
    const body = `Date,Open,High,Low,Close,Volume\n2026-12-24,${close},${close},${close},${close},4321\n`;
    return new Response(body, { status: 200, headers: { "Content-Type": "text/csv" } });
  }

  beforeEach(() => {
    resetQuotaUsage();
    vi.restoreAllMocks();
    delete process.env.FMP_API_KEY;
    delete process.env.TWELVEDATA;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    process.env = { ...savedEnv };
    resetQuotaUsage();
  });

  it("Stooq отдаёт ¢/lb (480) → каскад возвращает $/lb (4.8)", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.includes("yahoo")) return new Response("{}", { status: 200 });
      if (url.includes("stooq.com")) return stooqCsv("480");
      return new Response("{}", { status: 500 });
    }));
    const bar = await fetchSlowLaneQuote(COPPER_TICKER);
    expect(bar).not.toBeNull();
    expect(bar?.close).toBe(4.8);
    expect(bar?.high).toBe(4.8);
  });

  it("Stooq отдаёт $/tonne (9500) → бар отброшен, каскад завершается null", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.includes("yahoo")) return new Response("{}", { status: 200 });
      if (url.includes("stooq.com")) return stooqCsv("9500");
      return new Response("{}", { status: 500 });
    }));
    const bar = await fetchSlowLaneQuote(COPPER_TICKER);
    expect(bar).toBeNull();
  });
});
