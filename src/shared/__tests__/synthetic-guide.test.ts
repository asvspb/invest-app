import { describe, expect, it } from "vitest";
import { SYNTHETIC_SPECS } from "../synthetic-specs";
import { SYNTHETIC_GUIDES, getSyntheticGuide } from "../synthetic-guide";

/** Все текстовые поля одного гайда одной строкой (для regex-замка тона). */
function guideText(ticker: string): string {
  const g = getSyntheticGuide(ticker)!;
  const scenario = (s: { title: string; text: string }) => `${s.title} ${s.text}`;
  return [
    g.summary,
    g.upHeading, ...g.up.map(scenario),
    g.downHeading, ...g.down.map(scenario),
    g.flatHeading, ...g.flat.map(scenario),
    g.caveat ?? "",
  ].join(" ");
}

describe("synthetic-guide", () => {
  it("SYNTHETIC_SPECS содержит 9 записей, включая ставочные и M1-рацио", () => {
    expect(SYNTHETIC_SPECS).toHaveLength(9);
    expect(SYNTHETIC_SPECS.map((s) => s.ticker)).toContain("SYN:KS_EXPECT_1Y");
    expect(SYNTHETIC_SPECS.map((s) => s.ticker)).toContain("SYN:LIQ_SPREAD");
    const tickers = SYNTHETIC_SPECS.map((s) => s.ticker);
    expect(tickers).toContain("SYN:CU_XAU");
    expect(tickers).toContain("SYN:XAU_XAG");
    expect(tickers).toContain("SYN:EQ_BOND_TR");
  });

  it("покрытие 1-к-1 с SYNTHETIC_SPECS: каждый тикер найден, лишних ключей нет", () => {
    for (const spec of SYNTHETIC_SPECS) {
      expect(getSyntheticGuide(spec.ticker), `нет памятки для ${spec.ticker}`).not.toBeNull();
    }
    expect(Object.keys(SYNTHETIC_GUIDES).sort()).toEqual(
      SYNTHETIC_SPECS.map((s) => s.ticker).sort(),
    );
  });

  it("полнота структуры: summary > 30, в каждом направлении >= 2 сценариев с непустыми полями", () => {
    for (const spec of SYNTHETIC_SPECS) {
      const g = getSyntheticGuide(spec.ticker)!;
      expect(g.summary.length).toBeGreaterThan(30);
      for (const list of [g.up, g.down, g.flat]) {
        expect(list.length).toBeGreaterThanOrEqual(2);
        for (const item of list) {
          expect(item.title.length).toBeGreaterThan(0);
          expect(item.text.length).toBeGreaterThan(0);
        }
      }
    }
  });

  it("fallback: обычный и пустой тикер дают null", () => {
    expect(getSyntheticGuide("IMOEX")).toBeNull();
    expect(getSyntheticGuide("")).toBeNull();
  });

  it("regex-замок: в памятках нет торговых рекомендаций", () => {
    const all = Object.keys(SYNTHETIC_GUIDES).map(guideText).join(" ");
    // замок ловит повелительные рекомендации; диагностические формулировки допускаются
    expect(all).not.toMatch(
      /покупай|продавай|фиксируй|сокращай|докупи|рекомендуем|советую|держите|покупать|продавать|входить|фиксировать|бери|скидывай/i,
    );
  });
});
