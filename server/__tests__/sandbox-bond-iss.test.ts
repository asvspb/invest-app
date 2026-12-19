import { afterEach, describe, expect, it, vi } from "vitest";
import { pickCouponModel, resolveSandboxBond } from "../sandbox-bond-iss";
import { floaterCouponsForSpec } from "../../src/shared/sandbox-floater-flows";
import type { SandboxMacroConfig, SandboxSecuritySpec } from "../../src/shared/sandbox-types";

const COLS = ["SECID", "BONDTYPE", "COUPONPERIOD", "NEXTCOUPON", "FACEVALUE", "FACEUNIT", "CURRENCYID",
  "BOARDID", "SHORTNAME", "ISIN", "LOTSIZE", "PREVPRICE", "ACCRUEDINT", "MATDATE"];
const row = (secid: string, bondType: string | null, period: number | null, next: string | null): unknown[] =>
  [secid, bondType, period, next, 1000, "SUR", "SUR", "TQOB", "ОФЗ 29032", "RU000A10B1K6", 1, 100.5, 17.3, "2038-03-09"];

/** Живой ISS SU29032RMFS8 (сверено 19.12.2026): 68 купонов 9-го числа, у всех value/value_rub = null. */
const ISS_29032_DATES: string[] = [];
for (let year = 2027; year <= 2043; year += 1) {
  for (const month of ["03", "06", "09", "12"]) ISS_29032_DATES.push(`${year}-${month}-09`);
}
const ISS_BONDIZATION_COLUMNS = ["isin", "name", "issuevalue", "coupondate", "recorddate", "startdate",
  "initialfacevalue", "facevalue", "faceunit", "value", "valueprc", "value_rub", "secid", "primary_boardid"];
const nullCouponRow = (date: string): unknown[] =>
  ["RU000A10GRG6", "ОФЗ-ПК 29032 09/12/2043", 1e12, date, null, null, 1000, 1000, "RUB", null, null, null, "SU29032RMFS8", "TQOB"];
const MACRO_14: SandboxMacroConfig = {
  preset: "custom", spotUsdRub: 80, spotGoldRubPerGram: 10_000, spotKeyRatePercent: 14, terminalKeyRatePercent: 14,
  rateHalfLifeYears: 2, inflationRubPercent: 4.4,
};

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
});

function mockIss(secRow: unknown[], couponRows: unknown[], couponColumns: string[], description: unknown = null): void {
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const json = (payload: unknown) => new Response(JSON.stringify(payload), { status: 200 });
    if (url.includes("iss.only=description")) {
      return json(description ?? {});
    }
    if (url.includes("/bonds/securities/SU29032RMFS8.json")) {
      return json({
        securities: { columns: COLS, data: [secRow] },
        marketdata: { columns: ["BOARDID", "LAST", "YIELD"], data: [["TQOB", 100.5, 17.6]] },
      });
    }
    if (url.includes("SU29032RMFS8/bondization.json")) {
      return json({
        coupons: { columns: couponColumns, data: couponRows },
        amortizations: { columns: ["amortdate", "value"], data: [] },
      });
    }
    return json({});
  }) as typeof fetch;
}

async function resolvedFloater(
  secRow: unknown[], couponRows: unknown[], couponColumns: string[], description: unknown = null,
): Promise<SandboxSecuritySpec> {
  mockIss(secRow, couponRows, couponColumns, description);
  const { spec } = await resolveSandboxBond("SU29032RMFS8", {}, 10_000, true);
  if (!spec) throw new Error("spec missing");
  return spec;
}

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

  it("pickCouponModel: немоделируемые флоатеры → floating_unsupported (корпораты, старые ОФЗ-ПК)", () => {
    expect(pickCouponModel(row("RU000A107RZ0", "Облигация с переменным купоном", 91, null), COLS).couponModel)
      .toBe("floating_unsupported");
    expect(pickCouponModel(row("SU29007RMFS5", "Облигация с плавающим купоном", 182, null), COLS).couponModel)
      .toBe("floating_unsupported");
    expect(pickCouponModel(row("SU26243RMFS4", "Облигация с фиксированным (известным) купоном", 182, null), COLS)
      .couponModel).toBe("fixed");
  });

  it("resolveSandboxBond на фикстуре ISS флоатера: ytmPercent = null, период и модель купона", async () => {
    const spec = await resolvedFloater(
      row("SU29032RMFS8", "Облигация с плавающим купоном", 91, "2027-03-09"),
      [["2027-03-09", null]], ["coupondate", "value"],
    );
    expect(spec.kind).toBe("ofz");
    expect(spec.ytmPercent).toBeNull();
    expect(spec.couponPeriodDays).toBe(91);
    expect(spec.nextCouponDate).toBe("2027-03-09");
    expect(spec.couponModel).toBe("floating");
    // Строка с null-суммой: в couponsNative не попадает (как раньше), но её дата сохраняется в couponDates.
    expect(spec.couponsNative).toEqual([]);
    expect(spec.couponDates).toEqual(["2027-03-09"]);
  });

  it("живая структура ISS (все будущие value = null): couponDates = все 68 дат, календарь — по датам ISS", async () => {
    const liveSec = row("SU29032RMFS8", "Облигация с плавающим купоном", 90, "2027-03-09");
    liveSec[COLS.indexOf("MATDATE")] = "2043-12-09";
    const spec = await resolvedFloater(liveSec, ISS_29032_DATES.map(nullCouponRow), ISS_BONDIZATION_COLUMNS);

    expect(spec.couponsNative).toEqual([]);
    expect(spec.couponDates).toEqual(ISS_29032_DATES);
    // До фикса knownCouponDates был пуст и календарь молча уходил в синтетику; теперь — фактические даты ISS.
    const coupons = floaterCouponsForSpec(spec, "2026-12-18", "2043-12-09", MACRO_14);
    expect(coupons.map((c) => c.date)).toEqual(ISS_29032_DATES);
    expect(coupons.every((c) => c.value > 0)).toBe(true);
  });

  const DESC_TABLE = (benchmark: string, spread: number | string): unknown => ({
    description: {
      columns: ["name", "title", "value", "type", "category"],
      data: [
        ["COUPON_BENCHMARK", "Бенчмарк", benchmark, "string", "general"],
        ["COUPON_BENCHMARK_SPREAD", "Спред", spread, "number", "general"],
      ],
    },
  });

  it("description ISS (fallback ОФЗ-ПК при сбое и живая формула): benchmark/spreadPp в spec", async () => {
    // Сбой сети (fetch кидает) → fallback isModelableOfzFloater → RUONIA + 0.
    globalThis.fetch = vi.fn(async () => new Response("{}", { status: 503 })) as typeof fetch;
    const fallback = await resolvedFloater(
      row("SU29032RMFS8", "Облигация с плавающим купоном", 91, "2027-03-09"),
      [], ["coupondate", "value"],
    );
    expect(fallback.couponModel).toBe("floating");
    expect(fallback.floaterBenchmark).toBe("RUONIA");
    expect(fallback.floaterSpreadPp).toBe(0);

    // Живая формула RREFKEYR + 2,80 (кейс RU000A10FA64): floating, без RUONIA-базиса.
    const keyed = await resolvedFloater(
      row("SU29032RMFS8", "Облигация с плавающим купоном", 30, null),
      [], ["coupondate", "value"],
      DESC_TABLE("RREFKEYR", 2.8),
    );
    expect(keyed.couponModel).toBe("floating");
    expect(keyed.floaterBenchmark).toBe("KEY_RATE");
    expect(keyed.floaterSpreadPp).toBe(2.8);
  });

  it("RU000A0ZYAP9-кейс: амортизация при любой формуле → floating_unsupported", async () => {
    const secRow = row("SU29032RMFS8", "Облигация с плавающим купоном", 182, null);
    const amortCols = ["amortdate", "value"];
    const amortRows = [["2027-06-09", 100], ["2028-06-09", 100]];
    // Отдельный прогон с амортизацией: 2 строки амортизации → unsupported.
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const json = (payload: unknown) => new Response(JSON.stringify(payload), { status: 200 });
      if (url.includes("iss.only=description")) {
        return json(DESC_TABLE("RREFKEYR", 2.8));
      }
      if (url.includes("/bonds/securities/SU29032RMFS8.json")) {
        return json({
          securities: { columns: COLS, data: [secRow] },
          marketdata: { columns: ["BOARDID", "LAST", "YIELD"], data: [["TQOB", 100.5, null]] },
        });
      }
      if (url.includes("bondization.json")) {
        return json({
          coupons: { columns: ["coupondate", "value"], data: [["2027-03-09", 77.84]] },
          amortizations: { columns: amortCols, data: amortRows },
        });
      }
      return json({});
    }) as typeof fetch;
    const amortized = await resolveSandboxBond("SU29032RMFS8", {}, 10_000, true);
    expect(amortized.spec?.couponModel).toBe("floating_unsupported");
    expect(amortized.spec?.floaterBenchmark).toBe("KEY_RATE");
    expect(amortized.spec?.floaterSpreadPp).toBe(2.8);
  });
});
