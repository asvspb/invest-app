import { describe, expect, it } from "vitest";
import { mergeBondizationPages, parseBondDetails, parseBondSearch } from "../bond-moex";

const SEARCH_COLUMNS = [
  "secid", "shortname", "name", "isin", "is_traded", "group", "primary_boardid",
];

function searchRaw(rows: unknown[][]): unknown {
  return { securities: { columns: SEARCH_COLUMNS, data: rows } };
}

const SEC_COLUMNS = [
  "SECID", "SHORTNAME", "SECNAME", "ISIN", "FACEVALUE", "MATDATE",
  "OFFERDATE", "PUTOPTIONDATE", "CALLOPTIONDATE", "ACCRUEDINT", "BOARDID",
  "PREVPRICE", "PREVWAPRICE", "COUPONPERCENT", "COUPONPERIOD", "NEXTCOUPON", "COUPONVALUE",
];

function secRaw(
  securitiesRow: unknown[],
  marketRow: unknown[] | null = [null, 50.7, "10:00:00"],
): unknown {
  return {
    securities: { columns: SEC_COLUMNS, data: [securitiesRow] },
    marketdata: {
      columns: ["LAST", "MARKETPRICE", "UPDATETIME"],
      data: marketRow === null ? [] : [marketRow],
    },
  };
}

function bondizationRaw(
  coupons: unknown[][] = [],
  amortizations: unknown[][] = [],
): unknown {
  return {
    coupons: { columns: ["coupondate", "value_rub"], data: coupons },
    amortizations: {
      columns: ["amortdate", "facevalue", "value_rub", "data_source"],
      data: amortizations,
    },
  };
}

const OFZ_SEC = [
  "SU26238RMFS4", "ОФЗ 26238", "ОФЗ-ПД 26238", "RU000A1038V6", 1000,
  "2041-05-15", null, null, null, 0.19, "TQOB", 50.6, 50.5, 7.1, 182, "2041-04-16", 62.13,
];

describe("parseBondSearch", () => {
  it("оставляет только торгуемые облигации и убирает дубли", () => {
    const raw = searchRaw([
      ["SU26238RMFS4", "ОФЗ 26238", "ОФЗ-ПД 26238", "RU000A1038V6", 1, "stock_bonds", "TQOB"],
      ["SMLT", "Самолет ао", "ГК Самолет ао", "RU000A0ZZG02", 1, "stock_shares", "TQBR"],
      ["FIXSMLT", "Фиксинг", "Индекс", null, 1, "stock_index", "INPF"],
      ["SU26238RMFS4", "ОФЗ 26238", "ОФЗ-ПД 26238", "RU000A1038V6", 1, "stock_bonds", "TQOB"],
      ["RU000A107RZ0", "СамолетP13", "ГК Самолет БО-П13", "RU000A107RZ0", 0, "stock_bonds", "TQCB"],
    ]);
    const items = parseBondSearch(raw);
    expect(items).toHaveLength(1);
    expect(items[0]?.secid).toBe("SU26238RMFS4");
    expect(items[0]?.isin).toBe("RU000A1038V6");
    expect(items[0]?.primaryBoardId).toBe("TQOB");
  });

  it("возвращает [] на мусорном ответе", () => {
    expect(parseBondSearch(null)).toEqual([]);
    expect(parseBondSearch({ securities: { columns: [], data: [] } })).toEqual([]);
  });
});

describe("parseBondDetails", () => {
  it("приоритет цены LAST → MARKETPRICE и время котировки", () => {
    const details = parseBondDetails(
      secRaw(OFZ_SEC, [50.835, 50.733, "20:18:23"]),
      bondizationRaw(),
    );
    expect(details?.pricePercent).toBe(50.835);
    expect(details?.priceSource).toBe("LAST");
    expect(details?.quoteTime).toBe("20:18:23");
    expect(details?.couponPercent).toBe(7.1);
    expect(details?.couponPeriodDays).toBe(182);
  });

  it("падает на MARKETPRICE, если LAST = null", () => {
    const details = parseBondDetails(secRaw(OFZ_SEC, [null, 50.733, "10:00:00"]), bondizationRaw());
    expect(details?.pricePercent).toBe(50.733);
    expect(details?.priceSource).toBe("MARKETPRICE");
  });

  it("использует PREVPRICE, когда рыночных котировок нет", () => {
    const details = parseBondDetails(secRaw(OFZ_SEC, null), bondizationRaw());
    expect(details?.pricePercent).toBe(50.6);
    expect(details?.priceSource).toBe("PREVPRICE");
    expect(details?.quoteTime).toBeNull();
  });

  it("фильтрует нулевые и неизвестные купоны, сортирует по дате", () => {
    const details = parseBondDetails(
      secRaw(OFZ_SEC),
      bondizationRaw([
        ["2027-06-02", 35.4],
        ["2026-12-02", null],
        ["2026-12-02", 0],
        ["2026-06-02", 35.4],
        ["0000-00-00", 99],
      ]),
    );
    expect(details?.coupons).toEqual([
      { date: "2026-06-02", valueRub: 35.4 },
      { date: "2027-06-02", valueRub: 35.4 },
    ]);
    expect(details?.hasUnknownCoupons).toBe(true);
    expect(details?.lastCouponDate).toBe("2027-06-02");
  });

  it("детектирует амортизацию по >1 строке", () => {
    const details = parseBondDetails(
      secRaw(OFZ_SEC),
      bondizationRaw([], [
        ["2026-06-01", 500, 500, "amortization"],
        ["2027-06-01", 500, 500, "amortization"],
      ]),
    );
    expect(details?.hasAmortization).toBe(true);
  });

  it("одна строка погашения в дату MATDATE — не амортизация", () => {
    const details = parseBondDetails(
      secRaw(OFZ_SEC),
      bondizationRaw([], [["2041-05-15", 1000, 1000, "maturity"]]),
    );
    expect(details?.hasAmortization).toBe(false);
  });

  it("берёт ближайшую из дат оферты", () => {
    const row = [...OFZ_SEC];
    row[6] = "2027-01-01";
    row[7] = "2026-06-01";
    row[8] = "2028-01-01";
    const details = parseBondDetails(secRaw(row), bondizationRaw());
    expect(details?.offerDate).toBe("2026-06-01");
  });

  it("возвращает null, если нет секции securities", () => {
    expect(parseBondDetails({}, bondizationRaw())).toBeNull();
  });
});

describe("mergeBondizationPages", () => {
  it("склеивает купоны со всех страниц в исходном порядке", () => {
    const merged = mergeBondizationPages([
      { coupons: { columns: ["coupondate", "value_rub"], data: [["2026-01-01", 10]] } },
      {
        coupons: {
          columns: ["coupondate", "value_rub"],
          data: [["2026-07-01", 10], ["2027-01-01", 10]],
        },
      },
    ]) as { coupons: { data: unknown[][] } };

    expect(merged.coupons.data).toHaveLength(3);
    expect(merged.coupons.data[0]?.[0]).toBe("2026-01-01");
    expect(merged.coupons.data[2]?.[0]).toBe("2027-01-01");
  });

  it("сохраняет амортизации и переживает пустую страницу", () => {
    const merged = mergeBondizationPages([
      {
        coupons: { columns: ["coupondate"], data: [] },
        amortizations: { columns: ["amortdate"], data: [["2027-01-01"]] },
      },
      {},
    ]) as { coupons: { data: unknown[][] }; amortizations: { data: unknown[][] } };

    expect(merged.coupons.data).toHaveLength(0);
    expect(merged.amortizations.data).toHaveLength(1);
  });
});

describe("parseBondDetails TD-60: NEXTCOUPON/COUPONVALUE", () => {
  it("парсит факт ближайшего купона", () => {
    const details = parseBondDetails(secRaw(OFZ_SEC), bondizationRaw());
    expect(details?.nextCouponDate).toBe("2041-04-16");
    expect(details?.nextCouponValue).toBe(62.13);
  });
  it("0000-00-00 и COUPONVALUE=0 → null (купон не зафиксирован)", () => {
    const row = [...OFZ_SEC];
    row[15] = "0000-00-00";
    row[16] = 0;
    const details = parseBondDetails(secRaw(row), bondizationRaw());
    expect(details?.nextCouponDate).toBeNull();
    expect(details?.nextCouponValue).toBeNull();
  });
  it("null-поля → null/null", () => {
    const row = [...OFZ_SEC];
    row[15] = null;
    row[16] = null;
    const details = parseBondDetails(secRaw(row), bondizationRaw());
    expect(details?.nextCouponDate).toBeNull();
    expect(details?.nextCouponValue).toBeNull();
  });
});
