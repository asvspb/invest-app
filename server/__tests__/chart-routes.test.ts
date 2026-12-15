import Database from "better-sqlite3";
import express from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setYahooMinGapMs } from "../external-candles";
import { applyChartSchema } from "../chart-schema";
import { registerChartRoutes } from "../chartRoutes";

function makeDb(): Database.Database {
  const db = new Database(":memory:");
  applyChartSchema(db);
  return db;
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

const STOOQ_CSV = [
  "Date,Open,High,Low,Close,Volume",
  "2026-12-07,100,105,99,104,10",
  "2026-12-08,104,108,103,107,20",
  "2026-12-14,107,112,106,111,30",
].join("\n");

/** Фрагмент таблицы КБД ЦБ: шапка со сроками и две строки данных. */
const ZCYC_HTML = `
<table class="data spaced">
  <tr><th rowspan="2">Дата</th><th colspan="12">Срок до погашения, лет</th></tr>
  <tr><th>0,25</th><th>0,5</th><th>0,75</th><th>1</th><th>2</th><th>3</th>
      <th>5</th><th>7</th><th>10</th><th>15</th><th>20</th><th>30</th></tr>
  <tr><td><a href="zcyc/?DateTo=11.12.2026">11.12.2026</a></td>
      <td>14,95</td><td>14,62</td><td>14,53</td><td>14,59</td><td>15,27</td><td>15,94</td>
      <td>16,73</td><td>17,09</td><td>17,27</td><td>17,35</td><td>17,41</td><td>17,54</td></tr>
  <tr><td><a href="zcyc/?DateTo=10.12.2026">10.12.2026</a></td>
      <td>14,58</td><td>14,39</td><td>14,40</td><td>14,53</td><td>15,32</td><td>15,96</td>
      <td>16,69</td><td>17,03</td><td>17,22</td><td>17,30</td><td>17,35</td><td>17,46</td></tr>
</table>`;

describe("chart-routes", () => {
  const realFetch = globalThis.fetch;
  let db: Database.Database;

  beforeEach(() => {
    vi.restoreAllMocks();
    setYahooMinGapMs(0); // тесты не ждут паузу между запросами к Yahoo
    db = makeDb();
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    db.close();
  });

  it("400 на неизвестный тикер и на неверный tf", async () => {
    const app = express();
    registerChartRoutes(app, db);

    const badTicker = await callRoute(app, "/api/chart?ticker=NOPE");
    expect(badTicker.status).toBe(400);

    const badTf = await callRoute(app, "/api/chart?ticker=xauusd&tf=Q");
    expect(badTf.status).toBe(400);
  });

  it("отдаёт агрегированные бары и кладёт их в SQLite-кеш", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith("http://127.0.0.1")) return realFetch(input, init);
      if (url.startsWith("https://stooq.com")) return new Response(STOOQ_CSV, { status: 200 });
      return new Response("{}", { status: 500 });
    }) as typeof fetch;

    const app = express();
    registerChartRoutes(app, db);

    const daily = await callRoute(app, "/api/chart?ticker=xauusd&tf=D");
    expect(daily.status).toBe(200);
    expect((daily.body.points as unknown[]).length).toBe(3);

    const weekly = await callRoute(app, "/api/chart?ticker=xauusd&tf=W");
    expect(weekly.status).toBe(200);
    const points = weekly.body.points as Array<{ date: string; close: number; volume?: number }>;
    expect(points.map((p) => p.date)).toEqual(["2026-12-07", "2026-12-14"]);
    expect(points[0]!.close).toBe(107);
    expect(points[0]!.volume).toBe(30);

    const rows = db.prepare("SELECT COUNT(*) AS n FROM chart_candles_daily").get() as { n: number };
    expect(rows.n).toBe(3);
    const meta = db.prepare("SELECT status, source FROM chart_feed_meta").get() as {
      status: string; source: string;
    };
    expect(meta.status).toBe("ok");
    expect(meta.source).toBe("stooq");
  });

  it("отдаёт stale из кеша, когда провайдер упал", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith("http://127.0.0.1")) return realFetch(input, init);
      if (url.startsWith("https://stooq.com")) return new Response(STOOQ_CSV, { status: 200 });
      return new Response("{}", { status: 500 });
    }) as typeof fetch;

    const app = express();
    registerChartRoutes(app, db);
    await callRoute(app, "/api/chart?ticker=xauusd&tf=D");

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith("http://127.0.0.1")) return realFetch(input, init);
      return new Response("nope", { status: 500 });
    }) as typeof fetch;
    const stale = await callRoute(app, "/api/chart?ticker=xauusd&tf=D&refresh=true");
    expect(stale.status).toBe(200);
    expect(stale.body.stale).toBe(true);
    expect((stale.body.points as unknown[]).length).toBe(3);
  });

  it("крайний левый бар на W/M/Y полный, а не обрезанный окном", async () => {
    // Данные начинаются в середине недели (2026-12-09, среда) и заканчиваются
    // в середине другой (2026-12-15, вторник).
    const rows = ["Date,Open,High,Low,Close,Volume"];
    const days = ["2026-12-09", "2026-12-10", "2026-12-11", "2026-12-14", "2026-12-15"];
    for (const date of days) rows.push(`${date},100,110,90,105,10`);
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith("http://127.0.0.1")) return realFetch(input, init);
      if (url.startsWith("https://stooq.com")) return new Response(rows.join("\n"), { status: 200 });
      return new Response("{}", { status: 500 });
    }) as typeof fetch;

    const app = express();
    registerChartRoutes(app, db);

    const weekly = await callRoute(app, "/api/chart?ticker=xauusd&tf=W&days=3");
    expect(weekly.status).toBe(200);
    const bars = weekly.body.points as Array<{ date: string; open: number; close: number }>;
    // Неделя 2026-12-07..13 неполна (первая свеча 09.12) → бар не возвращается.
    expect(bars.map((b) => b.date)).toEqual(["2026-12-14"]);
    // Бар недели 14.12..20 — полный по двум барам (14 и 15.12).
    expect(bars[0]!.open).toBe(100);
    expect(bars[0]!.close).toBe(105);
  });

  it("502, когда провайдер упал и кеш пуст", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith("http://127.0.0.1")) return realFetch(input, init);
      return new Response("nope", { status: 500 });
    }) as typeof fetch;
    const app = express();
    registerChartRoutes(app, db);
    const res = await callRoute(app, "/api/chart?ticker=xauusd&tf=D");
    expect(res.status).toBe(502);
  });

  it("КБД: первый запрос прогревает все пять сроков, второй — из кеша", async () => {
    // Кеш должен покрывать окно истории (3 года) — иначе фид сам пойдёт
    // догружать данные и второй запрос не будет «кешевым».
    const old = new Date(Date.now() - 1500 * 86_400_000).toISOString().slice(0, 10);
    const seed = db.prepare(
      "INSERT OR REPLACE INTO chart_candles_daily"
      + " (ticker, source, trade_date, open, high, low, close, volume) VALUES (?, 'cbr_zcyc', ?, 1, 1, 1, 1, NULL)",
    );
    for (const ticker of ["RU01Y", "RU02Y", "RU03Y", "RU05Y", "RU10Y"]) seed.run(ticker, old);

    let zcycCalls = 0;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith("http://127.0.0.1")) return realFetch(input, init);
      if (url.includes("zcyc_params")) {
        zcycCalls += 1;
        return new Response(ZCYC_HTML, { status: 200 });
      }
      return new Response("{}", { status: 500 });
    }) as typeof fetch;

    const app = express();
    registerChartRoutes(app, db);

    const first = await callRoute(app, "/api/chart?ticker=RU10Y&tf=D");
    expect(first.status).toBe(200);
    expect(first.body.seriesKind).toBe("line");
    expect(first.body.unit).toBe("%");
    // SWR: первый запрос отдаёт stored мгновенно (revalidating:true) и греет
    // кеш в фоне; свежие бары появляются после завершения фонового фетчера.
    expect(first.body.revalidating).toBe(true);
    await vi.waitFor(() => {
      const fresh = db.prepare(
        "SELECT COUNT(*) AS n FROM chart_candles_daily WHERE ticker = 'RU10Y' AND abs(close - 17.27) < 0.01",
      ).get() as { n: number };
      expect(fresh.n).toBeGreaterThan(0);
    });
    const callsAfterFirst = zcycCalls;

    const second = await callRoute(app, "/api/chart?ticker=RU05Y&tf=D");
    expect(second.status).toBe(200);
    expect(second.body.cached).toBe(true);
    // Соседний срок отдался из кеша — новых запросов к ЦБ не было.
    expect(zcycCalls).toBe(callsAfterFirst);
    const rows = db.prepare("SELECT COUNT(DISTINCT ticker) AS n FROM chart_candles_daily").get() as { n: number };
    expect(rows.n).toBe(5);
  });

  it("курс ЦБ — линия без единиц", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith("http://127.0.0.1")) return realFetch(input, init);
      if (url.includes("XML_dynamic")) {
        return new Response(
          `<ValCurs><Record Date="11.12.2026"><Nominal>1</Nominal><Value>82,7717</Value></Record></ValCurs>`,
          { status: 200 },
        );
      }
      return new Response("{}", { status: 500 });
    }) as typeof fetch;

    const app = express();
    registerChartRoutes(app, db);
    const res = await callRoute(app, "/api/chart?ticker=USDRUB.CBR&tf=D");
    expect(res.status).toBe(200);
    expect(res.body.seriesKind).toBe("line");
    expect(res.body.unit).toBe("");
    const points = res.body.points as Array<{ close: number }>;
    expect(points.at(-1)?.close).toBeCloseTo(82.7717);
  });

  it("неизвестный тикер (IRUS) — 400", async () => {
    const app = express();
    registerChartRoutes(app, db);
    const res = await callRoute(app, "/api/chart?ticker=IRUS&tf=D");
    expect(res.status).toBe(400);
  });
});
