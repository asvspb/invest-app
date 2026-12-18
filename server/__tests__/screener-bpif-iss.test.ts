import { afterEach, describe, expect, it, vi } from "vitest";
import {
  enrichFundsWithBpif,
  fetchAnchorBoardPrices,
  loadBenchmarkSummaries,
  parseInavFromIss,
  summarizeBenchmark,
} from "../screener-bpif-iss";
import { parseFundsFromIss } from "../screener-parse";
import type { RawFundCandidate, ScreenerItem } from "../../src/shared/screener-types";

const dbMocks = vi.hoisted(() => ({
  rows: [] as Array<{ series_id: string; trade_date: string; close: number; source?: string }>,
}));

vi.mock("../market-history", () => ({
  readHistoryRows: () => dbMocks.rows,
}));

vi.mock("../portfolio-prices", () => ({
  fetchFxRates: async () => ({ CNY: 12.3969 }),
}));

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
  dbMocks.rows = [];
});

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200 });
}

function makeItem(secid: string, shortName = `${secid} ETF`): ScreenerItem {
  return {
    secid,
    isin: null,
    shortName,
    group: "funds",
    subCategoryRu: "БПИФ",
    grade: "B",
    score: 60,
    passedGates: true,
    rejectReasonsRu: [],
    yieldOrTerPercent: 0.3,
    durationYears: null,
    maturityDate: null,
    lotCostRub: 200,
    dailyVolumeRub: 100_000_000,
    spreadBps: 1,
    currency: "RUB",
    iis3Eligible: true,
    ldvEligible: true,
    breakdown: [],
    priceRub: 2.162,
  };
}

describe("screener-bpif-iss: парсинг iNAV", () => {
  it("8. ловит оба формата SHORTNAME и игнорирует IMOEX", () => {
    const raw = {
      securities: {
        columns: ["SECID", "SHORTNAME", "CURRENCYID"],
        data: [
          ["IMOEX", "Индекс МосБиржи", "RUB"],
          ["AKGDA", "iNAV Альфа Золото", "RUB"],
          ["TCNYB", "TCNY iNAV руб", "RUB"],
          ["TCNYA", "TCNY iNAV", "CNY"],
        ],
      },
      marketdata: {
        columns: ["SECID", "CURRENTVALUE", "LASTVALUE", "TRADEDATE"],
        data: [
          ["IMOEX", 3000, 3000, "2026-12-18"],
          ["AKGDA", 217.2785, 220.0652, "2026-12-18"],
          ["TCNYB", 0, 13.0423, "2026-12-18"],
          ["TCNYA", 1.0533, 1.05, "2026-12-18"],
        ],
      },
    };
    const map = parseInavFromIss(raw);
    expect(map.has("IMOEX")).toBe(false);
    expect(map.get("AKGDA")?.value).toBe(217.2785);
    expect(map.get("TCNYB")).toEqual({ value: 13.0423, currencyId: "RUB" });
    expect(map.get("TCNYA")).toEqual({ value: 1.0533, currencyId: "CNY" });
  });
});

describe("screener-bpif-iss: якорный срез и фолбэк TQTF", () => {
  it("9. если TQBR дал 0 совпадений по БПИФ, подгружает TQTF и заполняет цены", async () => {
    const urls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      urls.push(url);
      if (url.includes("/boards/TQBR/")) {
        return jsonResponse({
          history: { columns: ["SECID", "CLOSE", "LEGALCLOSEPRICE", "WAPRICE", "TRADEDATE"], data: [["ABIO", 71.06, 71.1, 71.38, "2025-12-18"]] },
          "history.cursor": { columns: ["INDEX", "TOTAL", "PAGESIZE"], data: [[0, 1, 100]] },
        });
      }
      return jsonResponse({
        history: {
          columns: ["SECID", "CLOSE", "LEGALCLOSEPRICE", "WAPRICE", "TRADEDATE"],
          data: [["LQDT", 1.8745, 1.8745, 1.88, "2025-12-18"], ["SBMM", 17.4, 17.4, 17.41, "2025-12-18"]],
        },
        "history.cursor": { columns: ["INDEX", "TOTAL", "PAGESIZE"], data: [[0, 2, 100]] },
      });
    }) as typeof fetch;
    const res = await fetchAnchorBoardPrices("2025-12-18", ["LQDT", "SBMM"], false);
    expect(res.data.date).toBe("2025-12-18");
    expect(res.data.prices.get("LQDT")).toBe(1.8745);
    expect(res.data.prices.get("SBMM")).toBe(17.4);
    expect(res.data.prices.has("ABIO")).toBe(false);
    expect(urls.some((u) => u.includes("/boards/TQTF/"))).toBe(true);
  });
});

describe("screener-bpif-iss: бенчмарки", () => {
  it("summarizeBenchmark считает 1М/3М/1Г от EOD и отсекает лаг > 14 дн.", () => {
    const points = [
      { date: "2025-12-17", close: 100 },
      { date: "2026-09-17", close: 110 },
      { date: "2026-11-17", close: 114 },
      { date: "2026-12-17", close: 115.49 },
    ];
    const s = summarizeBenchmark("RUSFARIND", points, {
      d1m: "2026-11-17", d3m: "2026-09-17", d1y: "2025-12-17",
    });
    expect(s.return1yPct).toBe(15.49);
    expect(s.return3mPct).toBe(4.99);
    expect(s.return1mPct).toBe(1.31);
    expect(s.asOfDate).toBe("2026-12-17");
    const stale = summarizeBenchmark("RUSFARIND", [{ date: "2026-12-17", close: 115.49 }], {
      d1m: "2026-11-17", d3m: "2026-09-17", d1y: "2025-12-17",
    });
    expect(stale.return1yPct).toBeNull();
  });

  it("loadBenchmarkSummaries читает RUSFARIND/MCFTR из SQLite и не падает без ISS", async () => {
    dbMocks.rows = [
      { series_id: "money_market", trade_date: "2025-12-17", close: 100 },
      { series_id: "money_market", trade_date: "2026-12-17", close: 115.49 },
      { series_id: "index_equities", trade_date: "2025-12-17", close: 100 },
      { series_id: "index_equities", trade_date: "2026-12-17", close: 88.98 },
    ];
    globalThis.fetch = vi.fn(async () => jsonResponse({
      history: { columns: ["SECID", "CLOSE", "TRADEDATE"], data: [] },
      "history.cursor": { columns: ["INDEX", "TOTAL", "PAGESIZE"], data: [[0, 0, 100]] },
    })) as typeof fetch;
    const list = await loadBenchmarkSummaries("2026-11-17", "2026-09-17", "2025-12-17", false);
    const byId = new Map(list.map((b) => [b.id, b]));
    expect(byId.get("RUSFARIND")?.return1yPct).toBe(15.49);
    expect(byId.get("MCFTR")?.return1yPct).toBe(-11.02);
    expect(byId.get("RGBITR")?.return1yPct).toBeNull();
    expect(byId.get("GLDRUB_TOM")?.return1yPct).toBeNull();
  });
});

describe("screener-bpif-iss: graceful degradation", () => {
  it("10. при ошибке markets/index возвращает строки с inavRub: null без исключения", async () => {
    globalThis.fetch = vi.fn(async () => new Response("down", { status: 500 })) as typeof fetch;
    const raw: RawFundCandidate = {
      secid: "LQDT", isin: null, shortName: "LQDT ETF", priceRub: 2.162,
      lotSize: 1, dailyVolumeRub: 100_000_000, bid: 2.1619, ask: 2.162, prevPriceRub: 2.1596,
    };
    const res = await enrichFundsWithBpif([makeItem("LQDT")], [raw], false);
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0]?.bpif?.inavRub).toBeNull();
    expect(res.rows[0]?.bpif?.premiumPct).toBeNull();
    expect(res.rows[0]?.bpif?.category).toBe("money_market");
  });

  it("11. SECNAME из TQBR классифицирует фонд (флоатеры → bonds/RUCBITR1Y)", async () => {
    globalThis.fetch = vi.fn(async () => new Response("down", { status: 500 })) as typeof fetch;
    const raw: RawFundCandidate = {
      secid: "XFLT", isin: null, shortName: "XFLT ETF",
      secName: "БПИФ Первая Облигации флоатеры",
      priceRub: 100, lotSize: 1, dailyVolumeRub: 5_000_000, bid: 99.9, ask: 100.1, prevPriceRub: 100,
    };
    const res = await enrichFundsWithBpif([makeItem("XFLT")], [raw], false);
    expect(res.rows[0]?.bpif?.category).toBe("bonds");
    expect(res.rows[0]?.bpif?.benchmarkId).toBe("RUCBITR1Y");
  });

  it("12. parseFundsFromIss переносит SECNAME и фильтрует SECTYPE", () => {
    const raw = {
      securities: {
        columns: ["SECID", "SHORTNAME", "SECNAME", "SECTYPE", "PREVPRICE", "LOTSIZE", "ISIN"],
        data: [
          ["SBER", "Сбербанк", "Сбербанк ао", "1", 270, 1, null],
          ["AKMM", "AKMM ETF", "БПИФ Альфа Денежный рынок", "J", 183.73, 1, "RU000A101NC7"],
        ],
      },
      marketdata: {
        columns: ["SECID", "LAST", "VALTODAY_RUR", "BID", "OFFER"],
        data: [
          ["SBER", 271, 1_000_000, 270.9, 271.1],
          ["AKMM", 183.92, 5_000_000, 183.92, 183.93],
        ],
      },
    };
    const funds = parseFundsFromIss(raw, "J");
    expect(funds).toHaveLength(1);
    expect(funds[0]?.secid).toBe("AKMM");
    expect(funds[0]?.secName).toBe("БПИФ Альфа Денежный рынок");
    expect(funds[0]?.prevPriceRub).toBe(183.73);
  });
});
