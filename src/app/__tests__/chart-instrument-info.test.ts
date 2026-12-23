import { describe, expect, it } from "vitest";
import { CHART_TICKER_GROUPS } from "../components/chart-tickers";
import { instrumentInfo } from "../components/chart-instrument-info";

describe("chart-instrument-info", () => {
  it("у каждого тикера из выпадающего списка есть описание с содержимым", () => {
    for (const group of CHART_TICKER_GROUPS) {
      for (const item of group.items) {
        const info = instrumentInfo(item.value);
        expect(info, `нет описания для ${item.value}`).toBeDefined();
        expect(info!.title.length).toBeGreaterThan(3);
        expect(info!.description.length).toBeGreaterThan(60);
        expect(info!.description).not.toContain("не заведено");
      }
    }
  });

  it("кастомный тикер TQBR получает осмысленный fallback, прочий — общий", () => {
    expect(instrumentInfo("GMKN.TQBR").description).toContain("MOEX ISS");
    expect(instrumentInfo("неизвестное").title).toBe("неизвестное");
  });
});
