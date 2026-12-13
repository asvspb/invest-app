import { describe, it, expect } from "vitest";
import { parseIssIndexCandles } from "../sector-candles";

/** Страница ISS history в виде, который отдаёт сервер. */
function page(rows: Array<Array<string | number | null>>): unknown {
  return {
    history: {
      columns: ["TRADEDATE", "OPEN", "HIGH", "LOW", "CLOSE"],
      data: rows,
    },
  };
}

describe("parseIssIndexCandles — парсер OHLC секторных индексов", () => {
  it("штатные бары: volume = 0, сортировка по дате", () => {
    const candles = parseIssIndexCandles(page([
      ["2026-12-02", 100, 105, 99, 102],
      ["2026-12-01", 98, 103, 97, 101],
    ]));
    expect(candles).toHaveLength(2);
    expect(candles[0]!.date).toBe("2026-12-01");
    expect(candles[0]!.volume).toBe(0);
    expect(candles[1]!.close).toBe(102);
  });

  it("OPEN/HIGH/LOW = null (TR-индекс) → фолбэк на CLOSE", () => {
    const candles = parseIssIndexCandles(page([
      ["2026-12-01", null, null, null, 2450.5],
    ]));
    expect(candles[0]).toMatchObject({ open: 2450.5, high: 2450.5, low: 2450.5, close: 2450.5, volume: 0 });
  });

  it("частичный OHLC: high/low достраиваются от close", () => {
    const candles = parseIssIndexCandles(page([
      ["2026-12-01", null, 110, null, 105],
    ]));
    expect(candles[0]!.open).toBe(105);
    expect(candles[0]!.high).toBe(110);
    expect(candles[0]!.low).toBe(105);
  });

  it("битые строки отбрасываются: CLOSE = null / 0 / NaN и невалидная дата", () => {
    const candles = parseIssIndexCandles(page([
      ["2026-12-01", 100, 105, 99, null],
      ["2026-12-02", 100, 105, 99, 0],
      ["2026-12-03", 100, 105, 99, Number.NaN],
      ["01.12.2026", 100, 105, 99, 100],
      ["2026-12-04", 100, 105, 99, 104],
    ]));
    expect(candles).toHaveLength(1);
    expect(candles[0]!.date).toBe("2026-12-04");
  });

  it("дубли дат: последнее значение побеждает", () => {
    const candles = parseIssIndexCandles(page([
      ["2026-12-01", 100, 105, 99, 102],
      ["2026-12-01", 100, 105, 99, 103],
    ]));
    expect(candles).toHaveLength(1);
    expect(candles[0]!.close).toBe(103);
  });

  it("мусорный ответ → пустой массив", () => {
    expect(parseIssIndexCandles(null)).toEqual([]);
    expect(parseIssIndexCandles({})).toEqual([]);
    expect(parseIssIndexCandles({ history: { columns: ["X"], data: [] } })).toEqual([]);
  });
});
