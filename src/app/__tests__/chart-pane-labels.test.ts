import { describe, expect, it } from "vitest";
import { paneLabelText } from "../components/chart-pane-labels";

describe("paneLabelText: подписи нижних панелей", () => {
  it("макро-панели берут popoverLabel из SSOT-реестра MACRO_PANE_SPECS", () => {
    expect(paneLabelText("ks-expect", "IMOEX")).toBe("Ожидание КС (к MA200)");
    expect(paneLabelText("key-rate", "IMOEX")).toBe("Ключевая ставка ЦБ (к MA200)");
    expect(paneLabelText("zcyc-slope", "IMOEX")).toBe("Наклон КБД 10Y−2Y (к MA200)");
  });

  it("rs — с именем бенчмарка; фиксированные панели — из объекта UI-текстов", () => {
    expect(paneLabelText("rs", "IMOEX")).toBe("RS к IMOEX");
    expect(paneLabelText("rs", "RGBI")).toBe("RS к RGBI");
    expect(paneLabelText("obv-icalc", "IMOEX")).toBe("Pro Clean OBV");
    expect(paneLabelText("rsi", "IMOEX")).toBe("RSI (14)");
  });

  it("инверсия zcycSlope меняет подпись панели (guard по сигнатуре срабатывает)", () => {
    expect(paneLabelText("zcyc-slope", "IMOEX", false)).toBe("Наклон КБД 10Y−2Y (к MA200)");
    expect(paneLabelText("zcyc-slope", "IMOEX", true)).toBe("Наклон КБД 10Y−2Y (к MA200) (инв.)");
    // Инверсия не задевает остальные макро-панели.
    expect(paneLabelText("key-rate", "IMOEX", true)).toBe("Ключевая ставка ЦБ (к MA200)");
    expect(paneLabelText("ks-expect", "IMOEX", true)).toBe("Ожидание КС (к MA200)");
  });
});
