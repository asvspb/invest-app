import { describe, expect, it } from "vitest";
import {
  formatInterpretation, ksExpectInterpretation, KS_EXPECT_INTERPRETATION, mansfieldInterpretation, MANSFIELD_INTERPRETATION,
  rsiInterpretation, RSI_INTERPRETATION, VOLUME_INTERPRETATION,
} from "../indicator-interpretation";

describe("indicator-interpretation: справочные таблицы", () => {
  it("RSI: границы диапазонов и режимные тексты", () => {
    expect(rsiInterpretation(85)?.rangeLabel).toBe("80–100");
    expect(rsiInterpretation(65)?.readingUptrend).toContain("зона силы");
    expect(rsiInterpretation(45)?.readingDowntrend).toContain("отскоки обычно гаснут");
    expect(rsiInterpretation(30)?.readingUptrend).toContain("здорового отката");
    expect(rsiInterpretation(5)?.readingDowntrend).toContain("ускорением вниз");
  });

  it("границы: 20/40/60/80 попадают в верхний диапазон (min включительно)", () => {
    expect(rsiInterpretation(19.9)?.rangeLabel).toBe("0–20");
    expect(rsiInterpretation(39.9)?.rangeLabel).toBe("20–40");
    expect(rsiInterpretation(59.9)?.rangeLabel).toBe("40–60");
    expect(rsiInterpretation(79.9)?.rangeLabel).toBe("60–80");
  });

  it("Mansfield: знак определяет фазу, ноль — не выражена", () => {
    expect(mansfieldInterpretation(7)?.rangeLabel).toBe("> +5");
    expect(mansfieldInterpretation(0)?.rangeLabel).toBe("−1…+1");
    expect(mansfieldInterpretation(0)?.readingUptrend).toContain("не выражена");
    expect(mansfieldInterpretation(-6)?.readingDowntrend).toContain("сильное отставание");
  });

  it("Volume: границы RVOL 1.8/0.6", () => {
    expect(VOLUME_INTERPRETATION).toHaveLength(3);
    expect(formatInterpretation(VOLUME_INTERPRETATION, 2.5, true)).toContain("импульсный день");
    expect(formatInterpretation(VOLUME_INTERPRETATION, 1.2, true)).toContain("нормальное участие");
    expect(formatInterpretation(VOLUME_INTERPRETATION, 0.4, true)).toContain("тонкий объём");
  });

  it("Ожидание КС: 5 диапазонов в п.п. вокруг нуля", () => {
    expect(KS_EXPECT_INTERPRETATION).toHaveLength(5);
    expect(ksExpectInterpretation(1.4)?.rangeLabel).toBe("> +1,0");
    expect(ksExpectInterpretation(1)?.rangeLabel).toBe("> +1,0");
    expect(ksExpectInterpretation(0.5)?.readingUptrend).toContain("сдвигаются вверх");
    expect(ksExpectInterpretation(0)?.rangeLabel).toBe("−0,25…+0,25");
    expect(ksExpectInterpretation(-0.5)?.readingDowntrend).toContain("смягчаются");
    expect(ksExpectInterpretation(-1.2)?.rangeLabel).toBe("< −1,0");
    expect(ksExpectInterpretation(-1.2)?.readingUptrend).toContain("цикл снижения КС");
    expect(ksExpectInterpretation(Number.NaN)).toBeNull();
  });

  it("формат: значение и режим в одной строке; NaN → null", () => {
    const text = formatInterpretation(RSI_INTERPRETATION, 68, true);
    expect(text).toContain("60–80");
    expect(text).toContain("зона силы");
    expect(formatInterpretation(MANSFIELD_INTERPRETATION, Number.NaN, true)).toBeNull();
  });

  it("regex-замок: в таблицах нет торговых рекомендаций", () => {
    const all = [...RSI_INTERPRETATION, ...MANSFIELD_INTERPRETATION, ...VOLUME_INTERPRETATION, ...KS_EXPECT_INTERPRETATION]
      .map((row) => `${row.readingUptrend} ${row.readingDowntrend}`).join(" ");
    // замок ловит повелительные рекомендации; описательные существительные
    // («перепроданность», «продавцы») допускаются
    expect(all).not.toMatch(/покупай|продавай|фиксируй|сокращай|докупи|рекомендуем|советую|держите/i);
  });
});
