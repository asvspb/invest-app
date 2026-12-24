import express from "express";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AddressInfo } from "node:net";
import { applyChartSchema } from "../chart-schema";
import { writeDailyCandles, writeFeedMeta } from "../chart-store";
import { registerChartRoutes } from "../chartRoutes";
import { registerChartDrawingRoutes } from "../chart-drawings";
import type { DailyCandle } from "../../src/shared/candles-aggregate";

function makeSeries(startIso: string, count: number, valueFn: (i: number) => number): DailyCandle[] {
  const base = Date.parse(`${startIso}T00:00:00Z`);
  return Array.from({ length: count }, (_, i) => {
    const date = new Date(base + i * 86_400_000).toISOString().slice(0, 10);
    const v = valueFn(i);
    return { date, open: v, high: v, low: v, close: v };
  });
}

function seedFresh(db: Database.Database, ticker: string, points: DailyCandle[]): void {
  writeDailyCandles(db, ticker, "test_seed", points);
  const lastDate = points.at(-1)?.date ?? null;
  writeFeedMeta(db, ticker, "test_seed", lastDate, "ok", new Date().toISOString(), true);
}

describe("chart-synthetic routes & TD-49", () => {
  let db: Database.Database;
  let server: ReturnType<express.Express["listen"]>;
  let baseUrl: string;

  beforeEach(async () => {
    db = new Database(":memory:");
    applyChartSchema(db);
    const app = express();
    app.use(express.json());
    registerChartRoutes(app, db);
    registerChartDrawingRoutes(app, db);
    server = app.listen(0);
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  });

  it("S1 & S2: /api/chart returns synthetic line series without writing to SQLite (TD-49) and stats are invariant to W", async () => {
    seedFresh(db, "xauusd", makeSeries("2026-01-01", 100, (i) => 2600 + i));
    seedFresh(db, "cb.f", makeSeries("2026-01-01", 100, () => 75));

    const resD = await fetch(`${baseUrl}/api/chart?ticker=${encodeURIComponent("SYN:XAU_BRENT")}&tf=D`);
    expect(resD.status).toBe(200);
    const bodyD = (await resD.json()) as {
      seriesKind: string;
      source: string;
      synthetic: { percentile: number | null; zScore: number | null };
    };
    expect(bodyD.seriesKind).toBe("line");
    expect(bodyD.source).toBe("synthetic");
    expect(bodyD.synthetic.percentile).not.toBeNull();

    const row = db
      .prepare("SELECT COUNT(*) AS n FROM chart_candles_daily WHERE ticker LIKE 'SYN:%'")
      .get() as { n: number };
    expect(row.n).toBe(0);

    const resW = await fetch(`${baseUrl}/api/chart?ticker=${encodeURIComponent("SYN:XAU_BRENT")}&tf=W`);
    expect(resW.status).toBe(200);
    const bodyW = (await resW.json()) as {
      synthetic: { percentile: number | null; zScore: number | null };
    };
    expect(bodyW.synthetic.percentile).toBe(bodyD.synthetic.percentile);
    expect(bodyW.synthetic.zScore).toBe(bodyD.synthetic.zScore);
  });

  it("S3: unknown SYN ticker returns 400", async () => {
    const res = await fetch(`${baseUrl}/api/chart?ticker=${encodeURIComponent("SYN:UNKNOWN")}&tf=D`);
    expect(res.status).toBe(400);
  });

  it("S4: /api/market/ratios returns all 10 items, missing-leg fallback preserved, levelLabel present", async () => {
    const realFetch = globalThis.fetch;
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith(baseUrl)) return realFetch(input, init);
      return Promise.reject(new Error("offline test"));
    });
    try {
      seedFresh(db, "RU10Y", makeSeries("2026-01-01", 100, () => 15.2));
      seedFresh(db, "RU02Y", makeSeries("2026-01-01", 100, () => 18.7));
      seedFresh(db, "IMOEX", makeSeries("2026-01-01", 100, () => 2800));
      seedFresh(db, "xauusd", makeSeries("2026-01-01", 100, () => 2650));
      seedFresh(db, "USDRUB.CBR", makeSeries("2026-01-01", 100, () => 100));
      seedFresh(db, "RU01Y", makeSeries("2026-01-01", 100, () => 14.46));
      seedFresh(db, "KEYRATE", makeSeries("2026-01-01", 100, () => 14.0));
      seedFresh(db, "RUSFAR", makeSeries("2026-01-01", 100, () => 13.82));
      seedFresh(db, "xagusd", makeSeries("2026-01-01", 100, () => 31.0));
      seedFresh(db, "hg.f", makeSeries("2026-01-01", 100, () => 5.389));
      seedFresh(db, "MCFTR", makeSeries("2026-01-01", 100, () => 7150));
      seedFresh(db, "RUGBITR3Y", makeSeries("2026-01-01", 100, () => 625));
      // Ноги Этапа M2 (SYN:EXPORT_DOMESTIC): golden ED1 — 100.00
      seedFresh(db, "MOEXOG", makeSeries("2026-01-01", 100, () => 8000));
      seedFresh(db, "MOEXMM", makeSeries("2026-01-01", 100, () => 2000));
      seedFresh(db, "MOEXFN", makeSeries("2026-01-01", 100, () => 4000));
      seedFresh(db, "MOEXEU", makeSeries("2026-01-01", 100, () => 2000));
      seedFresh(db, "MOEXCN", makeSeries("2026-01-01", 100, () => 8000));

      const res = await fetch(`${baseUrl}/api/market/ratios`);
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        items: Array<{ ticker: string; value: number | null; error?: string; levelLabel?: string; p10: number | null; p50: number | null; p90: number | null }>;
      };
      expect(body.items).toHaveLength(10);
      const zcyc = body.items.find((i) => i.ticker === "SYN:ZCYC_10Y2Y");
      expect(zcyc?.value).toBeCloseTo(-3.5, 5);
      const ksExpect = body.items.find((i) => i.ticker === "SYN:KS_EXPECT_1Y");
      expect(ksExpect?.value).toBeCloseTo(0.46, 5);
      expect(ksExpect?.levelLabel).toBe("Ожидание паузы КС");
      const liq = body.items.find((i) => i.ticker === "SYN:LIQ_SPREAD");
      expect(liq?.value).toBeCloseTo(-0.18, 5);
      expect(liq?.levelLabel).toBe("Профицит ликвидности");
      const xauBrent = body.items.find((i) => i.ticker === "SYN:XAU_BRENT");
      expect(xauBrent?.value).toBeNull();
      expect(xauBrent?.error).toBeDefined();
      const cuXau = body.items.find((i) => i.ticker === "SYN:CU_XAU");
      expect(cuXau?.value).toBeCloseTo(2.0336, 3);
      expect(cuXau?.p50).not.toBeNull();
      expect(body.items.find((i) => i.ticker === "SYN:XAU_XAG")?.value).toBeCloseTo(85.4839, 3);
      expect(body.items.find((i) => i.ticker === "SYN:EQ_BOND_TR")?.value).toBeCloseTo(11.44, 5);
      const exportDomestic = body.items.find((i) => i.ticker === "SYN:EXPORT_DOMESTIC");
      expect(exportDomestic?.value).toBeCloseTo(100, 5);
      expect(exportDomestic?.p50).not.toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  }, 20_000);

  it("S5: negative price drawing allowed on SYN:ZCYC_10Y2Y and rejected on IMOEX", async () => {
    const payload = (ticker: string, prices: number[]) => ({
      ticker,
      tool_type: "trendline",
      points: prices.map((price, i) => ({ time: `2026-0${i + 1}-10`, price })),
    });
    const post = async (ticker: string, prices: number[]): Promise<Response> =>
      fetch(`${baseUrl}/api/chart/drawings`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload(ticker, prices)),
      });

    // SYN:ZCYC_10Y2Y — отрицательные цены и ноль разрешены (POST → GET → PATCH).
    const ok = await post("SYN:ZCYC_10Y2Y", [1.5, -3.5]);
    expect(ok.status).toBe(201);
    const created = (await ok.json()) as { id: string };
    const list = await fetch(`${baseUrl}/api/chart/drawings?ticker=${encodeURIComponent("SYN:ZCYC_10Y2Y")}`);
    expect(list.status).toBe(200);
    const stored = (await list.json()) as { drawings: Array<{ id: string; points: Array<{ price: number }> }> };
    const saved = stored.drawings.find((d) => d.id === created.id);
    expect(saved?.points.map((p) => p.price)).toEqual([1.5, -3.5]);

    const patched = await fetch(`${baseUrl}/api/chart/drawings/${created.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ points: [{ time: "2026-01-10", price: 0 }, { time: "2026-02-10", price: -4.2 }] }),
    });
    expect(patched.status).toBe(200);
    const patchedBody = (await patched.json()) as { points: Array<{ price: number }> };
    expect(patchedBody.points.map((p) => p.price)).toEqual([0, -4.2]);

    // IMOEX — отрицательные цены и ноль отклоняются (POST ×2 и PATCH существующего).
    expect((await post("IMOEX", [0, 100])).status).toBe(400);
    expect((await post("IMOEX", [-1.5, 100])).status).toBe(400);

    const base = await post("IMOEX", [2400, 2600]);
    expect(base.status).toBe(201);
    const baseBody = (await base.json()) as { id: string };
    const badPatch = await fetch(`${baseUrl}/api/chart/drawings/${baseBody.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ points: [{ time: "2026-01-10", price: -1 }, { time: "2026-02-10", price: 2600 }] }),
    });
    expect(badPatch.status).toBe(400);

    // SYN:LIQ_SPREAD — отрицательная цена рисунка разрешена (levelZones-спред).
    const liq = await post("SYN:LIQ_SPREAD", [-0.18, -0.2]);
    expect(liq.status).toBe(201);
  });

  it("M1: /api/chart для SYN:CU_XAU и SYN:EQ_BOND_TR — линия с p10/p50/p90, TD-49 = 0", async () => {
    seedFresh(db, "hg.f", makeSeries("2026-01-01", 100, () => 5.389));
    seedFresh(db, "xauusd", makeSeries("2026-01-01", 100, () => 2650));
    seedFresh(db, "MCFTR", makeSeries("2026-01-01", 100, () => 7150));
    seedFresh(db, "RUGBITR3Y", makeSeries("2026-01-01", 100, () => 625));

    const cu = await fetch(`${baseUrl}/api/chart?ticker=${encodeURIComponent("SYN:CU_XAU")}&tf=D`);
    expect(cu.status).toBe(200);
    const cuBody = (await cu.json()) as {
      seriesKind: string; source: string;
      synthetic: { value: number | null; p10: number | null; p50: number | null; p90: number | null };
    };
    expect(cuBody.seriesKind).toBe("line");
    expect(cuBody.source).toBe("synthetic");
    expect(cuBody.synthetic.value).toBeCloseTo(2.0336, 3);
    expect(cuBody.synthetic.p10).not.toBeNull();
    expect(cuBody.synthetic.p50).not.toBeNull();
    expect(cuBody.synthetic.p90).not.toBeNull();

    const eq = await fetch(`${baseUrl}/api/chart?ticker=${encodeURIComponent("SYN:EQ_BOND_TR")}&tf=D`);
    expect(eq.status).toBe(200);
    const eqBody = (await eq.json()) as {
      synthetic: { value: number | null; p10: number | null; p50: number | null; p90: number | null };
    };
    expect(eqBody.synthetic.value).toBeCloseTo(11.44, 5);
    expect(eqBody.synthetic.p10).not.toBeNull();

    const row = db
      .prepare("SELECT COUNT(*) AS n FROM chart_candles_daily WHERE ticker LIKE 'SYN:%'")
      .get() as { n: number };
    expect(row.n).toBe(0);
  });
});
