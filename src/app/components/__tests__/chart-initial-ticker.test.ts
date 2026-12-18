import { describe, expect, it } from "vitest";
import {
  DEFAULT_CHART_TICKER,
  isValidChartTicker,
  resolveInitialTicker,
} from "../chart-initial-ticker";

describe("chart-initial-ticker: стартовый тикер «Графика»", () => {
  it("пустое хранилище → золото xauusd", () => {
    expect(resolveInitialTicker(null, isValidChartTicker)).toBe("xauusd");
    expect(resolveInitialTicker("", isValidChartTicker)).toBe("xauusd");
    expect(DEFAULT_CHART_TICKER).toBe("xauusd");
  });

  it("валидный сохранённый тикер сохраняется", () => {
    expect(resolveInitialTicker("IMOEX", isValidChartTicker)).toBe("IMOEX");
    expect(resolveInitialTicker("SBER.TQBR", isValidChartTicker)).toBe("SBER.TQBR");
  });

  it("невалидный сохранённый тикер → xauusd", () => {
    expect(resolveInitialTicker("INVALID!!!", isValidChartTicker)).toBe("xauusd");
  });

  it("валидация реестра и кастомного TQBR", () => {
    expect(isValidChartTicker("xauusd")).toBe(true);
    expect(isValidChartTicker("IMOEX")).toBe(true);
    expect(isValidChartTicker("SBER.TQBR")).toBe(true);
    expect(isValidChartTicker("sber.tqbr")).toBe(true);
    expect(isValidChartTicker("bad")).toBe(false);
    expect(isValidChartTicker("SBER.XXXX")).toBe(false);
  });

  it("снятый с торгов URKA.TQBR не восстанавливается из sessionStorage → xauusd", () => {
    expect(isValidChartTicker("URKA.TQBR")).toBe(false);
    expect(resolveInitialTicker("URKA.TQBR", isValidChartTicker)).toBe("xauusd");
  });
});
