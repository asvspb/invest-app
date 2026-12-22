import { describe, expect, it } from "vitest";
import {
  DEFAULT_TIMEFRAME,
  MAX_PAD_BARS,
  MAX_SAVED_TICKERS,
  clearTickerRange,
  getTickerRange,
  isSameTimeRange,
  isValidIsoDate,
  normalizeTickerKey,
  parseChartViewState,
  resolveTickerTf,
  setTickerRange,
  setTickerTf,
  type ChartViewStateMap,
  type TickerTimeRange,
} from "@shared/chart-view-state";

const range = (from: string, to: string, extra: Partial<TickerTimeRange> = {}): TickerTimeRange =>
  ({ from, to, ...extra });

describe("chart-view-state: парсер и миграция", () => {
  it("первый запуск: defaultTf из legacy chart-tf, иначе D", () => {
    expect(parseChartViewState(null, "W").defaultTf).toBe("W");
    expect(parseChartViewState(null, "Q").defaultTf).toBe(DEFAULT_TIMEFRAME);
    expect(parseChartViewState(null, null).defaultTf).toBe("D");
  });

  it("при наличии v1 legacy chart-tf игнорируется", () => {
    const raw = JSON.stringify({ version: 1, defaultTf: "M", byTicker: { IMOEX: { tf: "D", updatedAt: 5, ranges: {} } } });
    const map = parseChartViewState(raw, "W");
    expect(map.defaultTf).toBe("M");
    expect(resolveTickerTf(map, "IMOEX")).toBe("D");
  });

  it("битый JSON, массив, неверная версия → пустая схема без исключений", () => {
    for (const raw of ["{broken", "[]", "null", '{"version":2,"byTicker":{}}']) {
      const map = parseChartViewState(raw, "W");
      expect(map.version).toBe(1);
      expect(map.byTicker).toEqual({});
      expect(map.defaultTf).toBe("D");
    }
  });

  it("allowlist: __proto__/constructor пропущены, даты и смещения санитизированы", () => {
    const raw = '{"version":1,"defaultTf":"W","byTicker":{'
      + '"imoex":{"tf":"M","updatedAt":5,"ranges":{"D":{"from":"2026-01-01","to":"2026-01-10","fromOffset":1.234,"toOffset":9000}}},'
      + '"sber.tqbr":{"updatedAt":1,"ranges":{"D":{"from":"2026-02-31","to":"2026-03-01"},"W":{"from":"2026-02-10","to":"2026-02-01"},"M":{"from":"2026-02-01","to":"2026-02-10","fromOffset":"bad"}}},'
      + '"__proto__":{"tf":"Y","updatedAt":9,"ranges":{}},"constructor":{"tf":"Y","updatedAt":9,"ranges":{}}}}';
    const map = parseChartViewState(raw, null);
    expect(map.defaultTf).toBe("W");
    expect(Object.keys(map.byTicker)).toEqual(["IMOEX", "SBER.TQBR"]);
    expect(Object.getPrototypeOf(map.byTicker)).toBe(Object.prototype);
    expect(("polluted" in {})).toBe(false);
    const imoex = map.byTicker.IMOEX!;
    expect(imoex.tf).toBe("M");
    expect(imoex.ranges.D).toEqual({ from: "2026-01-01", to: "2026-01-10", fromOffset: 1.23, toOffset: MAX_PAD_BARS });
    const sber = map.byTicker["SBER.TQBR"]!;
    expect(sber.ranges.D).toBeUndefined();
    expect(sber.ranges.W).toBeUndefined();
    expect(sber.ranges.M).toEqual({ from: "2026-02-01", to: "2026-02-10" });
  });

  it("isValidIsoDate: реальность календарной даты и високосные годы", () => {
    expect(isValidIsoDate("2024-02-29")).toBe(true);
    expect(isValidIsoDate("2026-02-29")).toBe(false);
    expect(isValidIsoDate("2026-02-31")).toBe(false);
    expect(isValidIsoDate("2026-13-01")).toBe(false);
    expect(isValidIsoDate("26-01-01")).toBe(false);
  });

  it("normalizeTickerKey: trim/UPPER, длина и опасные ключи", () => {
    expect(normalizeTickerKey("  sber.tqbr ")).toBe("SBER.TQBR");
    expect(normalizeTickerKey("")).toBeNull();
    expect(normalizeTickerKey("X".repeat(33))).toBeNull();
    expect(normalizeTickerKey("__proto__")).toBeNull();
    expect(normalizeTickerKey("constructor")).toBeNull();
    expect(normalizeTickerKey("prototype")).toBeNull();
  });
});

describe("chart-view-state: мутации, LRU и no-op", () => {
  const empty = (): ChartViewStateMap => ({ version: 1, defaultTf: "D", byTicker: {} });

  it("изоляция tf по тикерам и идемпотентный defaultTf после повторного parse", () => {
    let map = empty();
    map = setTickerTf(map, "IMOEX", "W", 1);
    map = setTickerTf(map, "SBER.TQBR", "M", 2);
    expect(resolveTickerTf(map, "IMOEX")).toBe("W");
    expect(resolveTickerTf(map, "SBER.TQBR")).toBe("M");
    expect(resolveTickerTf(map, "GAZP.TQBR")).toBe("M"); // defaultTf наследуется новым тикером
    const parsed = parseChartViewState(JSON.stringify(map), null);
    expect(resolveTickerTf(parsed, "IMOEX")).toBe("W");
    expect(resolveTickerTf(parsed, "SBER.TQBR")).toBe("M");
    expect(resolveTickerTf(parsed, "GAZP.TQBR")).toBe("M");
  });

  it("clearTickerRange сохраняет tf и не задевает другие TF/тикеры", () => {
    let map = empty();
    map = setTickerTf(map, "IMOEX", "W", 1);
    map = setTickerRange(map, "IMOEX", "D", range("2026-01-01", "2026-01-10"), 2);
    map = setTickerRange(map, "IMOEX", "W", range("2025-01-01", "2026-01-10"), 3);
    map = setTickerRange(map, "SBER.TQBR", "W", range("2026-01-01", "2026-02-01"), 4);
    const cleared = clearTickerRange(map, "IMOEX", "W", 5);
    expect(resolveTickerTf(cleared, "IMOEX")).toBe("W");
    expect(getTickerRange(cleared, "IMOEX", "W")).toBeNull();
    expect(getTickerRange(cleared, "IMOEX", "D")).toEqual(range("2026-01-01", "2026-01-10"));
    expect(getTickerRange(cleared, "SBER.TQBR", "W")).toEqual(range("2026-01-01", "2026-02-01"));
  });

  it("запись без tf и без ranges удаляется; с tf — остаётся", () => {
    let map = setTickerRange(empty(), "IMOEX", "D", range("2026-01-01", "2026-01-02"), 1);
    map = clearTickerRange(map, "IMOEX", "D", 2);
    expect(map.byTicker.IMOEX).toBeUndefined();
    let withTf = setTickerTf(empty(), "IMOEX", "D", 1);
    withTf = setTickerRange(withTf, "IMOEX", "D", range("2026-01-01", "2026-01-02"), 2);
    withTf = clearTickerRange(withTf, "IMOEX", "D", 3);
    expect(withTf.byTicker.IMOEX?.tf).toBe("D");
  });

  it("повторная запись того же диапазона возвращает тот же объект (no-op)", () => {
    const map = setTickerRange(empty(), "IMOEX", "D", range("2026-01-01", "2026-01-10"), 1);
    const same = setTickerRange(map, "IMOEX", "D", range("2026-01-01", "2026-01-10", { fromOffset: 0, toOffset: 0 }), 2);
    expect(same).toBe(map);
    expect(isSameTimeRange(range("2026-01-01", "2026-01-10"), range("2026-01-01", "2026-01-10", { toOffset: 0.5 }))).toBe(false);
  });

  it("LRU: 85 тикеров → остаются 80 самых свежих", () => {
    let map = empty();
    for (let i = 0; i < 85; i += 1) {
      map = setTickerRange(map, `T${i}`, "D", range("2026-01-01", "2026-01-10"), i + 1);
    }
    expect(Object.keys(map.byTicker)).toHaveLength(MAX_SAVED_TICKERS);
    expect(map.byTicker.T0).toBeUndefined();
    expect(map.byTicker.T4).toBeUndefined();
    expect(map.byTicker.T5).toBeDefined();
    expect(map.byTicker.T84).toBeDefined();
  });
});
