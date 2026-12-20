import express from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerSandboxRoutes } from "../sandbox-routes";

function table(rows: Record<string, unknown>[]) {
  const cols = Array.from(new Set(rows.flatMap((r) => Object.keys(r))));
  return { columns: cols, data: rows.map((r) => cols.map((c) => r[c] ?? null)) };
}

async function callRoute(
  app: express.Express,
  path: string,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const srv = app.listen(0);
  const addr = srv.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  try {
    const resp = await fetch(`http://127.0.0.1:${port}${path}`);
    const body = (await resp.json()) as Record<string, unknown>;
    return { status: resp.status, body };
  } finally {
    srv.close();
  }
}

describe("sandbox-routes", () => {
  const realFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("returns 400 for invalid search query or empty secids", async () => {
    const app = express();
    registerSandboxRoutes(app);

    const badSearch = await callRoute(app, "/api/sandbox/search?q=a");
    expect(badSearch.status).toBe(400);

    const badResolve = await callRoute(app, "/api/sandbox/resolve?secids=");
    expect(badResolve.status).toBe(400);

    const badChars = await callRoute(app, "/api/sandbox/resolve?secids=SU26242,BAD$ID");
    expect(badChars.status).toBe(400);
  });

  it("resolves GLD-denominated bond and TQOY USD bond with FX accrued interest", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith("http://127.0.0.1")) return realFetch(input, init);
      const jsonResp = (p: unknown) => new Response(JSON.stringify(p), { status: 200 });
      if (url.includes("XML_daily.asp")) {
        return new Response("<ValCurs><Valute><CharCode>USD</CharCode><Nominal>1</Nominal><Value>90,00</Value></Valute></ValCurs>", { status: 200 });
      }
      if (url.includes("XML_metall.asp")) {
        return new Response('<Metall><Record Date="10.12.2026" Code="1"><Buy>10500,00</Buy><Sell>10600,00</Sell></Record></Metall>', { status: 200 });
      }
      if (url.includes("RU000A106001.json")) {
        return jsonResp({
          securities: table([{ BOARDID: "TQCB", SECID: "RU000A106001", FACEVALUE: 1, FACEUNIT: "GLD", CURRENCYID: "SUR", LOTSIZE: 1, PREVPRICE: 100, ACCRUEDINT: 50 }]),
          marketdata: table([{ BOARDID: "TQCB", LAST: 100, YIELD: 5.5 }]),
        });
      }
      if (url.includes("USD01TQOY.json")) {
        return jsonResp({
          securities: table([{ BOARDID: "TQOY", SECID: "USD01TQOY", FACEVALUE: 100, FACEUNIT: "USD", CURRENCYID: "USD", LOTSIZE: 1, PREVPRICE: 100, ACCRUEDINT: 2 }]),
          marketdata: table([{ BOARDID: "TQOY", LAST: 100, YIELD: 7.0 }]),
        });
      }
      return jsonResp({ securities: table([]), marketdata: table([]), coupons: table([]), amortizations: table([]) });
    }) as typeof fetch;

    const app = express();
    registerSandboxRoutes(app);
    const res = await callRoute(app, "/api/sandbox/resolve?secids=RU000A106001,USD01TQOY&refresh=1");
    expect(res.status).toBe(200);
    const specs = res.body.specs as Record<string, { currency: string; fxToRub: number; accruedIntRub: number; cleanPriceRub: number }>;
    expect(specs.RU000A106001?.currency).toBe("GLD");
    expect(specs.RU000A106001?.fxToRub).toBe(10500);
    expect(specs.RU000A106001?.cleanPriceRub).toBe(10500);
    expect(specs.USD01TQOY?.currency).toBe("USD");
    expect(specs.USD01TQOY?.accruedIntRub).toBe(2 * Number(res.body.spotUsdRub));
  });

  it("searches funds with stock_ppif group and strips board suffix (LQDT.TQBR → LQDT)", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith("http://127.0.0.1")) return realFetch(input, init);
      return new Response(JSON.stringify({
        securities: table([
          { secid: "LQDTM", shortname: "iNAV LQDT ETF", group: "stock_index", is_traded: 1, primary_boardid: "INAV" },
          { secid: "LQDT", shortname: "LQDT ETF", group: "stock_ppif", is_traded: 1, primary_boardid: "TQBR" },
        ]),
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch;
    const app = express();
    registerSandboxRoutes(app);
    const res = await callRoute(app, "/api/sandbox/search?q=LQDT.TQBR");
    expect(res.status).toBe(200);
    const items = res.body.items as Array<{ secid: string; groupRu: string; boardId: string }>;
    expect(items).toEqual([{ secid: "LQDT", shortName: "LQDT ETF", boardId: "TQBR", groupRu: "БПИФ" }]);
  });

  it("resolves LQDT, SU26242RMFS6 and GLDRUB_TOM and serves stale fallback on network outage", async () => {
    let failExternal = false;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith("http://127.0.0.1")) return realFetch(input, init);
      if (failExternal) throw new Error("network down");

      const jsonResp = (payload: unknown) =>
        new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } });
      const xmlResp = (xml: string) =>
        new Response(xml, { status: 200, headers: { "Content-Type": "application/xml" } });

      if (url.includes("XML_daily.asp")) {
        return xmlResp("<ValCurs><Valute><CharCode>USD</CharCode><Nominal>1</Nominal><Value>81,50</Value></Valute></ValCurs>");
      }
      if (url.includes("XML_metall.asp")) {
        return xmlResp('<Metall><Record Date="10.12.2026" Code="1"><Buy>10200,00</Buy><Sell>10300,00</Sell></Record></Metall>');
      }
      if (url.includes("GLDRUB_TOM.json")) {
        return jsonResp({
          securities: table([{ SECID: "GLDRUB_TOM", LOTSIZE: 1, PREVPRICE: 10250 }]),
          marketdata: table([{ LAST: 10250 }]),
        });
      }
      if (url.includes("/shares/securities/LQDT.json")) {
        return jsonResp({
          securities: table([{ BOARDID: "TQTF", SECID: "LQDT", SHORTNAME: "ВИМ Ликвидность", LOTSIZE: 1, PREVPRICE: 1.55 }]),
          marketdata: table([{ BOARDID: "TQTF", LAST: 1.56 }]),
        });
      }
      if (url.includes("/shares/securities/SU26242RMFS6.json")) {
        return jsonResp({ securities: table([]), marketdata: table([]) });
      }
      if (url.includes("/bonds/securities/SU26242RMFS6.json")) {
        return jsonResp({
          securities: table([{
            BOARDID: "TQOB", SECID: "SU26242RMFS6", SHORTNAME: "ОФЗ 26242", FACEVALUE: 1000,
            FACEUNIT: "SUR", LOTSIZE: 1, PREVPRICE: 88.5, ACCRUEDINT: 22.1, MATDATE: "2029-08-29",
          }]),
          marketdata: table([{ BOARDID: "TQOB", LAST: 88.7, YIELD: 15.6 }]),
        });
      }
      if (url.includes("SU26242RMFS6/bondization.json")) {
        return jsonResp({
          coupons: table([{ coupondate: "2027-03-01", value: 44.88, value_rub: 44.88 }]),
          amortizations: table([]),
        });
      }
      return jsonResp({});
    }) as typeof fetch;

    const app = express();
    registerSandboxRoutes(app);

    const res = await callRoute(app, "/api/sandbox/resolve?secids=LQDT,SU26242RMFS6,GLDRUB_TOM&refresh=1");
    expect(res.status).toBe(200);
    expect(res.body.stale).toBe(false);
    const specs = res.body.specs as Record<string, { kind: string; dirtyLotCostRub: number; couponsNative: unknown[] }>;
    expect(specs.LQDT?.kind).toBe("fund_mm");
    expect(specs.LQDT?.dirtyLotCostRub).toBeCloseTo(1.56, 2);
    expect(specs.SU26242RMFS6?.kind).toBe("ofz");
    expect(specs.SU26242RMFS6?.couponsNative).toHaveLength(1);
    expect(specs.GLDRUB_TOM?.kind).toBe("spot_gold");

    failExternal = true;
    const staleRes = await callRoute(app, "/api/sandbox/resolve?secids=LQDT,GLDRUB_TOM&refresh=1");
    expect(staleRes.status).toBe(200);
    expect(staleRes.body.stale).toBe(true);
  });

  it("returns 503 on cold cache miss during network outage", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith("http://127.0.0.1")) return realFetch(input, init);
      throw new Error("network down");
    }) as typeof fetch;
    const app = express();
    registerSandboxRoutes(app);
    const coldOutage = await callRoute(app, "/api/sandbox/resolve?secids=COLD_MISSING_SECID");
    expect(coldOutage.status).toBe(503);
  });
});
