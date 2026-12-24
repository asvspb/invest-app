import { describe, expect, it } from "vitest";
import { formatPageTitle, resolveHashTarget } from "../tab-hash";

const valid = new Set(["chart", "market", "screener", "book", "portfolio", "advisor", "bank", "bonds"]);

describe("tab-hash: разрешение hash-адреса вкладки", () => {
  it("известный хэш остаётся без редиректа", () => {
    expect(resolveHashTarget("#chart", valid)).toEqual({ tab: "chart", redirected: false });
    expect(resolveHashTarget("bonds", valid)).toEqual({ tab: "bonds", redirected: false });
  });

  it("#ladder → облигации с под-вкладкой «Лестница»", () => {
    expect(resolveHashTarget("#ladder", valid)).toEqual({ tab: "bonds", subtab: "ladder", redirected: true });
  });

  it("пустой, неизвестный и инъекционный хэш → null", () => {
    expect(resolveHashTarget("", valid)).toBeNull();
    expect(resolveHashTarget("#", valid)).toBeNull();
    expect(resolveHashTarget("#unknown", valid)).toBeNull();
    expect(resolveHashTarget('#bonds" onclick=1', valid)).toBeNull();
  });

  it("#ladder без действующей вкладки bonds → null", () => {
    expect(resolveHashTarget("#ladder", new Set(["chart", "bank"]))).toBeNull();
  });
});

describe("tab-hash: заголовок страницы", () => {
  it("formatPageTitle: раздел + iCalc, пустой → iCalc, пробелы схлопываются", () => {
    expect(formatPageTitle("График")).toBe("График — iCalc");
    expect(formatPageTitle("  Книга   прогнозов ")).toBe("Книга прогнозов — iCalc");
    expect(formatPageTitle("")).toBe("iCalc");
    expect(formatPageTitle("   ")).toBe("iCalc");
  });
});
