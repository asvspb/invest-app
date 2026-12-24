import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import { applyChartSchema } from "../chart-schema";
import { loadChartSeries } from "../chart-feed";
import { setYahooMinGapMs } from "../external-candles";
import { readDailyCandles, readFeedMeta, writeDailyCandles, writeFeedMeta } from "../chart-store";

const realFetch = globalThis.fetch;
const ENV_KEYS = ["TWELVEDATA", "FMP_API_KEY", "FRED_API_KEY", "FINNHUB_API_KEY", "TIINGO_API_KEY"] as const;
let savedEnv: Record<string, string | undefined> = {};

const urlOf = (input: RequestInfo | URL): string =>
  typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
const twelveNoVolume = (n = 10) => JSON.stringify({
  status: "ok",
  values: Array.from({ length: n }, (_, i) => ({
    datetime: `2026-12-${String(10 - i).padStart(2, "0")}`, open: "100", high: "101", low: "99", close: "100",
  })),
});
function mockProviders(handler: (url: string) => Response | null): void {
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = urlOf(input);
    const hit = handler(url);
    return hit ?? new Response("Server Error", { status: 500 });
  }) as typeof fetch;
}
const dbWithSchema = (): Database.Database => { const db = new Database(":memory:"); applyChartSchema(db); return db; };

beforeEach(() => {
  vi.restoreAllMocks();
  setYahooMinGapMs(0);
  savedEnv = {};
  for (const k of ENV_KEYS) { savedEnv[k] = process.env[k]; delete process.env[k]; }
  process.env.TWELVEDATA = "test";
  process.env.FMP_API_KEY = "test";
});
afterEach(() => {
  globalThis.fetch = realFetch;
  for (const k of ENV_KEYS) { if (savedEnv[k] === undefined) delete process.env[k]; else process.env[k] = savedEnv[k]; }
});

describe("chart-feed: защита от засева пустого volume-тикера price-only fallback'ом", () => {
  it("G1: пустой xauusd + twelvedata без объёма → ошибка, 0 строк, meta error", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockProviders((url) => (url.includes("api.twelvedata.com") ? new Response(twelveNoVolume(), { status: 200 }) : null));
    const db = dbWithSchema();
    await expect(loadChartSeries(db, "xauusd", { refresh: true })).rejects.toThrow(/refusing to seed empty/);
    expect(readDailyCandles(db, "xauusd")).toHaveLength(0);
    expect(readFeedMeta(db, "xauusd")?.status).toBe("error");
    expect(warn.mock.calls.some((c) => String(c[0]).includes("price-only fallback"))).toBe(true);
  });

  it("G2: непустой xauusd (yahoo volume=180000) + twelvedata без объёма → старый объём и source сохранены, history_complete=0", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    mockProviders((url) => (url.includes("api.twelvedata.com") ? new Response(twelveNoVolume(), { status: 200 }) : null));
    const db = dbWithSchema();
    writeDailyCandles(db, "xauusd", "yahoo", [{ date: "2026-12-20", open: 2600, high: 2610, low: 2590, close: 2600, volume: 180000 }]);
    writeFeedMeta(db, "xauusd", "yahoo", "2026-12-20", "ok", new Date().toISOString(), false);
    const series = await loadChartSeries(db, "xauusd", { refresh: true });
    expect(series.points.length).toBeGreaterThan(0);
    const row = db.prepare("SELECT source, volume FROM chart_candles_daily WHERE ticker='xauusd' AND trade_date='2026-12-20'").get() as { source: string; volume: number };
    expect(row).toEqual({ source: "yahoo", volume: 180000 });
    expect(readFeedMeta(db, "xauusd")?.history_complete).toBe(0);
  });

  it("G3: явный provider=twelvedata на пустом xauusd → ручной выбор пропускается", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    mockProviders((url) => (url.includes("api.twelvedata.com") ? new Response(twelveNoVolume(), { status: 200 }) : null));
    const db = dbWithSchema();
    const series = await loadChartSeries(db, "xauusd", { refresh: true, provider: "twelvedata" });
    expect(series.points).toHaveLength(10);
    expect(readDailyCandles(db, "xauusd")).toHaveLength(10);
    expect(readFeedMeta(db, "xauusd")?.status).toBe("ok");
  });

  it("G4: пустой dx.f (expectsVolume: false) без объёма записывается штатно", async () => {
    mockProviders((url) => (url.includes("financialmodelingprep.com")
      ? new Response(JSON.stringify([{ date: "2026-12-10", open: 1, high: 2, low: 0.5, close: 1.5 }]), { status: 200 })
      : null));
    const db = dbWithSchema();
    const series = await loadChartSeries(db, "dx.f", { refresh: true });
    expect(series.points).toHaveLength(1);
    expect(readDailyCandles(db, "dx.f")).toHaveLength(1);
    expect(readFeedMeta(db, "dx.f")?.status).toBe("ok");
  });
});
