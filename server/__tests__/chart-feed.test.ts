import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setYahooMinGapMs } from "../external-candles";
import { applyChartSchema } from "../chart-schema";
import {
  backfillDaysFor, isSupportedTicker, lastExpectedTradeDay, loadChartSeries, nextFetchFrom, tradeDayLag,
} from "../chart-feed";
import { seriesMetaFor } from "../chart-series-meta";
import type { DailyCandle } from "../../src/shared/candles-aggregate";

const MS_PER_DAY = 86_400_000;

function windowStart(historyDays: number): string {
  return new Date(Date.now() - historyDays * MS_PER_DAY).toISOString().slice(0, 10);
}

function yahooJson(dates: string[]): string {
  return JSON.stringify({
    chart: {
      result: [{
        timestamp: dates.map((d) => Math.floor(Date.parse(`${d}T00:00:00Z`) / 1000)),
        indicators: {
          quote: [{
            open: dates.map(() => 1), high: dates.map(() => 1),
            low: dates.map(() => 1), close: dates.map(() => 1), volume: dates.map(() => 1),
          }],
        },
      }],
    },
  });
}

describe("chart-feed: граница догрузки", () => {
  it("пустой кеш → окно истории", () => {
    expect(nextFetchFrom(null, null, 30)).toBe(windowStart(30));
  });

  it("кэш покрывает окно → хвост с перекрытием (последний бар мог быть не закрыт)", () => {
    // Перекрытие 3 дня: незакрытая свеча переписывается, дубли в SQLite не мешают.
    expect(nextFetchFrom(windowStart(550), "2026-12-10", 550)).toBe("2026-12-07");
  });

  it("кэш не покрывает окно → догрузка с начала окна (backfill)", () => {
    expect(nextFetchFrom("2026-10-01", "2026-12-10", 550)).toBe(windowStart(550));
  });

  it("deepStart (индексы с 1997): пустой/короткий кэш ⇒ с глубокой даты", () => {
    expect(nextFetchFrom(null, null, 2000, "1997-01-01")).toBe("1997-01-01");
    expect(nextFetchFrom("2007-01-11", "2026-12-10", 2000, "1997-01-01")).toBe("1997-01-01");
  });

  it("deepStart не передан ⇒ обычное правило (хвост с перекрытием)", () => {
    expect(nextFetchFrom("1997-09-22", "2026-12-10", 2000)).toBe("2026-12-07");
  });

  it("кэш без первой даты → догрузка с начала окна", () => {
    expect(nextFetchFrom(null, "2026-12-10", 550)).toBe(windowStart(550));
  });

  it("выходные/праздники на границе окна не вызывают повторный backfill", () => {
    // Первая торговая свеча на 3 дня позже начала окна (выходные + праздник).
    const first = new Date(Date.now() - 550 * MS_PER_DAY + 3 * MS_PER_DAY)
      .toISOString()
      .slice(0, 10);
    expect(nextFetchFrom(first, "2026-12-10", 550)).toBe("2026-12-07");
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
    setYahooMinGapMs(0); // тесты не ждут паузу между запросами к Yahoo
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
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("yahoo")) {
        return new Response(yahooJson(rows.map((r) => r.date)), { status: 200 });
      }
      return new Response(
        ["Date,Open,High,Low,Close", ...rows.map((r) => `${r.date},${r.open},${r.high},${r.low},${r.close}`)].join("\n"),
        { status: 200 },
      );
    }) as typeof fetch;

    await loadChartSeries(db, "xauusd", { refresh: true });
    const meta = db.prepare("SELECT last_trade_date FROM chart_feed_meta WHERE ticker = ?")
      .get("xauusd") as { last_trade_date: string };
    expect(meta.last_trade_date).toBe("2026-12-10");

    const stored = db.prepare("SELECT trade_date FROM chart_candles_daily ORDER BY trade_date").all() as
      Array<{ trade_date: string }>;
    expect(stored.map((r) => r.trade_date)).toEqual(["2026-12-08", "2026-12-09", "2026-12-10"]);
  });

  it("история догружается один раз: смена окна не тянет новый запрос", async () => {
    // Первый ответ — неполная история, второй — полная.
    const dates = (depth: number): string[] =>
      Array.from({ length: Math.floor(depth / 7) }, (_, k) =>
        new Date(Date.now() - (k * 7 + 1) * MS_PER_DAY).toISOString().slice(0, 10));
    const csv = (list: string[]): string =>
      ["Date,Open,High,Low,Close", ...list.map((d) => `${d},1,1,1,1`)].join("\n");
    let fetches = 0;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const depth = fetches === 0 ? 540 : 1030;
      fetches += 1;
      if (url.includes("yahoo")) return new Response(yahooJson(dates(depth)), { status: 200 });
      return new Response(csv(dates(depth)), { status: 200 });
    }) as typeof fetch;

    const first = await loadChartSeries(db, "xauusd");
    expect(first.cached).toBe(false);
    expect(fetches).toBe(1);

    // Второй запрос отдаёт из кеша: история уже догружена на 2000 дней.
    const again = await loadChartSeries(db, "xauusd");
    expect(again.cached).toBe(true);
    expect(fetches).toBe(1);
  });
});

describe("chart-feed: ожидаемый торговый день", () => {
  it("MOEX: в выходные свежим считается пятница", () => {
    // Суббота 2026-12-12.
    expect(lastExpectedTradeDay("IMOEX", new Date("2026-12-12T20:00:00Z"))).toBe("2026-12-11");
    // Воскресенье 2026-12-13.
    expect(lastExpectedTradeDay("IMOEX", new Date("2026-12-13T20:00:00Z"))).toBe("2026-12-11");
  });

  it("MOEX: до закрытия сессии свежим считается предыдущий день", () => {
    // Пятница 2026-12-11, 10:00 UTC — сессия ещё идёт, бара за 11-е ещё нет.
    expect(lastExpectedTradeDay("IMOEX", new Date("2026-12-11T10:00:00Z"))).toBe("2026-12-10");
  });

  it("MOEX: после закрытия сессии — текущий день", () => {
    expect(lastExpectedTradeDay("IMOEX", new Date("2026-12-11T20:00:00Z"))).toBe("2026-12-11");
  });

  it("американские фьючерсы закрываются позже: в 20:00 UTC свежим считается вчера", () => {
    // Золото: клиринг CME около 22:30 UTC.
    expect(lastExpectedTradeDay("xauusd", new Date("2026-12-11T20:00:00Z"))).toBe("2026-12-10");
    expect(lastExpectedTradeDay("xauusd", new Date("2026-12-11T23:00:00Z"))).toBe("2026-12-11");
  });

  it("крипта: выходных нет, свежим считается сегодня", () => {
    // Суббота 2026-12-12: биткоин торговался.
    expect(lastExpectedTradeDay("btc.v", new Date("2026-12-12T03:00:00Z"))).toBe("2026-12-12");
  });

  it("отставание считается в торговых днях", () => {
    // Явный now: тест не зависит от системной даты (пятница 2026-12-11 после закрытия).
    const now = new Date("2026-12-11T20:00:00Z");
    expect(tradeDayLag("IMOEX", "2026-12-11", now)).toBe(0);
    expect(tradeDayLag("IMOEX", "2026-12-09", now)).toBe(2);
  });
});

describe("chart-feed: ключевая ставка ЦБ (KEYRATE)", () => {
  it("поддерживается вайтлистом: линия в % годовых", () => {
    expect(isSupportedTicker("KEYRATE")).toBe(true);
    expect(seriesMetaFor("KEYRATE")).toEqual({ seriesKind: "line", unit: "%" });
  });

  it("окно истории начинается с 2013-09-13 (вся история ключевой ставки)", () => {
    const days = backfillDaysFor("KEYRATE");
    expect(new Date(Date.now() - days * MS_PER_DAY).toISOString().slice(0, 10)).toBe("2013-09-13");
    expect(nextFetchFrom(null, null, days)).toBe("2013-09-13");
  });
});
