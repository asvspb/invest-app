import { describe, expect, it } from "vitest";
import { dividendYieldFromDividends } from "../sandbox-iss";
import { toEquityDividendItems } from "../screener-equities-iss";

describe("TD-57: дивиденды dohod.ru → песочница и скринер", () => {
  it("песочница: дивдоходность за 12 мес. (RUB), старые и валютные выплаты игнорируются", () => {
    const divs = [
      { registryCloseDate: "2026-06-01", value: 20, currency: "RUB" },
      { registryCloseDate: "2025-01-01", value: 10, currency: "RUB" }, // старше 12 мес. от 2026-12-14
      { registryCloseDate: "2026-07-01", value: 5, currency: "USD" },
    ];
    expect(dividendYieldFromDividends(divs, 200, "2026-12-14")).toBe(10);
  });
  it("песочница: пусто/битая цена → фолбэк 6 %, потолок 18 %", () => {
    expect(dividendYieldFromDividends([], 200, "2026-12-14")).toBe(6);
    expect(dividendYieldFromDividends([{ registryCloseDate: "2026-06-01", value: 20, currency: "RUB" }], 0, "2026-12-14")).toBe(6);
    expect(dividendYieldFromDividends([{ registryCloseDate: "2026-06-01", value: 100, currency: "RUB" }], 200, "2026-12-14")).toBe(18);
  });
  it("скринер: маппинг в EquityDividendItem (currency → currencyId), нечисловые отброшены", () => {
    const items = toEquityDividendItems([
      { registryCloseDate: "2026-12-09", value: 535, currency: "RUB" },
      { registryCloseDate: "2026-05-04", value: 278, currency: "USD" },
      { registryCloseDate: "2025-01-01", value: 0, currency: "RUB" },
      { registryCloseDate: "", value: 5, currency: "RUB" },
    ]);
    expect(items).toEqual([
      { registryCloseDate: "2026-12-09", value: 535, currencyId: "RUB" },
      { registryCloseDate: "2026-05-04", value: 278, currencyId: "USD" },
    ]);
  });
});
