import { describe, expect, it } from "vitest";
import { applyLiveBarInPlace, mergeLiveBar, type LiveQuote } from "@shared/quote-merge";
import type { Candle } from "@shared/indicators";

function candles(...values: Array<[string, number]>): Candle[] {
  return values.map(([date, close]) => ({ date, open: close, high: close, low: close, close }));
}

function quote(partial: Partial<LiveQuote> & { date: string; close: number }): LiveQuote {
  return {
    ticker: "IMOEX",
    open: partial.close,
    high: partial.close,
    low: partial.close,
    ...partial,
  };
}

describe("mergeLiveBar — дневной таймфрейм", () => {
  it("обновляет последний бар того же дня", () => {
    const row = candles(["2026-12-10", 100], ["2026-12-11", 200]);
    const result = mergeLiveBar(row, quote({ date: "2026-12-11", close: 205, high: 210, low: 198 }), "D");
    expect(result?.changed).toBe(true);
    expect(result?.candles.at(-1)?.close).toBe(205);
    expect(result?.candles.at(-1)?.high).toBe(210);
    expect(result?.candles.at(-1)?.low).toBe(198);
    expect(result?.candles).toHaveLength(2);
  });

  it("добавляет новый бар, если дата позже последней", () => {
    const row = candles(["2026-12-10", 100]);
    const result = mergeLiveBar(row, quote({ date: "2026-12-11", close: 105 }), "D");
    expect(result?.candles).toHaveLength(2);
    expect(result?.candles.at(-1)?.date).toBe("2026-12-11");
  });

  it("старый бар отбрасывается", () => {
    const row = candles(["2026-12-10", 100], ["2026-12-11", 200]);
    expect(mergeLiveBar(row, quote({ date: "2026-12-09", close: 95 }), "D")).toBeNull();
  });

  it("пустой ряд — null", () => {
    expect(mergeLiveBar([], quote({ date: "2026-12-11", close: 100 }), "D")).toBeNull();
  });

  it("исходный ряд не мутируется", () => {
    const row = candles(["2026-12-10", 100]);
    mergeLiveBar(row, quote({ date: "2026-12-10", close: 111 }), "D");
    expect(row[0]?.close).toBe(100);
  });
});

describe("mergeLiveBar — недельный/месячный/годовой таймфрейм", () => {
  it("неделя: бакет — понедельник недели, новый бакет добавляется как бар", () => {
    const row = candles(["2026-11-30", 100]);
    const result = mergeLiveBar(row, quote({ date: "2026-12-09", close: 110 }), "W");
    expect(result?.candles).toHaveLength(2);
    expect(result?.candles.at(-1)?.date).toBe("2026-12-07");
    expect(result?.candles.at(-1)?.close).toBe(110);
  });

  it("неделя: тот же бакет обновляет последний бар", () => {
    const row = candles(["2026-12-07", 100]);
    const result = mergeLiveBar(row, quote({ date: "2026-12-09", close: 110, high: 115 }), "W");
    expect(result?.candles).toHaveLength(1);
    expect(result?.candles[0]?.close).toBe(110);
    expect(result?.candles[0]?.high).toBe(115);
  });

  it("месяц: тот же бакет обновляет последний бар", () => {
    const row = candles(["2026-12-01", 100]);
    const result = mergeLiveBar(row, quote({ date: "2026-12-09", close: 110, high: 115 }), "M");
    expect(result?.candles).toHaveLength(1);
    expect(result?.candles[0]?.close).toBe(110);
    expect(result?.candles[0]?.high).toBe(115);
  });

  it("год: тот же бакет обновляет последний бар", () => {
    const row = candles(["2026-01-01", 100]);
    const result = mergeLiveBar(row, quote({ date: "2026-12-09", close: 130 }), "Y");
    expect(result?.candles).toHaveLength(1);
    expect(result?.candles[0]?.close).toBe(130);
  });
});

describe("applyLiveBarInPlace — слияние по месту", () => {
  it("обновляет последний бар без смены идентичности массива", () => {
    const row = candles(["2026-12-10", 100], ["2026-12-11", 200]);
    const before = row;
    const bar = applyLiveBarInPlace(row, quote({ date: "2026-12-11", close: 205 }), "D");
    expect(row).toBe(before);
    expect(bar?.close).toBe(205);
    expect(row.at(-1)?.close).toBe(205);
  });

  it("устаревший бар не применяется (null) — серию трогать нельзя", () => {
    const row = candles(["2026-12-10", 100], ["2026-12-11", 200]);
    const bar = applyLiveBarInPlace(row, quote({ date: "2026-12-09", close: 95 }), "D");
    expect(bar).toBeNull();
    expect(row.at(-1)?.close).toBe(200);
  });

  it("новая дата добавляет бар в конец массива", () => {
    const row = candles(["2026-12-10", 100]);
    const bar = applyLiveBarInPlace(row, quote({ date: "2026-12-11", close: 110 }), "D");
    expect(row).toHaveLength(2);
    expect(bar?.date).toBe("2026-12-11");
  });

  it("пустой ряд — null", () => {
    expect(applyLiveBarInPlace([], quote({ date: "2026-12-11", close: 100 }), "D")).toBeNull();
  });

  it("W/M/Y: несовпадение бакета не добавляет дневную дату в недельный ряд", () => {
    const row = candles(["2026-12-07", 100]);
    const bar = applyLiveBarInPlace(row, quote({ date: "2026-12-09", close: 110 }), "W");
    expect(row).toHaveLength(1);
    expect(bar?.date).toBe("2026-12-07");
    expect(bar?.close).toBe(110);
  });
});

describe("mergeLiveBar — объём не подменяется", () => {
  it("объём истории сохраняется (шкала биржи ≠ шкала дневного источника)", () => {
    const row = candles(["2026-12-11", 200]);
    row[0]!.volume = 11378;
    const result = mergeLiveBar(row, quote({ date: "2026-12-11", close: 205, volume: 307 }), "D");
    expect(result?.candles.at(-1)?.volume).toBe(11378);
  });

  it("новый бар не получает объём живого источника", () => {
    const row = candles(["2026-12-10", 100]);
    const result = mergeLiveBar(row, quote({ date: "2026-12-11", close: 110, volume: 42 }), "D");
    expect(result?.candles.at(-1)?.volume).toBeUndefined();
  });
});
