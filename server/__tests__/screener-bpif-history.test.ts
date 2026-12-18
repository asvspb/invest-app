import { afterEach, describe, expect, it, vi } from "vitest";
import {
  loadBpifHistory,
  mergePriceSeries,
  parseBpifHistoryQuery,
} from "../screener-bpif-history";

const dbMocks = vi.hoisted(() => ({
  rows: [] as Array<{ series_id: string; trade_date: string; close: number; source?: string }>,
}));

vi.mock("../market-history", () => ({
  readHistoryRows: () => dbMocks.rows,
}));

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
  dbMocks.rows = [];
});

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200 });
}

function historyPage(rows: unknown[][], total = rows.length): Response {
  return jsonResponse({
    history: { columns: ["SECID", "TRADEDATE", "CLOSE", "LEGALCLOSEPRICE", "WAPRICE"], data: rows },
    "history.cursor": { columns: ["INDEX", "TOTAL", "PAGESIZE"], data: [[0, total, 100]] },
  });
}

describe("screener-bpif-history: query и слияние", () => {
  it("валидирует параметры запроса (secid/inavId/currency/benchmarkId)", () => {
    expect(parseBpifHistoryQuery({ secid: "lqdt", inavId: "lqdtm", inavCurrency: "rub", benchmarkId: "rusfarind" }))
      .toEqual({ secid: "LQDT", inavId: "LQDTM", inavCurrency: "RUB", benchmarkId: "RUSFARIND" });
    expect(parseBpifHistoryQuery({ secid: "CNYM", inavId: "CNYMM", inavCurrency: "CNY" }))
      .toEqual({ secid: "CNYM", inavId: "CNYMM", inavCurrency: "CNY", benchmarkId: null });
    expect(parseBpifHistoryQuery({ secid: "LQDT" }))
      .toEqual({ secid: "LQDT", inavId: null, inavCurrency: null, benchmarkId: null });
    expect(parseBpifHistoryQuery({ secid: "bad id!" })).toBeNull();
    expect(parseBpifHistoryQuery({ secid: "LQDT", benchmarkId: "IMOEX" })).toBeNull();
    expect(parseBpifHistoryQuery({ secid: "LQDT", inavId: "LQDTM", inavCurrency: "RUR" })).toBeNull();
  });

  it("mergePriceSeries: TQBR перекрывает TQTF и отбрасывает неположительные", () => {
    const merged = mergePriceSeries(
      [{ date: "2026-12-17", close: 2.162 }, { date: "2026-12-18", close: 0 }],
      [{ date: "2026-11-17", close: 2.0 }, { date: "2026-12-17", close: 2.16 }],
    );
    expect(merged).toEqual([
      { date: "2026-11-17", close: 2.0 },
      { date: "2026-12-17", close: 2.162 },
    ]);
  });
});

describe("screener-bpif-history: загрузка и кеш", () => {
  it("собирает цену (TQBR+TQTF), iNAV и бенчмарк, затем отдаёт из RAM-кеша", async () => {
    dbMocks.rows = [
      { series_id: "money_market", trade_date: "2026-11-17", close: 2550 },
      { series_id: "money_market", trade_date: "2026-12-17", close: 2582.8 },
    ];
    let calls = 0;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      calls += 1;
      const url = String(input);
      if (url.includes("/boards/TQBR/securities/HSTX.json")) {
        return historyPage([["HSTX", "2026-12-17", 2.16, 2.16, 2.16]]);
      }
      if (url.includes("/boards/TQTF/securities/HSTX.json")) {
        return historyPage([
          ["HSTX", "2026-11-17", 2.0, 2.0, 2.0],
          ["HSTX", "2026-12-17", 2.1, 2.1, 2.1],
        ]);
      }
      if (url.includes("/markets/index/securities/HSTXA.json")) {
        return historyPage([
          ["HSTXA", "2026-11-17", 1.99, null, null],
          ["HSTXA", "2026-12-17", 2.1593, null, null],
        ]);
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const res = await loadBpifHistory({
      secid: "HSTX", inavId: "HSTXA", inavCurrency: "RUB", benchmarkId: "RUSFARIND",
    }, false);
    expect(res.price.map((p) => p.date)).toEqual(["2026-11-17", "2026-12-17"]);
    expect(res.price[1]?.close).toBe(2.16);
    expect(res.inav).toHaveLength(2);
    expect(res.inavFxConverted).toBe(false);
    expect(res.benchmark.map((p) => p.date)).toEqual(["2026-11-17", "2026-12-17"]);
    expect(res.benchmarkLabel).toBe("RUSFAR");
    expect(res.stale).toBe(false);
    expect(calls).toBe(3);

    const cached = await loadBpifHistory({
      secid: "HSTX", inavId: "HSTXA", inavCurrency: "RUB", benchmarkId: "RUSFARIND",
    }, false);
    expect(cached.price).toEqual(res.price);
    expect(calls).toBe(3);
  });

  it("если обе доски цены недоступны — бросает ошибку (маршрут отдаст 503)", async () => {
    globalThis.fetch = vi.fn(async () => new Response("down", { status: 500 })) as typeof fetch;
    await expect(loadBpifHistory({
      secid: "FAILX", inavId: null, inavCurrency: null, benchmarkId: null,
    }, false)).rejects.toThrow(/HTTP 500/);
  });
});
