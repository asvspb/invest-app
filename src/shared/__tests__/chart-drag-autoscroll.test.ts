import { describe, expect, it } from "vitest";
import { computeAutoScrollStep, type AutoScrollInput } from "../../app/components/chart-drag-autoscroll";

const base: AutoScrollInput = {
  pointerX: 500, startX: 500, plotWidth: 1000, from: 100, to: 300,
  firstIdx: 0, lastIdx: 400, maxHorizonBars: 10, dtMs: 16.67,
};

describe("computeAutoScrollStep: краевая автопрокрутка", () => {
  it("внутри плейта сдвига нет", () => {
    expect(computeAutoScrollStep(base)).toBeNull();
  });

  it("анти-рывок: старт у правого края, сдвиг ≤ 4 px ⇒ null; дальше — едет", () => {
    expect(computeAutoScrollStep({ ...base, startX: 980, pointerX: 982 })).toBeNull();
    expect(computeAutoScrollStep({ ...base, startX: 980, pointerX: 990 })).not.toBeNull();
  });

  it("фаза 1 — чистый пан: from и to сдвигаются одинаково", () => {
    const step = computeAutoScrollStep({ ...base, pointerX: 990 });
    expect(step).not.toBeNull();
    expect(step!.to - step!.from).toBeCloseTo(200, 6);
    expect(step!.from).toBeGreaterThan(100);
    expect(step!.to).toBeGreaterThan(300);
  });

  it("фаза 2 — упор в предел LWC: from стоит на lastIdx − 2, to растёт", () => {
    const step = computeAutoScrollStep({ ...base, from: 398, to: 400, pointerX: 990 });
    expect(step).not.toBeNull();
    expect(step!.from).toBe(398);
    expect(step!.to).toBeGreaterThan(400);
  });

  it("потолок горизонта: to ≥ lastIdx + maxHorizonBars ⇒ null", () => {
    expect(computeAutoScrollStep({ ...base, from: 398, to: 410, pointerX: 990 })).toBeNull();
  });

  it("левый край: сдвиг влево и остановка на firstIdx", () => {
    const step = computeAutoScrollStep({ ...base, pointerX: 10 });
    expect(step).not.toBeNull();
    expect(step!.from).toBeLessThan(100);
    expect(step!.to - step!.from).toBeCloseTo(200, 6);
    expect(computeAutoScrollStep({ ...base, from: 0, to: 200, pointerX: 10 })).toBeNull();
  });

  it("низкая интенсивность и dt-фактор замедляют шаг", () => {
    const near = computeAutoScrollStep({ ...base, pointerX: 970 })!;
    const far = computeAutoScrollStep({ ...base, pointerX: 999 })!;
    expect(far.to - 300).toBeGreaterThan(near.to - 300);
    const slow = computeAutoScrollStep({ ...base, pointerX: 990, dtMs: 8 })!;
    expect(slow.to - 300).toBeLessThan(computeAutoScrollStep({ ...base, pointerX: 990 })!.to - 300);
  });

  it("слишком узкий плейт ⇒ null (без деления на ноль)", () => {
    expect(computeAutoScrollStep({ ...base, plotWidth: 70, pointerX: 60 })).toBeNull();
    expect(computeAutoScrollStep({ ...base, from: 100, to: 100, pointerX: 990 })).toBeNull();
  });
});
