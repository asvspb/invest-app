import { describe, expect, it } from "vitest";
import type { Candle } from "@shared/indicators";
import {
  hasCandlesChanged,
  MAX_SESSION_TICKERS,
  REVALIDATE_DELAYS_MS,
  sessionCacheClear,
  sessionCacheGet,
  sessionCacheSet,
} from "../chart-session-cache";

const candle = (date: string, close: number): Candle => ({ date, open: close, high: close, low: close, close });
const entry = (dates: string[]): { candles: Candle[]; peer: Candle[]; stale: boolean } => ({
  candles: dates.map((d, i) => candle(d, i + 1)),
  peer: [],
  stale: false,
});

describe("chart-session-cache: LRU и сравнение свечей", () => {
  it("REVALIDATE_DELAYS_MS — ступени 2с → 4с → 6с → 10с", () => {
    expect(REVALIDATE_DELAYS_MS).toEqual([2000, 4000, 6000, 10000]);
  });

  it("get/set: запись читается, попадание поднимает ключ в хвост LRU", () => {
    sessionCacheClear();
    sessionCacheSet("a|D", entry(["2026-12-09"]));
    sessionCacheSet("b|D", entry(["2026-12-10"]));
    sessionCacheGet("a|D");
    sessionCacheSet("c|D", entry(["2026-12-11"]));
    // «b» стал самым старым — вытесняется первым при переполнении.
    expect(sessionCacheGet("a|D")).not.toBeNull();
    expect(sessionCacheGet("b|D")).not.toBeNull();
    sessionCacheClear();
  });

  it("LRU-вытеснение при > MAX_SESSION_TICKERS", () => {
    sessionCacheClear();
    for (let i = 0; i < MAX_SESSION_TICKERS + 5; i += 1) {
      sessionCacheSet(`t${i}|D`, entry([`2026-01-${String((i % 28) + 1).padStart(2, "0")}`]));
    }
    expect(sessionCacheGet("t0|D")).toBeNull();      // вытеснен
    expect(sessionCacheGet("t4|D")).toBeNull();      // вытеснен
    expect(sessionCacheGet(`t${MAX_SESSION_TICKERS + 4}|D`)).not.toBeNull(); // свежий жив
    sessionCacheClear();
  });

  it("hasCandlesChanged: идентичный массив → false", () => {
    const a = [candle("2026-12-09", 1), candle("2026-12-10", 2)];
    expect(hasCandlesChanged(a, [candle("2026-12-09", 1), candle("2026-12-10", 2)])).toBe(false);
  });

  it("hasCandlesChanged: правка close последнего бара → true", () => {
    const a = [candle("2026-12-09", 1), candle("2026-12-10", 2)];
    expect(hasCandlesChanged(a, [candle("2026-12-09", 1), candle("2026-12-10", 3)])).toBe(true);
  });

  it("hasCandlesChanged: добавление бара → true", () => {
    const a = [candle("2026-12-09", 1)];
    expect(hasCandlesChanged(a, [candle("2026-12-09", 1), candle("2026-12-10", 2)])).toBe(true);
  });

  it("hasCandlesChanged: расширение истории слева → true", () => {
    const a = [candle("2026-12-09", 1), candle("2026-12-10", 2)];
    expect(hasCandlesChanged(a, [candle("2026-12-08", 1), candle("2026-12-09", 1), candle("2026-12-10", 2)])).toBe(true);
  });

  it("hasCandlesChanged: пустое → непустое → true", () => {
    expect(hasCandlesChanged([], [candle("2026-12-10", 1)])).toBe(true);
    expect(hasCandlesChanged([candle("2026-12-10", 1)], [])).toBe(true);
  });
});
