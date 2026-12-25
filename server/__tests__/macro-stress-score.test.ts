import Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { applyChartSchema } from "../chart-schema";
import { captureMacroPassport } from "../macro-passport";
import { formatMacroPassportSummary } from "../../src/shared/macro-passport";

/**
 * MA7b (мат-аудит P2 #5): stress.score — число НАПРЯЖЁННЫХ осей (0..5), а не
 * число осей с данными. Кейс: 1 напряжённая ось (ликвидность: RUSFAR−KEYRATE =
 * 0.6 п.п. > 0.35 → high), остальные спокойны → score = 1 и сводка содержит (1/5).
 */
let db: Database.Database;

beforeEach(() => {
  db = new Database(":memory:");
  applyChartSchema(db);
});

function insertCandle(ticker: string, date: string, close: number): void {
  db.prepare(
    "INSERT INTO chart_candles_daily (ticker, source, trade_date, open, high, low, close) VALUES (?, 'test', ?, ?, ?, ?, ?)",
  ).run(ticker, date, close, close, close, close);
}

describe("macro M5 MA7b: stress.score counts stressed axes", () => {
  it("one high liquidity axis among calm axes → score 1 and summary (1/5)", () => {
    // Спокойные оси: КБД 13.5/14.2 (уровень < 14.5, наклон +0.7), КС 14.0 с
    // RU01Y 14.4 (ks = +0.4, kr < 15). Напряжённая: RUSFAR 14.6 → спред 0.6 > 0.35 → high.
    insertCandle("RU02Y", "2026-12-24", 13.5);
    insertCandle("RU10Y", "2026-12-24", 14.2);
    insertCandle("RU01Y", "2026-12-24", 14.4);
    insertCandle("KEYRATE", "2026-12-24", 14.0);
    insertCandle("RUSFAR", "2026-12-24", 14.6);
    const passport = captureMacroPassport(db, "2026-12-24T10:00:00.000Z");
    expect(passport.stress).not.toBeNull();
    expect(passport.stress?.level).toBe("high");
    expect(passport.stress?.score).toBe(1);
    expect(formatMacroPassportSummary(passport)).toContain("(1/5)");
    expect(passport.stress?.liqSpreadPp).toBe(0.6);
    expect(passport.stress?.zcycSlope10y2yPp).toBe(0.7);
  });

  it("critical axis → score 1, level critical; empty DB → null stress", () => {
    const empty = captureMacroPassport(db, "2026-12-24T10:00:00.000Z");
    expect(empty.stress).toBeNull();
    // Спред 8 п.п. → critical; RU01Y 10.4 при КС 10.0 держит ось КС спокойной
    // (ks = +0.4, kr < 15) → ровно одна напряжённая ось из 3 живых.
    insertCandle("RU02Y", "2026-12-24", 13.5);
    insertCandle("RU10Y", "2026-12-24", 14.2);
    insertCandle("RU01Y", "2026-12-24", 10.4);
    insertCandle("KEYRATE", "2026-12-24", 10.0);
    insertCandle("RUSFAR", "2026-12-24", 18.0);
    const passport = captureMacroPassport(db, "2026-12-24T10:00:00.000Z");
    expect(passport.stress?.level).toBe("critical");
    expect(passport.stress?.score).toBe(1);
    expect(formatMacroPassportSummary(passport)).toContain("(1/5)");
  });
});
