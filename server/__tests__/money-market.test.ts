import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyChartSchema } from "../chart-schema";
import { readMoneyMarket } from "../money-market";

const TICKERS: Array<[number, string]> = [
  [1, "RU01Y"], [2, "RU02Y"], [3, "RU03Y"], [5, "RU05Y"], [10, "RU10Y"],
];

function seed(db: Database.Database, ticker: string, points: Array<[string, number]>): void {
  const insert = db.prepare(
    "INSERT INTO chart_candles_daily (ticker, source, trade_date, open, high, low, close)"
    + " VALUES (?, 'cbr', ?, ?, ?, ?, ?)",
  );
  for (const [date, close] of points) insert.run(ticker, date, close, close, close, close);
}

describe("readMoneyMarket: implied-ставка и недельная динамика", () => {
  let db: Database.Database;

  beforeEach(() => {
    db = new Database(":memory:");
    applyChartSchema(db);
  });
  afterEach(() => db.close());

  it("полный набор 5 сроков: asOf, prevAsOf и непустые дельты у всех строк", () => {
    for (const [, ticker] of TICKERS) {
      seed(db, ticker, [["2026-12-10", 14.59], ["2026-12-17", 14.42]]);
    }
    const payload = readMoneyMarket(db);
    expect(payload.asOf).toBe("2026-12-17");
    expect(payload.prevAsOf).toBe("2026-12-10");
    expect(payload.items).toHaveLength(5);
    for (const row of payload.items) {
      expect(row.prevDate).toBe("2026-12-10");
      expect(row.prevImpliedPercent).not.toBeNull();
      expect(row.deltaWeekPp).not.toBeNull();
      expect(row.deltaWeekPct).not.toBeNull();
    }
    const oneYear = payload.items.find((row) => row.tenorYears === 1)!;
    expect(oneYear.impliedPercent).toBe(14.22);
    expect(oneYear.prevImpliedPercent).toBe(14.39);
    expect(oneYear.deltaWeekPp).toBe(-0.17);
    expect(oneYear.deltaWeekPct).toBe(-1.18);
  });

  it("праздничный сдвиг: asOf 2026-01-09 → база 2025-12-30 (лаг 10 ≤ 21)", () => {
    for (const [, ticker] of TICKERS) {
      seed(db, ticker, [["2025-12-30", 15.1], ["2026-01-09", 15.2]]);
    }
    const payload = readMoneyMarket(db);
    expect(payload.asOf).toBe("2026-01-09");
    expect(payload.prevAsOf).toBe("2025-12-30");
    expect(payload.items.every((row) => row.prevDate === "2025-12-30")).toBe(true);
  });

  it("частичный пропуск: RU10Y без истории → null только у 10 лет", () => {
    for (const [, ticker] of TICKERS) {
      const points: Array<[string, number]> = ticker === "RU10Y"
        ? [["2026-12-17", 17.27]]
        : [["2026-12-10", 14.59], ["2026-12-17", 14.42]];
      seed(db, ticker, points);
    }
    const payload = readMoneyMarket(db);
    const tenYear = payload.items.find((row) => row.tenorYears === 10)!;
    expect(tenYear.impliedPercent).not.toBeNull();
    expect(tenYear.prevDate).toBeNull();
    expect(tenYear.deltaWeekPp).toBeNull();
    expect(tenYear.deltaWeekPct).toBeNull();
    const oneYear = payload.items.find((row) => row.tenorYears === 1)!;
    expect(oneYear.deltaWeekPct).not.toBeNull();
    expect(payload.prevAsOf).toBe("2026-12-10");
  });

  it("устаревшая база > 21 дн. → дельта null, а не многомесячное изменение", () => {
    for (const [, ticker] of TICKERS) {
      seed(db, ticker, [["2026-11-20", 14.0], ["2026-12-17", 14.42]]);
    }
    const payload = readMoneyMarket(db);
    expect(payload.asOf).toBe("2026-12-17");
    expect(payload.prevAsOf).toBeNull();
    expect(payload.items.every((row) => row.deltaWeekPp === null && row.deltaWeekPct === null)).toBe(true);
  });

  it("пустая chart_candles_daily → { asOf: null, prevAsOf: null, items: [] }", () => {
    expect(readMoneyMarket(db)).toEqual({ asOf: null, prevAsOf: null, items: [] });
  });
});
