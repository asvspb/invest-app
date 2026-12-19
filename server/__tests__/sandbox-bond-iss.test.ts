import { afterEach, describe, expect, it, vi } from "vitest";
import { pickCouponModel, resolveSandboxBond } from "../sandbox-bond-iss";

const COLS = ["SECID", "BONDTYPE", "COUPONPERIOD", "NEXTCOUPON", "FACEVALUE", "FACEUNIT", "CURRENCYID",
  "BOARDID", "SHORTNAME", "ISIN", "LOTSIZE", "PREVPRICE", "ACCRUEDINT", "MATDATE"];
const row = (secid: string, bondType: string | null, period: number | null, next: string | null): unknown[] =>
  [secid, bondType, period, next, 1000, "SUR", "SUR", "TQOB", "ОФЗ 29032", "RU000A10B1K6", 1, 100.5, 17.3, "2038-03-09"];

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("sandbox-bond-iss: модель купона ОФЗ-ПК", () => {
  it("pickCouponModel: флоатер SU29* → floating; без BONDTYPE/null/иное → fixed", () => {
    const floater: [string, string, number, string] = ["SU29032RMFS8", "Облигация с плавающим купоном", 91, "2027-03-09"];
    expect(pickCouponModel(row(...floater), COLS)).toEqual({
      couponModel: "floating", couponPeriodDays: 91, nextCouponDate: "2027-03-09",
    });
    expect(pickCouponModel(row("SU26243RMFS4", "Облигация с фиксированным (известным) купоном", 182, null), COLS))
      .toEqual({ couponModel: "fixed", couponPeriodDays: 182, nextCouponDate: null });
    expect(pickCouponModel(row("SU29032RMFS8", null, 91, null), COLS).couponModel).toBe("fixed");
    expect(pickCouponModel(row("SU29032RMFS8", "Облигация с плавающим купоном", 91, null), ["SECID"]).couponModel)
      .toBe("fixed");
  });

  it("resolveSandboxBond на фикстуре ISS флоатера: ytmPercent = null, период и модель купона", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const json = (payload: unknown) => new Response(JSON.stringify(payload), { status: 200 });
      if (url.includes("/bonds/securities/SU29032RMFS8.json")) {
        return json({
          securities: { columns: COLS, data: [row("SU29032RMFS8", "Облигация с плавающим купоном", 91, "2027-03-09")] },
          marketdata: { columns: ["BOARDID", "LAST", "YIELD"], data: [["TQOB", 100.5, 17.6]] },
        });
      }
      if (url.includes("SU29032RMFS8/bondization.json")) {
        return json({ coupons: { columns: ["coupondate", "value"], data: [["2027-03-09", null]] },
          amortizations: { columns: ["amortdate", "value"], data: [] } });
      }
      return json({});
    }) as typeof fetch;

    const { spec } = await resolveSandboxBond("SU29032RMFS8", {}, 10_000, true);
    if (!spec) throw new Error("spec missing");
    expect(spec.kind).toBe("ofz");
    expect(spec.ytmPercent).toBeNull();
    expect(spec.couponPeriodDays).toBe(91);
    expect(spec.nextCouponDate).toBe("2027-03-09");
    expect(spec.couponModel).toBe("floating");
  });
});
