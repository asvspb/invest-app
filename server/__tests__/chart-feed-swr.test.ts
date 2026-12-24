import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setYahooMinGapMs } from "../external-candles";
import { applyChartSchema } from "../chart-schema";
import { loadChartSeries } from "../chart-feed";
import { resetSwrStateForTest } from "../chart-feed-swr";
import { writeDailyCandles, writeFeedMeta } from "../chart-store";

let pending: Array<{ resolve: (r: Response) => void; reject: (e: unknown) => void }> = [];

const csv = (dates: string[]): string =>
  ["Date,Open,High,Low,Close,Volume", ...dates.map((d) => `${d},1,1,1,1,100`)].join("\n");

const yahooJson = (dates: string[]): string => JSON.stringify({
  chart: { result: [{
    timestamp: dates.map((d) => Math.floor(Date.parse(`${d}T00:00:00Z`) / 1000)),
    indicators: { quote: [{ open: dates.map(() => 1), high: dates.map(() => 1), low: dates.map(() => 1), close: dates.map(() => 1), volume: dates.map(() => 1) }] },
  }] },
});

const seed = (db: Database.Database, ticker: string, dates: string[], complete = true): void => {
  writeDailyCandles(db, ticker, "stooq", dates.map((d) => ({ date: d, open: 1, high: 1, low: 1, close: 1 })));
  writeFeedMeta(db, ticker, "stooq", dates.at(-1) ?? null, "ok", new Date(Date.now() - 2 * 3_600_000).toISOString(), complete);
};

const fetchMock = (): string[] => {
  const events: string[] = [];
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const tag = url.includes("yahoo") ? "B" : "A";
    events.push(`${tag}:start`);
    const resp = await new Promise<Response>((resolve, reject) => { pending.push({ resolve, reject }); });
    events.push(`${tag}:end`);
    return resp;
  }) as typeof fetch;
  return events;
};

const lastStored = (db: Database.Database, ticker: string): string | null =>
  (db.prepare("SELECT MAX(trade_date) AS m FROM chart_candles_daily WHERE ticker = ?").get(ticker) as { m: string | null }).m;

describe("chart-feed-swr: stale-while-revalidate", () => {
  const realFetch = globalThis.fetch;
  let db: Database.Database;
  beforeEach(() => {
    vi.restoreAllMocks(); resetSwrStateForTest(); setYahooMinGapMs(0); pending = [];
    db = new Database(":memory:"); applyChartSchema(db);
  });
  afterEach(() => { globalThis.fetch = realFetch; resetSwrStateForTest(); db.close(); });

  it("SWR fast-path: устаревший кеш → мгновенный ответ с revalidating:true, фон обновляет", async () => {
    seed(db, "xauusd", ["2026-12-07", "2026-12-08", "2026-12-09"]);
    const events = fetchMock();
    const first = await loadChartSeries(db, "xauusd", { provider: "stooq" });
    expect(first).toMatchObject({ cached: true, stale: true, revalidating: true });
    expect(pending).toHaveLength(1); // ответ отдалён до завершения фетчера
    pending[0]!.resolve(new Response(csv(["2026-12-10"]), { status: 200 }));
    await vi.waitFor(() => expect(lastStored(db, "xauusd")).toBe("2026-12-10"));
    const second = await loadChartSeries(db, "xauusd", { provider: "stooq" });
    expect(second).toMatchObject({ stale: false, revalidating: false });
    expect(second.points.at(-1)?.date).toBe("2026-12-10");
  });

  it("пустая БД → синхронный fetch, revalidating:false", async () => {
    const events = fetchMock();
    const resultPromise = loadChartSeries(db, "xauusd", { provider: "stooq" });
    await vi.waitFor(() => expect(pending).toHaveLength(1));
    pending[0]!.resolve(new Response(csv(["2026-12-10"]), { status: 200 }));
    const result = await resultPromise;
    expect(result).toMatchObject({ cached: false, stale: false, revalidating: false });
    expect(pending).toHaveLength(1);
  });

  it("дедупликация: фон (auto→yahoo) + refresh=true → один fetch, refresh ждёт его", async () => {
    seed(db, "xauusd", ["2026-12-07", "2026-12-08", "2026-12-09"]);
    const events = fetchMock();
    void loadChartSeries(db, "xauusd"); // фон, провайдер auto
    const refreshed = loadChartSeries(db, "xauusd", { refresh: true });
    await vi.waitFor(() => expect(events).toContain("B:start"));
    pending[0]!.resolve(new Response(yahooJson(["2026-12-10"]), { status: 200 }));
    const result = await refreshed;
    expect(events).toEqual(["B:start", "B:end"]); // второй сетевой вызов не случился
    expect(result).toMatchObject({ cached: false, stale: false, revalidating: false });
    expect(result.points.at(-1)?.date).toBe("2026-12-10");
  });

  it("смена провайдера сериализуется: B стартует строго после завершения A", async () => {
    seed(db, "xauusd", ["2026-12-07", "2026-12-08", "2026-12-09"]);
    const events = fetchMock();
    void loadChartSeries(db, "xauusd", { provider: "stooq" }); // фон A (stooq)
    const refreshed = loadChartSeries(db, "xauusd", { refresh: true, provider: "yahoo" }); // B
    await vi.waitFor(() => expect(events).toContain("A:start"));
    pending[0]!.resolve(new Response(csv(["2026-12-10"]), { status: 200 }));
    await vi.waitFor(() => expect(events).toContain("B:start"));
    pending[1]!.resolve(new Response(yahooJson(["2026-12-10"]), { status: 200 }));
    const result = await refreshed;
    expect(events).toEqual(["A:start", "A:end", "B:start", "B:end"]);
    expect(result.cached).toBe(false);
  });

  it("ошибка фона → backoff: повтор отдаёт stored без вызова провайдера", async () => {
    seed(db, "xauusd", ["2026-12-07", "2026-12-08", "2026-12-09"]);
    const events = fetchMock();
    const first = await loadChartSeries(db, "xauusd", { provider: "twelvedata" });
    expect(first.revalidating).toBe(true);
    await vi.waitFor(() => expect(
      db.prepare("SELECT status FROM chart_feed_meta WHERE ticker = ?").get("xauusd"),
    ).toMatchObject({ status: "error" }));
    const second = await loadChartSeries(db, "xauusd", { provider: "stooq" });
    expect(second).toMatchObject({ cached: true, stale: true, revalidating: false });
    expect(pending).toHaveLength(0); // провайдер в backoff не дёргается
  });

  it("лимит MAX_BG_REVALIDATIONS: 4-й не стартует фон, refresh=true синхронен", async () => {
    const three = ["xauusd", "dx.f", "btc.v"];
    for (const t of three) seed(db, t, ["2026-12-08", "2026-12-09"]);
    seed(db, "hg.f", ["2026-12-08", "2026-12-09"]);
    const events = fetchMock();
    for (const ticker of three) {
      const res = await loadChartSeries(db, ticker, { provider: "stooq" });
      expect(res.revalidating).toBe(true);
    }
    const fourth = await loadChartSeries(db, "hg.f", { provider: "stooq" });
    expect(fourth).toMatchObject({ cached: true, stale: true, revalidating: false });
    expect(pending).toHaveLength(3);
    const forced = loadChartSeries(db, "hg.f", { refresh: true, provider: "stooq" });
    await vi.waitFor(() => expect(pending).toHaveLength(4));
    pending[3]!.resolve(new Response(csv(["2026-12-10"]), { status: 200 }));
    expect((await forced).cached).toBe(false);
  });

  it("бэкфилл: исчерпанная глубина «молодого» тикера не зацикливает ревалидейт", async () => {
    seed(db, "xauusd", ["2026-12-07", "2026-12-08", "2026-12-09"], false);
    const events = fetchMock();
    const first = await loadChartSeries(db, "xauusd", { provider: "stooq" });
    expect(first).toMatchObject({ cached: true, stale: true, revalidating: true });
    pending[0]!.resolve(new Response(csv(["2026-12-10"]), { status: 200 }));
    await vi.waitFor(() => expect(lastStored(db, "xauusd")).toBe("2026-12-10"));
    const second = await loadChartSeries(db, "xauusd", { provider: "stooq" });
    expect(second).toMatchObject({ stale: false, revalidating: false });
    expect(pending).toHaveLength(1); // история полна — бесконечной догрузки нет
  });
});
