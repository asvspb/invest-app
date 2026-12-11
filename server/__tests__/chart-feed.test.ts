import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyChartSchema } from "../chart-schema";
import { loadChartSeries, nextFetchFrom } from "../chart-feed";
import type { DailyCandle } from "../../src/shared/candles-aggregate";

const MS_PER_DAY = 86_400_000;

function windowStart(historyDays: number): string {
  return new Date(Date.now() - historyDays * MS_PER_DAY).toISOString().slice(0, 10);
}

describe("chart-feed: граница догрузки", () => {
  it("пустой кеш → окно истории", () => {
    expect(nextFetchFrom(null, null, 30)).toBe(windowStart(30));
  });

  it("кэш покрывает окно → догрузка с дня после последнего бара", () => {
    expect(nextFetchFrom(windowStart(550), "2026-12-10", 550)).toBe("2026-12-11");
  });

  it("кэш не покрывает окно → догрузка с начала окна (backfill)", () => {
    expect(nextFetchFrom("2026-10-01", "2026-12-10", 550)).toBe(windowStart(550));
  });

  it("кэш без первой даты → догрузка с начала окна", () => {
    expect(nextFetchFrom(null, "2026-12-10", 550)).toBe(windowStart(550));
  });

  it("выходные/праздники на границе окна не вызывают повторный backfill", () => {
    // Первая торговая свеча на 3 дня позже начала окна (выходные + праздник).
    const first = new Date(Date.now() - 550 * MS_PER_DAY + 3 * MS_PER_DAY)
      .toISOString()
      .slice(0, 10);
    expect(nextFetchFrom(first, "2026-12-10", 550)).toBe("2026-12-11");
  });

  it("разрыв больше допустимого зазора → backfill", () => {
    const first = new Date(Date.now() - 550 * MS_PER_DAY + 30 * MS_PER_DAY)
      .toISOString()
      .slice(0, 10);
    expect(nextFetchFrom(first, "2026-12-10", 550)).toBe(windowStart(550));
  });
});

describe("chart-feed: last_trade_date берётся из хранилища", () => {
  const realFetch = globalThis.fetch;
  let db: Database.Database;

  beforeEach(() => {
    vi.restoreAllMocks();
    db = new Database(":memory:");
    applyChartSchema(db);
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    db.close();
  });

  it("не зависит от порядка строк в ответе провайдера", async () => {
    const rows: DailyCandle[] = [
      { date: "2026-12-10", open: 3, high: 3, low: 3, close: 3 },
      { date: "2026-12-08", open: 1, high: 1, low: 1, close: 1 },
      { date: "2026-12-09", open: 2, high: 2, low: 2, close: 2 },
    ];
    globalThis.fetch = vi.fn(async () => new Response(
      ["Date,Open,High,Low,Close", ...rows.map((r) => `${r.date},${r.open},${r.high},${r.low},${r.close}`)].join("\n"),
      { status: 200 },
    )) as typeof fetch;

    await loadChartSeries(db, "xauusd", { refresh: true });
    const meta = db.prepare("SELECT last_trade_date FROM chart_feed_meta WHERE ticker = ?")
      .get("xauusd") as { last_trade_date: string };
    expect(meta.last_trade_date).toBe("2026-12-10");

    const stored = db.prepare("SELECT trade_date FROM chart_candles_daily ORDER BY trade_date").all() as
      Array<{ trade_date: string }>;
    expect(stored.map((r) => r.trade_date)).toEqual(["2026-12-08", "2026-12-09", "2026-12-10"]);
  });

  it("свежий кеш не покрывает более широкое окно → backfill, а не отдача короткого ряда", async () => {
    // Первый ответ покрывает окно 550 (но не 1000), второй — оба.
    const csv = (depth: number): string => [
      "Date,Open,High,Low,Close",
      ...Array.from({ length: Math.floor(depth / 7) }, (_, k) =>
        `${new Date(Date.now() - (k * 7 + 1) * MS_PER_DAY).toISOString().slice(0, 10)},1,1,1,1`),
    ].join("\n");
    const urls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return new Response(csv(urls.length === 1 ? 540 : 1030), { status: 200 });
    }) as typeof fetch;

    const first = await loadChartSeries(db, "xauusd", { historyDays: 550 });
    expect(first.cached).toBe(false);
    expect(urls).toHaveLength(1);

    const wider = await loadChartSeries(db, "xauusd", { historyDays: 1000 });
    expect(wider.cached).toBe(false);
    expect(urls).toHaveLength(2);
    // После backfill то же окно снова отдаётся из кеша.
    const again = await loadChartSeries(db, "xauusd", { historyDays: 1000 });
    expect(again.cached).toBe(true);
    expect(urls).toHaveLength(2);
  });
});

