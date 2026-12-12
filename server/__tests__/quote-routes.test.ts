import Database from "better-sqlite3";
import express from "express";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyChartSchema } from "../chart-schema";
import { writeDailyCandles } from "../chart-store";
import { lastBarFromDb, parseTickerList, registerQuoteRoutes } from "../quoteRoutes";
import { putQuote, resetQuoteScheduler } from "../quote-scheduler";
import type { QuoteBar } from "../quote-providers";

function makeDb(): Database.Database {
  const db = new Database(":memory:");
  applyChartSchema(db);
  return db;
}

function quote(ticker: string, close: number): QuoteBar {
  return {
    ticker,
    date: "2026-12-11",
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

async function callRoute(
  app: express.Express,
  path: string,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const srv = app.listen(0);
  const addr = srv.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  try {
    const resp = await fetch(`http://127.0.0.1:${port}${path}`);
    const body = (await resp.json()) as Record<string, unknown>;
    return { status: resp.status, body };
  } finally {
    srv.close();
  }
}

describe("parseTickerList", () => {
  it("убирает дубли и пробелы", () => {
    expect(parseTickerList(" IMOEX , IMOEX , RTSI ")).toEqual(["IMOEX", "RTSI"]);
  });

  it("отбрасывает неподдерживаемые тикеры", () => {
    expect(parseTickerList("IMOEX,ZZZZ")).toEqual(["IMOEX"]);
  });

  it("неверный тип параметра — пустой список", () => {
    expect(parseTickerList(undefined)).toEqual([]);
    expect(parseTickerList(42)).toEqual([]);
  });

  it("список ограничен 40 тикерами", () => {
    const many = Array.from({ length: 60 }, (_, i) => `S${i}.TQBR`).join(",");
    expect(parseTickerList(many)).toHaveLength(40);
  });
});

describe("lastBarFromDb — холодный кеш", () => {
  let db: Database.Database;

  beforeEach(() => {
    db = makeDb();
    resetQuoteScheduler();
  });
  afterEach(() => {
    db.close();
    resetQuoteScheduler();
  });

  it("берёт последнюю строку из SQLite", () => {
    writeDailyCandles(db, "IMOEX", "moex_iss", [
      { date: "2026-12-09", open: 1, high: 1, low: 1, close: 1 },
      { date: "2026-12-11", open: 3000, high: 3010, low: 2990, close: 3005 },
    ]);
    const bar = lastBarFromDb(db, "IMOEX");
    expect(bar?.close).toBe(3005);
    expect(bar?.date).toBe("2026-12-11");
    expect(bar?.stale).toBe(true);
    expect(bar?.source).toBe("sqlite");
  });

  it("нет данных — null", () => {
    expect(lastBarFromDb(db, "IMOEX")).toBeNull();
  });
});

describe("GET /api/quotes", () => {
  let db: Database.Database;
  let app: express.Express;

  beforeEach(() => {
    db = makeDb();
    resetQuoteScheduler();
    app = express();
    registerQuoteRoutes(app, db);
  });
  afterEach(() => {
    db.close();
    resetQuoteScheduler();
  });

  it("без валидных тикеров — 400", async () => {
    const res = await callRoute(app, "/api/quotes?tickers=ZZZZ");
    expect(res.status).toBe(400);
  });

  it("отдаёт бар из RAM-кеша", async () => {
    putQuote(quote("IMOEX", 3000));
    const res = await callRoute(app, "/api/quotes?tickers=IMOEX");
    expect(res.status).toBe(200);
    const quotes = res.body.quotes as Record<string, { close: number }>;
    expect(quotes.IMOEX?.close).toBe(3000);
  });

  it("при пустом кеше отдаёт последний бар из SQLite как stale", async () => {
    writeDailyCandles(db, "IMOEX", "moex_iss", [
      { date: "2026-12-11", open: 1, high: 1, low: 1, close: 123 },
    ]);
    const res = await callRoute(app, "/api/quotes?tickers=IMOEX");
    const quotes = res.body.quotes as Record<string, { close: number; stale: boolean }>;
    expect(quotes.IMOEX?.close).toBe(123);
    expect(quotes.IMOEX?.stale).toBe(true);
  });
});
