import { describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { applyChartSchema } from "../chart-schema";
import { readDailyCandles, writeDailyCandles } from "../chart-store";

function seeded(seed: { source: string; close: number; volume?: number }): Database.Database {
  const db = new Database(":memory:");
  applyChartSchema(db);
  writeDailyCandles(db, "xauusd", seed.source, [{
    date: "2026-12-20", open: 2600, high: 2610, low: 2590, close: seed.close,
    ...(seed.volume !== undefined ? { volume: seed.volume } : {}),
  }]);
  return db;
}
const row = (db: Database.Database) => db.prepare(
  "SELECT source, close, volume FROM chart_candles_daily WHERE ticker='xauusd' AND trade_date='2026-12-20'",
).get() as { source: string; close: number; volume: number | null };

describe("chart-store: upsert-гард объёмов", () => {
  it("S1: входящий volume=undefined не затирает volume>0 и source", () => {
    const db = seeded({ source: "yahoo", close: 2600, volume: 180000 });
    writeDailyCandles(db, "xauusd", "twelvedata", [{ date: "2026-12-20", open: 2600, high: 2610, low: 2590, close: 2610 }]);
    expect(row(db)).toEqual({ source: "yahoo", close: 2610, volume: 180000 });
  });

  it("S1b: входящий volume=0 не затирает volume>0 и source", () => {
    const db = seeded({ source: "yahoo", close: 2600, volume: 180000 });
    writeDailyCandles(db, "xauusd", "twelvedata", [{ date: "2026-12-20", open: 2600, high: 2610, low: 2590, close: 2610, volume: 0 }]);
    expect(row(db)).toEqual({ source: "yahoo", close: 2610, volume: 180000 });
  });

  it("S2: volume>0 лечит NULL и переводит source на нового провайдера", () => {
    const db = seeded({ source: "twelvedata", close: 2600 });
    writeDailyCandles(db, "xauusd", "yahoo", [{ date: "2026-12-20", open: 2600, high: 2610, low: 2590, close: 2605, volume: 195000 }]);
    expect(row(db)).toEqual({ source: "yahoo", close: 2605, volume: 195000 });
  });

  it("S3: валидный volume обновляется вместе с source", () => {
    const db = seeded({ source: "fmp", close: 2600, volume: 180000 });
    writeDailyCandles(db, "xauusd", "yahoo", [{ date: "2026-12-20", open: 2600, high: 2610, low: 2590, close: 2605, volume: 190000 }]);
    expect(row(db)).toEqual({ source: "yahoo", close: 2605, volume: 190000 });
  });

  it("readDailyCandles возвращает сохранённый объём", () => {
    const db = seeded({ source: "yahoo", close: 2600, volume: 180000 });
    expect(readDailyCandles(db, "xauusd")[0]).toMatchObject({ date: "2026-12-20", close: 2600, volume: 180000 });
  });
});
