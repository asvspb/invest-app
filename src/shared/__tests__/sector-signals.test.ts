import { describe, expect, it } from "vitest";
import { computeSectorProSignal } from "@shared/sector-signals";
import type { Candle } from "@shared/indicators";

/** Ряд из n баров с заданным шагом (объём 0 — секторные индексы). */
function series(n: number, step: number, start = 100): Candle[] {
  const out: Candle[] = [];
  for (let i = 0; i < n; i += 1) {
    const close = start + i * step;
    out.push({
      date: `d${String(i).padStart(3, "0")}`,
      open: close, high: close, low: close, close, volume: 0,
    });
  }
  return out;
}

/** Плоские свечи O=H=L=C — эмуляция TR-индекса (ISS отдаёт null по OHLC). */
function flat(n: number): Candle[] {
  return series(n, 0, 100);
}

describe("computeSectorProSignal — сектор без объёма", () => {
  it("объёмная ось недоступна → 4 оси, баланс в пределах ±100", () => {
    const pro = computeSectorProSignal(series(250, 1), series(250, 0.2));
    expect(pro).not.toBeNull();
    expect(pro!.availableAxes).toBe(4);
    expect(pro!.balancePct).toBeGreaterThanOrEqual(-100);
    expect(pro!.balancePct).toBeLessThanOrEqual(100);
    expect(JSON.stringify(pro)).not.toMatch(/NaN|Infinity/);
  });

  it("растущий сектор: баланс > 0 и вердикт не bearish", () => {
    const pro = computeSectorProSignal(series(250, 1), series(250, 0.2));
    expect(pro!.balancePct).toBeGreaterThan(0);
    expect(pro!.verdict).not.toBe("bearish");
  });

  it("падающий сектор: баланс < 0 и вердикт bearish", () => {
    const pro = computeSectorProSignal(series(250, -1), series(250, -0.2));
    expect(pro!.balancePct).toBeLessThan(0);
    expect(pro!.verdict).toBe("bearish");
  });

  it("supertrend: в бычьем тренде dir = 1 и уровень ниже закрытия", () => {
    const pro = computeSectorProSignal(series(250, 1), series(250, 0.2));
    expect(pro!.supertrend).not.toBeNull();
    expect(pro!.supertrend!.dir).toBe(1);
    expect(pro!.supertrend!.level).toBeLessThan(349);
    expect(pro!.supertrend!.distPct).toBeLessThan(0);
  });

  it("короткий ряд (< 20 баров) → null; 35 баров → сигнал без NaN", () => {
    expect(computeSectorProSignal(series(19, 1), series(250, 0.2))).toBeNull();
    const pro = computeSectorProSignal(series(35, 1), series(250, 0.2));
    expect(pro).not.toBeNull();
    expect(JSON.stringify(pro)).not.toMatch(/NaN|Infinity/);
  });

  it("250 плоских свечей (TR-индекс) → валидный сигнал без NaN", () => {
    const pro = computeSectorProSignal(flat(250), flat(250));
    expect(pro).not.toBeNull();
    expect(JSON.stringify(pro)).not.toMatch(/NaN|Infinity/);
  });

  it("без IMOEX — RS недоступна, сигнал считается по 3 осям", () => {
    const pro = computeSectorProSignal(series(250, 1), []);
    expect(pro).not.toBeNull();
    expect(pro!.availableAxes).toBe(3);
  });
});

describe("сжатие волатильности", () => {
  it("узкий боковик после волатильного участка → squeeze.active", () => {
    const out: Candle[] = [];
    for (let i = 0; i < 60; i += 1) {
      const close = 100 + (i % 2 === 0 ? 1.2 : -1.2);
      out.push({ date: `d${String(i).padStart(3, "0")}`, open: close, high: close * 1.01, low: close * 0.99, close, volume: 0 });
    }
    for (let i = 0; i < 60; i += 1) {
      const close = 100 + Math.sin(i / 3) * 0.3;
      out.push({ date: `d${String(i + 60).padStart(3, "0")}`, open: close, high: close * 1.002, low: close * 0.998, close, volume: 0 });
    }
    const pro = computeSectorProSignal(out, series(120, 0.1));
    expect(pro!.squeeze.active).toBe(true);
  });
});

describe("«выдыхание»-лайт без объёма", () => {
  /** Ралли с разгоном; при weakTail импульс затухает (последние бары — слабые). */
  function surge(weakTail: boolean): Candle[] {
    const out = series(60, 0.5, 100);
    for (let i = 0; i < 30; i += 1) {
      const close = out[out.length - 1]!.close + 1.5;
      out.push({ date: `d${String(out.length).padStart(3, "0")}`, open: close, high: close, low: close, close, volume: 0 });
    }
    for (let i = 0; i < 8; i += 1) {
      const prev = out[out.length - 1]!.close;
      const close = weakTail ? prev - 0.2 : prev + 0.05;
      out.push({ date: `d${String(out.length).padStart(3, "0")}`, open: close, high: close, low: close, close, volume: 0 });
    }
    return out;
  }

  it("ралли + перегрев + затухающий импульс → выдыхание активно", () => {
    const pro = computeSectorProSignal(surge(true), series(250, 0.2));
    expect(pro!.exhaustion.active).toBe(true);
    expect(pro!.exhaustion.reasons.length).toBeGreaterThan(0);
  });

  it("плавный рост без затухания → выдыхания нет", () => {
    const pro = computeSectorProSignal(surge(false), series(250, 0.2));
    expect(pro!.exhaustion.active).toBe(false);
  });

  it("нисходящий тренд → выдыхания нет", () => {
    const pro = computeSectorProSignal(series(250, -1), series(250, -0.2));
    expect(pro!.exhaustion.active).toBe(false);
  });
});
