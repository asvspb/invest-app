/**
 * @fileoverview Golden-кейсы K1–K8 панели «Ожидание КС (к MA200)» — ТЗ архлидера,
 * эталоны не подгоняются под код.
 */

import { describe, expect, it } from "vitest";
import type { Candle } from "../indicators";
import { alignKsExpectHistogram, computeKsExpectHistogramDaily, HIST_ZERO_EPS, type KsExpectHistPoint } from "../ks-expect-indicator";
import { isMacroPaneKind, MACRO_INVERT_SUFFIX, MACRO_PANE_BY_FLAG, MACRO_PANE_BY_KIND, MACRO_PANE_SPECS, macroPaneLabel } from "../macro-hist-specs";

function dailyCloses(dates: string[], close: number | number[]): Candle[] {
  return dates.map((date, i) => ({ date, open: 0, high: 0, low: 0, close: Array.isArray(close) ? close[i]! : close }));
}

function isoDates(start: string, count: number): string[] {
  const out: string[] = [];
  const cursor = new Date(`${start}T00:00:00Z`);
  for (let i = 0; i < count; i += 1) {
    out.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return out;
}

describe("ks-expect-indicator: гистограмма и выравнивание (K1–K8)", () => {
  it("K1 прогрев SMA(200): индексы 0..198 — null, 199 — hist = 0 (не -0)", () => {
    const points = computeKsExpectHistogramDaily(dailyCloses(isoDates("2025-01-01", 205), -1.0));
    expect(points).toHaveLength(205);
    for (let i = 0; i < 199; i += 1) {
      expect(points[i]!.ma200).toBeNull();
      expect(points[i]!.hist).toBeNull();
      expect(points[i]!.strengthening).toBe(false);
    }
    expect(points[199]!.ma200).toBe(-1.0);
    expect(points[199]!.hist).toBe(0); // Object.is внутри toBe отбраковал бы -0
    expect(points[204]!.ma200).toBe(-1.0);
    expect(points[204]!.hist).toBe(0);
  });

  it("K2 период 3, close [-2,0,+2,+1]: hist +2.0 при ma200 = 0 (нет NaN/Infinity), затем 0.0", () => {
    const points = computeKsExpectHistogramDaily(
      dailyCloses(["2026-01-01", "2026-01-02", "2026-01-05", "2026-01-06"], [-2.0, 0.0, 2.0, 1.0]), 3);
    expect(points[0]!.hist).toBeNull();
    expect(points[1]!.hist).toBeNull();
    expect(points[2]!.ma200).toBe(0);
    expect(points[2]!.hist).toBe(2.0);
    expect(Number.isFinite(points[2]!.hist!)).toBe(true);
    expect(points[3]!.ma200).toBe(1.0);
    expect(points[3]!.hist).toBe(0.0);
  });

  it("K3 strengthening: [+,+,+,-,-,-] усиливаемость → [true,true,false,true,true,false]", () => {
    const hist: number[] = [0.5, 0.9, 0.4, -0.3, -0.8, -0.2];
    // SMA(2): hist[i] = (close[i] − close[i-1]) / 2 → близкие к накопленным приращениям.
    const closes = [0, 1, 2.8, 3.6, 3.0, 1.4, 1.0];
    const points = computeKsExpectHistogramDaily(
      closes.map((c, i) => ({ date: `2026-01-0${i + 1}`, open: 0, high: 0, low: 0, close: c })), 2);
    expect(points[0]!.hist).toBeNull(); // прогрев SMA(2)
    expect(points.slice(1).map((p) => p.strengthening)).toEqual([true, true, false, true, true, false]);
    points.slice(1).forEach((p, i) => expect(p.hist).toBeCloseTo(hist[i]!, 6));
  });

  it("K4 инвариант дат DataLayer (молодая акция): даты строго из assetCandles", () => {
    const assetDates = isoDates("2026-12-01", 5);
    const ksDaily = dailyCloses(isoDates("2025-01-01", 300), -0.5);
    const aligned = alignKsExpectHistogram(dailyCloses(assetDates, 95), computeKsExpectHistogramDaily(ksDaily), "D");
    expect(aligned).toHaveLength(5);
    expect(aligned.map((p) => p.date)).toEqual(assetDates);
  });

  it("K5 as-of для xauusd/btc.v: суббота подтягивает пятничный hist (diffDays = 1 ≤ 14)", () => {
    const ksDailyHist: KsExpectHistPoint[] = [{ date: "2026-12-18", value: -0.8, ma200: 0, hist: -0.8, strengthening: true }];
    const aligned = alignKsExpectHistogram(
      dailyCloses(["2026-12-19"], 2000), ksDailyHist, "D");
    expect(aligned[0]!.date).toBe("2026-12-19");
    expect(aligned[0]!.hist).toBe(-0.8);
    expect(aligned[0]!.value).toBe(-0.8);
  });

  it("K6 устаревший as-of (30 дн > 14): value/ma200/hist = null", () => {
    const ksDailyHist: KsExpectHistPoint[] = [{ date: "2026-11-01", value: 0.4, ma200: 0.1, hist: 0.3, strengthening: true }];
    const aligned = alignKsExpectHistogram(dailyCloses(["2026-12-01"], 100), ksDailyHist, "D");
    expect(aligned[0]!.value).toBeNull();
    expect(aligned[0]!.ma200).toBeNull();
    expect(aligned[0]!.hist).toBeNull();
  });

  it("K7 агрегация на W и M: последний дневной бар бакета переносится (−1.25)", () => {
    const days = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"];
    const ksDailyHist: KsExpectHistPoint[] = days.map((date, i) => ({
      date, value: i === 4 ? -1.25 : 0.1, ma200: 0, hist: i === 4 ? -1.25 : 0.1, strengthening: false,
    }));
    // W: бакет = понедельник 2026-12-14.
    const weekly = alignKsExpectHistogram(dailyCloses(["2026-12-14"], 100), ksDailyHist, "W");
    expect(weekly[0]!.date).toBe("2026-12-14");
    expect(weekly[0]!.hist).toBe(-1.25);
    // M: бакет = 2026-12-01, не пустой.
    const monthly = alignKsExpectHistogram(dailyCloses(["2026-12-01"], 100), ksDailyHist, "M");
    expect(monthly[0]!.date).toBe("2026-12-01");
    expect(monthly[0]!.hist).toBe(-1.25);
    expect(monthly[0]!.value).toBe(-1.25);
  });

  it("K8 пустые входы и NaN: без исключений и без NaN в выходе", () => {
    expect(computeKsExpectHistogramDaily([])).toEqual([]);
    const aligned = alignKsExpectHistogram([], [{ date: "2026-01-01", value: 0, ma200: 0, hist: 0, strengthening: false }], "D");
    expect(aligned).toEqual([]);
    expect(alignKsExpectHistogram(dailyCloses(["2026-01-02"], 5), [], "D")).toEqual([
      { date: "2026-01-02", value: null, ma200: null, hist: null, strengthening: false }]);
    const nanPoints = computeKsExpectHistogramDaily(
      dailyCloses(["2026-01-01", "2026-01-02", "2026-01-05", "2026-01-06"], [Number.NaN, 1, 2, 3]), 2);
    expect(nanPoints[0]!.value).toBeNull();
    expect(nanPoints[0]!.hist).toBeNull();
    for (const p of nanPoints) {
      expect(p.hist === null || Number.isFinite(p.hist)).toBe(true);
      expect(p.value === null || Number.isFinite(p.value)).toBe(true);
    }
  });

  it("K9 наследование strengthening на D: точные и carry-forward бары берут флаг из src", () => {
    // SMA(2) на close [0,1,2.8,3.6,3.0,1.4,1.0] → hist [_,0.5,0.9,0.4,-0.3,-0.8,-0.2],
    // флаги markStrength [_,true,true,false,true,true,false].
    const closes = [0, 1, 2.8, 3.6, 3.0, 1.4, 1.0];
    const dates = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-07", "2026-12-08", "2026-12-09"];
    const ksDailyHist = computeKsExpectHistogramDaily(
      closes.map((c, i) => ({ date: dates[i]!, open: 0, high: 0, low: 0, close: c })), 2);
    expect(ksDailyHist.slice(1).map((p) => p.strengthening)).toEqual([true, true, false, true, true, false]);
    // Бары asset с теми же датами + один carry-forward (2026-12-06 отстаёт от 2026-12-04 на 2 ≤ 14).
    const assetDates = ["2026-12-02", "2026-12-03", "2026-12-04", "2026-12-06", "2026-12-07", "2026-12-08"];
    const aligned = alignKsExpectHistogram(dailyCloses(assetDates, 100), ksDailyHist, "D");
    expect(aligned.map((p) => p.date)).toEqual(assetDates);
    aligned.map((p) => p.hist).forEach((h, i) =>
      expect(h).toBeCloseTo([0.5, 0.9, 0.4, 0.4, -0.3, -0.8][i]!, 6));
    // Не все false; carry-forward 2026-12-06 наследует флаг источника 2026-12-04 (false).
    expect(aligned.map((p) => p.strengthening)).toEqual([true, true, false, false, true, true]);
  });
});

describe("ks-expect-indicator: обобщение макро-панелей (K10–K11)", () => {
  it("K10 плато ступенчатой KEYRATE (IEEE 754): hist === 0 на 210 барах 16.0, ma200 в 1e-9 от 16.0", () => {
    // 20 баров 21.0 + 20 баров 7.5 + 210 баров 16.0, period = 200: индекс 239 и далее —
    // окно целиком из 16.0; остаток ±1e-15 должен отсекаться HIST_ZERO_EPS.
    const closes = [
      ...Array<number>(20).fill(21.0),
      ...Array<number>(20).fill(7.5),
      ...Array<number>(210).fill(16.0),
    ];
    const points = computeKsExpectHistogramDaily(dailyCloses(isoDates("2024-01-01", closes.length), closes), 200);
    const at249 = points[249]!;
    expect(Number.isFinite(at249.ma200)).toBe(true);
    expect(Math.abs(at249.ma200! - 16.0)).toBeLessThan(HIST_ZERO_EPS);
    expect(Object.is(at249.hist, 0)).toBe(true);
    const at219 = points[219]!; // окно ещё содержит 20 баров 7.5 → hist > 0
    expect(at219.hist).not.toBeNull();
    expect(Math.abs(at219.hist!) < HIST_ZERO_EPS).toBe(false);
    for (const p of points.slice(239)) expect(Object.is(p.hist, 0)).toBe(true);
  });

  it("K11 контракт реестра MACRO_PANE_SPECS: 3 записи, уникальные ключи, единицы и таблицы", () => {
    expect(MACRO_PANE_SPECS).toHaveLength(3);
    expect(new Set(MACRO_PANE_SPECS.map((s) => s.flag)).size).toBe(3);
    expect(new Set(MACRO_PANE_SPECS.map((s) => s.paneKind)).size).toBe(3);
    expect(new Set(MACRO_PANE_SPECS.map((s) => s.ticker)).size).toBe(3);
    const keyRate = MACRO_PANE_BY_FLAG.get("keyRate");
    expect(keyRate?.ticker).toBe("KEYRATE");
    expect(keyRate?.valueUnit).toBe("%");
    expect(keyRate?.histUnit).toBe("п.п.");
    expect(keyRate?.invertible).toBeFalsy();
    expect(MACRO_PANE_BY_FLAG.get("ksExpect")?.invertible).toBeFalsy();
    expect(MACRO_PANE_BY_FLAG.get("zcycSlope")?.invertible).toBe(true);
    for (const spec of MACRO_PANE_SPECS) {
      expect(spec.interpretation).toHaveLength(5);
      expect(MACRO_PANE_BY_KIND.get(spec.paneKind)?.flag).toBe(spec.flag);
      expect(isMacroPaneKind(spec.paneKind)).toBe(true);
    }
    expect(isMacroPaneKind("rsi")).toBe(false);
  });

  it("K12 инверсия zcycSlope (close → −close до SMA200): value/ma200/hist меняют знак согласованно", () => {
    // Базовый ряд (2Y−10Y-семантика): value = 0.8, SMA = −0.2 → hist = +1.0.
    const base = computeKsExpectHistogramDaily(dailyCloses(["2026-01-01", "2026-01-02"], [-1.2, 0.8]), 2);
    expect(base[1]!.value).toBe(0.8);
    expect(base[1]!.ma200).toBeCloseTo(-0.2, 12);
    expect(base[1]!.hist).toBeCloseTo(1.0, 12);
    // Инвертированный ряд (close → −close ДО вычисления SMA): value = −0.8, SMA = +0.2 → hist = −1.0.
    const inverted = computeKsExpectHistogramDaily(dailyCloses(["2026-01-01", "2026-01-02"], [1.2, -0.8]), 2);
    expect(inverted[1]!.value).toBe(-0.8);
    expect(inverted[1]!.ma200).toBeCloseTo(0.2, 12);
    expect(inverted[1]!.hist).toBeCloseTo(-1.0, 12);
    // Согласованность знака по всем трём полям (инверсия = точное отражение, до SMA200).
    expect(inverted[1]!.value).toBe(-base[1]!.value!);
    expect(inverted[1]!.ma200).toBeCloseTo(-base[1]!.ma200!, 15);
    expect(inverted[1]!.hist).toBeCloseTo(-base[1]!.hist!, 12);
  });

  it("K13 маркер инверсии: суффикс « (инв.)» только при включённом флаге", () => {
    const label = "Наклон КБД 10Y−2Y (к MA200)";
    expect(macroPaneLabel(label, false)).toBe(label);
    expect(macroPaneLabel(label, true)).toBe(`${label}${MACRO_INVERT_SUFFIX}`);
    expect(MACRO_INVERT_SUFFIX).toBe(" (инв.)");
  });
});
