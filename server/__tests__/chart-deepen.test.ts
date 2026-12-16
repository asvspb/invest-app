/**
 * Тесты ТЗ spec-deep-history-backfill §7: фоновое углубление истории
 * «Графика» (TQBR через moex_iss, внешние через Stooq). Все обращения к
 * сети — через инъекцию фетчеров, сеть не дёргается.
 */
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyChartSchema } from "../chart-schema";
import {
  DEEPEN_MOEX_SOURCE,
  TQBR_DEEPEN_START,
  deepeningTargets,
  deepenChartHistory,
} from "../chart-deepen";
import { readDailyCandles, readFeedMeta } from "../chart-store";
import { adjustForSplits } from "../../src/shared/chart-split-adjust";
import type { DailyCandle } from "../../src/shared/candles-aggregate";

type Fetcher = (ticker: string, from: string) => Promise<{ candles: DailyCandle[]; source: string }>;

function bar(date: string, close: number, volume?: number): DailyCandle {
  return { date, open: close * 0.98, high: close * 1.02, low: close * 0.96, close, volume };
}

function seed(db: Database.Database, ticker: string, source: string, candles: DailyCandle[]): void {
  const insert = db.prepare(
    "INSERT OR REPLACE INTO chart_candles_daily"
    + " (ticker, source, trade_date, open, high, low, close, volume)"
    + " VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  );
  for (const c of candles) insert.run(ticker, source, c.date, c.open, c.high, c.low, c.close, c.volume ?? null);
}

function dates(db: Database.Database, ticker: string): string[] {
  return readDailyCandles(db, ticker).map((c) => c.date);
}

describe("chart-deepen: фоновое углубление истории «Графика»", () => {
  let db: Database.Database;

  beforeEach(() => {
    db = new Database(":memory:");
    applyChartSchema(db);
  });
  afterEach(() => {
    db.close();
    vi.restoreAllMocks();
  });

  it("К1: пишет только бары строго старее текущего минимума", async () => {
    seed(db, "AFLT.TQBR", DEEPEN_MOEX_SOURCE, [bar("2021-06-23", 100), bar("2021-06-24", 101)]);
    const fetchMoex: Fetcher = vi.fn(async () => ({
      candles: [bar("2007-01-10", 50), bar("2021-06-23", 100), bar("2021-06-24", 101)],
      source: DEEPEN_MOEX_SOURCE,
    }));
    const written = await deepenChartHistory(db, { fetchMoex, maxTickers: 5 });
    expect(written).toBe(1);
    expect(dates(db, "AFLT.TQBR")).toEqual(["2007-01-10", "2021-06-23", "2021-06-24"]);
  });

  it("К2: чужие source-дни не перезаписаны (tradingview поверх не ложится)", async () => {
    seed(db, "xauusd", "tradingview", [{ date: "2007-08-21", open: 1, high: 2, low: 0.5, close: 1.5 }]);
    const fetchExternal: Fetcher = vi.fn(async () => ({
      candles: [{ date: "2007-08-21", open: 99, high: 99, low: 99, close: 99, volume: 1 },
        bar("1990-01-02", 300)],
      source: "stooq",
    }));
    await deepenChartHistory(db, { fetchExternal, maxTickers: 5 });
    const stored = readDailyCandles(db, "xauusd");
    expect(stored).toHaveLength(2);
    // День 2007-08-21 остался в номинале tradingview (close 1.5), не 99.
    expect(stored.find((c) => c.date === "2007-08-21")?.close).toBe(1.5);
    expect(stored.find((c) => c.date === "1990-01-02")?.close).toBe(300);
  });

  it("К3: пустой чанк/дыра в истории не останавливают проход", async () => {
    seed(db, "AFLT.TQBR", DEEPEN_MOEX_SOURCE, [bar("2021-06-23", 100)]);
    const fetchMoex: Fetcher = vi.fn(async () => ({
      // Ответ с «дырами» (праздники) — бары левее минимума есть, всё пишется.
      candles: [bar("2007-01-10", 50), bar("2010-01-05", 60)],
      source: DEEPEN_MOEX_SOURCE,
    }));
    const written = await deepenChartHistory(db, { fetchMoex, maxTickers: 5 });
    expect(written).toBe(2);
    expect(dates(db, "AFLT.TQBR")[0]).toBe("2007-01-10");
  });

  it("К4: pass исчерпан — прогресс сохранён, второй проход продолжает; 0 баров = history_complete", async () => {
    seed(db, "AFLT.TQBR", DEEPEN_MOEX_SOURCE, [bar("2021-06-23", 100)]);
    let moexCalls = 0;
    const fetchMoex: Fetcher = vi.fn(async () => {
      moexCalls += 1;
      // Первый вызов — история известна не полностью; далее — полная с 2007.
      return moexCalls === 1
        ? { candles: [bar("2008-01-10", 55)], source: DEEPEN_MOEX_SOURCE }
        : { candles: [bar("2007-01-10", 50), bar("2008-01-10", 55)], source: DEEPEN_MOEX_SOURCE };
    });
    const firstPass = await deepenChartHistory(db, { fetchMoex, maxTickers: 1 });
    expect(firstPass).toBe(1);
    const secondPass = await deepenChartHistory(db, { fetchMoex, maxTickers: 1 });
    expect(secondPass).toBe(1);
    expect(dates(db, "AFLT.TQBR")[0]).toBe("2007-01-10");
    // Третий проход: левее 2007-01-10 нечего → history_complete=1.
    const thirdPass = await deepenChartHistory(db, { fetchMoex, maxTickers: 1 });
    expect(thirdPass).toBe(0);
    expect(readFeedMeta(db, "AFLT.TQBR")?.history_complete).toBe(1);
    const fourthPass = await deepenChartHistory(db, { fetchMoex, maxTickers: 1 });
    expect(fourthPass).toBe(0);
  });

  it("К5: ошибка источника на тикере не роняет проход и не мешает другим", async () => {
    seed(db, "AFLT.TQBR", DEEPEN_MOEX_SOURCE, [bar("2021-06-23", 100)]);
    seed(db, "xauusd", "tradingview", [bar("2007-08-21", 650)]);
    const fetchMoex: Fetcher = vi.fn(async () => { throw new Error("MOEX ISS HTTP 429"); });
    const fetchExternal: Fetcher = vi.fn(async () => ({ candles: [bar("1990-01-02", 300)], source: "stooq" }));
    const written = await deepenChartHistory(db, { fetchMoex, fetchExternal, maxTickers: 5 });
    expect(written).toBe(1); // xauusd догружен, AFLT — нет
    expect(dates(db, "xauusd")).toEqual(["1990-01-02", "2007-08-21"]);
    expect(readFeedMeta(db, "AFLT.TQBR")?.history_complete ?? 0).not.toBe(1);
  });

  it("К6: углублённая история со сплитом детектится adjustForSplits (без ложного обвала)", async () => {
    seed(db, "T.TQBR", DEEPEN_MOEX_SOURCE, [bar("2024-11-28", 326, 1000), bar("2024-11-29", 330, 980)]);
    const fetchMoex: Fetcher = vi.fn(async () => ({
      candles: [bar("2007-01-10", 3200, 100), bar("2007-01-11", 3190, 110), bar("2024-11-28", 326, 1000)],
      source: DEEPEN_MOEX_SOURCE,
    }));
    await deepenChartHistory(db, { fetchMoex, maxTickers: 5 });
    const result = adjustForSplits(readDailyCandles(db, "T.TQBR"));
    expect(result.adjustments).toEqual([
      { date: "2024-11-28", factor: 10, direction: "split", suspected: false },
    ]);
    expect(result.candles[result.candles.length - 1]?.close).toBe(330); // последняя цена не двигается
  });

  it("К7: маршрутизация по классу — TQBR → fetchMoex с from=2007-01-01, внешние → fetchExternal", async () => {
    seed(db, "AFLT.TQBR", DEEPEN_MOEX_SOURCE, [bar("2021-06-23", 100)]);
    seed(db, "xauusd", "tradingview", [bar("2007-08-21", 650)]);
    const froms: string[] = [];
    const fetchMoex: Fetcher = vi.fn(async (_ticker, from) => { froms.push(`moex:${from}`); return { candles: [], source: DEEPEN_MOEX_SOURCE }; });
    const fetchExternal: Fetcher = vi.fn(async (ticker, from) => { froms.push(`ext:${ticker}:${from ?? ""}`); return { candles: [], source: "stooq" }; });
    const targets = deepeningTargets(db);
    expect(targets.map((t) => t.ticker).sort()).toEqual(["AFLT.TQBR", "xauusd"]);
    await deepenChartHistory(db, { fetchMoex, fetchExternal, maxTickers: 5 });
    expect(froms).toContain(`moex:${TQBR_DEEPEN_START}`);
    expect(froms.some((f) => f.startsWith("ext:xauusd"))).toBe(true);
  });
});
