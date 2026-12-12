import { describe, expect, it } from "vitest";
import { parseIssHistoryPage } from "../chart-moex";

/** Страница ISS history: нулевой бар, валидный бар и дубль той же даты. */
const PAGE_WITH_ZEROES = {
  history: {
    columns: ["TRADEDATE", "OPEN", "HIGH", "LOW", "CLOSE"],
    data: [
      ["2026-12-01", 0, 0, 0, 0],
      ["2026-12-01", 83.19, 83.57, 83.03, 83.24],
      ["2026-12-01", 83.28, 83.28, 83.28, 83.28],
    ],
  },
};

describe("chart-moex: разбор страницы ISS", () => {
  it("нулевые бары отброшены, дубли по дате свёрнуты", () => {
    const page = parseIssHistoryPage(PAGE_WITH_ZEROES);
    // rawCount — сырое число строк: по нему решается «есть ли ещё страницы».
    expect(page.rawCount).toBe(3);
    expect(page.candles).toHaveLength(1);
    expect(page.candles[0]!.close).toBeCloseTo(83.24);
  });

  it("high/low нормализуются, если строка пришла неупорядоченной", () => {
    const page = parseIssHistoryPage({
      history: {
        columns: ["TRADEDATE", "OPEN", "HIGH", "LOW", "CLOSE"],
        data: [["2026-12-01", 10, 12, 8, 11]],
      },
    });
    expect(page.candles[0]!.high).toBe(12);
    expect(page.candles[0]!.low).toBe(8);
  });

  it("битый ответ → пустая страница без падения", () => {
    expect(parseIssHistoryPage({}).candles).toEqual([]);
    expect(parseIssHistoryPage({ history: { columns: [], data: [] } }).rawCount).toBe(0);
  });
});
