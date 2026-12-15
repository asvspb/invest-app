import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchMoexDaily, isMoexIndexTicker, parseIssHistoryPage } from "../chart-moex";
import { SECTOR_WATCHLIST } from "../../src/shared/sector-rules";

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

/** Страница из 100 нулевых строк — как страница санкционного периода 2024–2026. */
function zeroPage(start: string, count: number): unknown {
  const data = [];
  for (let i = 0; i < count; i += 1) data.push([start, 0, 0, 0, 0]);
  return { history: { columns: ["TRADEDATE", "OPEN", "HIGH", "LOW", "CLOSE"], data } };
}

describe("chart-moex: секторные индексы светофора доступны «Графику»", () => {
  it("каждый moexTicker из SECTOR_WATCHLIST (включая MOEXIT) — валидный индекс", () => {
    for (const sector of SECTOR_WATCHLIST) {
      expect(isMoexIndexTicker(sector.moexTicker)).toBe(true);
    }
    expect(isMoexIndexTicker("MOEXIT")).toBe(true);
  });
});

describe("chart-moex: разбор страницы ISS", () => {
  it("нулевые бары отброшены, дубли по дате свёрнуты", () => {
    const page = parseIssHistoryPage(PAGE_WITH_ZEROES);
    // rawCount — сырое число строк: по нему решается «есть ли ещё страницы».
    expect(page.rawCount).toBe(3);
    expect(page.candles).toHaveLength(1);
    expect(page.candles[0]!.close).toBeCloseTo(83.24);
  });

  it("high/low нормализуются, если строка пришла неупорядоченной", () => {
    // high=8, low=12 — данные перепутаны местами.
    const page = parseIssHistoryPage({
      history: {
        columns: ["TRADEDATE", "OPEN", "HIGH", "LOW", "CLOSE"],
        data: [["2026-12-01", 10, 8, 12, 11]],
      },
    });
    expect(page.candles[0]!.high).toBe(12);
    expect(page.candles[0]!.low).toBe(8);
  });

  it("до 2002-11 индексы с null OHLC (только CLOSE) ⇒ плоский бар O=H=L=C", () => {
    const page = parseIssHistoryPage({
      history: {
        columns: ["TRADEDATE", "OPEN", "HIGH", "LOW", "CLOSE"],
        data: [["1997-09-22", null, null, null, 100], ["1997-09-23", null, null, null, null]],
      },
    });
    expect(page.rawCount).toBe(2);
    expect(page.candles).toHaveLength(1);
    expect(page.candles[0]).toMatchObject({ date: "1997-09-22", open: 100, high: 100, low: 100, close: 100 });
  });

  it("частичный null (есть OPEN, нет HIGH) по-прежнему отбрасывается", () => {
    const page = parseIssHistoryPage({
      history: {
        columns: ["TRADEDATE", "OPEN", "HIGH", "LOW", "CLOSE"],
        data: [["2020-01-03", 10, null, 9, 11]],
      },
    });
    expect(page.candles).toEqual([]);
  });

  it("битый ответ → пустая страница без падения", () => {
    expect(parseIssHistoryPage({}).candles).toEqual([]);
    expect(parseIssHistoryPage({ history: { columns: [], data: [] } }).rawCount).toBe(0);
  });
});

describe("chart-moex: пагинация сквозь страницу нулей", () => {
  const realFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("страница из 100 нулей не обрывает загрузку — данные берутся со 2-й страницы", async () => {
    const pages: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      pages.push(url);
      // start=0 — сплошные нули; start=100 — две валидные строки.
      if (url.includes("start=0")) return new Response(JSON.stringify(zeroPage("2024-06-13", 100)), { status: 200 });
      return new Response(JSON.stringify({
        history: {
          columns: ["TRADEDATE", "OPEN", "HIGH", "LOW", "CLOSE"],
          data: [["2026-02-16", 83.1, 83.5, 83.0, 83.24], ["2026-02-17", 83.2, 83.6, 83.1, 83.4]],
        },
      }), { status: 200 });
    }) as typeof fetch;

    const candles = await fetchMoexDaily("USDRUB.CETS", "2024-06-01");
    expect(pages).toHaveLength(2);
    expect(candles).toHaveLength(2);
    expect(candles[0]!.date).toBe("2026-02-16");
    expect(candles[1]!.close).toBeCloseTo(83.4);
  });
});
