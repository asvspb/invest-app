import { describe, expect, it } from "vitest";
import { restoreVisibleRange, type VisibleRange } from "../components/chart-render-panes";

function fakeScale(initial: VisibleRange | null): {
  scale: { getVisibleLogicalRange(): VisibleRange | null; setVisibleLogicalRange(r: VisibleRange): void };
  setCalls: VisibleRange[];
  mutate(r: VisibleRange | null): void;
} {
  let current = initial;
  const setCalls: VisibleRange[] = [];
  return {
    scale: {
      getVisibleLogicalRange: () => (current === null ? null : { ...current }),
      setVisibleLogicalRange: (r) => { setCalls.push({ ...r }); current = { ...r }; },
    },
    setCalls,
    mutate: (r) => { current = r; },
  };
}

describe("TD-56: restoreVisibleRange — окно не сдвигается при toggle индикаторов", () => {
  it("toggle индикатора (setData скрытой серии сдвинул диапазон) → prevRange восстановлен", () => {
    const { scale, setCalls, mutate } = fakeScale({ from: 300, to: 450 });
    mutate({ from: 302, to: 452 });
    expect(restoreVisibleRange(scale, { from: 300, to: 450 })).toBe(true);
    expect(setCalls).toEqual([{ from: 300, to: 450 }]);
    expect(scale.getVisibleLogicalRange()).toEqual({ from: 300, to: 450 });
  });

  it("RS: очистка серии setData([]) сбросила окно на весь ряд → окно восстановлено", () => {
    const { scale, setCalls, mutate } = fakeScale({ from: 100, to: 200 });
    mutate({ from: 0, to: 500 });
    expect(restoreVisibleRange(scale, { from: 100, to: 200 })).toBe(true);
    expect(setCalls).toEqual([{ from: 100, to: 200 }]);
  });

  it("диапазон не изменился → лишний setVisibleLogicalRange не вызывается", () => {
    const { scale, setCalls } = fakeScale({ from: 100, to: 200 });
    expect(restoreVisibleRange(scale, { from: 100, to: 200 })).toBe(false);
    expect(setCalls).toHaveLength(0);
  });

  it("пустой getVisibleLogicalRange() → ставим prevRange", () => {
    const { scale, setCalls } = fakeScale(null);
    expect(restoreVisibleRange(scale, { from: 10, to: 20 })).toBe(true);
    expect(setCalls).toEqual([{ from: 10, to: 20 }]);
  });
});
