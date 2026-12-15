import { describe, expect, it } from "vitest";
import {
  alignCbrToMarketDates,
  assembleHistoryMatrix,
  buildPresetFallback,
  type HistoryMatrix,
} from "../history-matrix";
import type { HistoryRow } from "../market-history";
import { STORED_SERIES_IDS } from "../market-history";

const MS_PER_DAY = 86_400_000;

function weekdaysBack(count: number, endIso: string): string[] {
  const dates: string[] = [];
  let time = Date.parse(`${endIso}T00:00:00Z`);
  while (dates.length < count) {
    const weekday = new Date(time).getUTCDay();
    if (weekday !== 0 && weekday !== 6) dates.push(new Date(time).toISOString().slice(0, 10));
    time -= MS_PER_DAY;
  }
  return dates.reverse();
}

const TODAY = "2026-12-03";
const DATES = weekdaysBack(70, TODAY);

const ISS_SOURCES: Record<string, string> = {
  money_market: "moex_iss:RUSFARIND",
  ofz_pd_ladder: "moex_iss:RUGBITR3Y",
  corporate_bonds: "moex_iss:RUCBTRAA3YNS",
  index_equities: "moex_iss:MCFTR",
  replacement_bonds: "moex_iss:RURPLTR",
  gold: "cbr:gold",
};

function rowsFor(
  dates: string[],
  skipSeries?: string,
  options: { cbrGoldShiftDays?: number } = {},
): HistoryRow[] {
  const rows: HistoryRow[] = [];
  const shift = options.cbrGoldShiftDays ?? 0;
  for (const id of STORED_SERIES_IDS) {
    if (id === skipSeries) continue;
    dates.forEach((date, index) => {
      const tradeDate = shift > 0 && id === "gold"
        ? new Date(Date.parse(`${date}T00:00:00Z`) + shift * MS_PER_DAY).toISOString().slice(0, 10)
        : date;
      rows.push({
        series_id: id,
        trade_date: tradeDate,
        close: 100 + index,
        source: ISS_SOURCES[id] ?? `moex_iss:${id}`,
      });
    });
  }
  return rows;
}

const fallback = (): HistoryMatrix => buildPresetFallback();

describe("history-matrix: degradation", () => {
  it("serves the preset snapshot when the table is empty", () => {
    const matrix = assembleHistoryMatrix([], fallback(), { today: TODAY });
    expect(matrix.source).toBe("snapshot_fallback");
    expect(matrix.stale).toBe(true);
    expect(matrix.staleReason).toBe("empty_table");
    expect(matrix.returns.money_market.length).toBeGreaterThan(0);
    expect(matrix.asOfDate).toBeTruthy();
  });

  it("marks sqlite data stale when the upstream refresh failed, never dropping it", () => {
    const matrix = assembleHistoryMatrix(rowsFor(DATES), fallback(), {
      today: TODAY,
      upstreamError: "MOEX 502",
    });
    expect(matrix.source).toBe("sqlite");
    expect(matrix.stale).toBe(true);
    expect(matrix.staleReason).toBe("upstream_unavailable");
    expect(matrix.returns.index_equities.length).toBeGreaterThan(60);
  });

  it("is fresh when the last common date is recent", () => {
    const matrix = assembleHistoryMatrix(rowsFor(DATES), fallback(), { today: TODAY });
    expect(matrix.source).toBe("sqlite");
    expect(matrix.stale).toBe(false);
    expect(matrix.staleReason).toBeUndefined();
  });

  it("marks old data when the last common date is older than five trading days", () => {
    const oldDates = weekdaysBack(70, "2026-11-20");
    const matrix = assembleHistoryMatrix(rowsFor(oldDates), fallback(), { today: TODAY });
    expect(matrix.source).toBe("sqlite");
    expect(matrix.stale).toBe(true);
    expect(matrix.staleReason).toBe("old_data");
  });

  it("falls back when one series is missing entirely", () => {
    const matrix = assembleHistoryMatrix(rowsFor(DATES, "gold"), fallback(), { today: TODAY });
    expect(matrix.source).toBe("snapshot_fallback");
  });
});

describe("history-matrix: alignment and returns", () => {
  it("inner-joins dates and computes close-to-close returns", () => {
    const skipDate = DATES[10]!;
    const rows = rowsFor(DATES)
      .filter((row) => !(row.series_id === "gold" && row.trade_date === skipDate));
    const matrix = assembleHistoryMatrix(rows, fallback(), { today: TODAY });
    expect(matrix.source).toBe("sqlite");
    // §3.1: пропуск gold-публикации мостится следующей (≤ 7 дн.), дата не выпадает.
    expect(matrix.dates).toContain(skipDate);
    expect(matrix.returns.money_market.length).toBe(68);
    // closes grow by exactly 1 per observed date, so every return is close-to-close positive
    for (const value of matrix.returns.money_market) expect(value).toBeGreaterThan(0);
    expect(matrix.returns.bank_deposits).toEqual(matrix.returns.money_market);
  });

  it("limits the tail to the requested number of returns", () => {
    const matrix = assembleHistoryMatrix(rowsFor(DATES), fallback(), { today: TODAY, days: 60 });
    expect(matrix.returns.money_market.length).toBe(60);
    expect(matrix.dates.length).toBe(60);
  });

  it("gold публикуется «на завтра»: gold return[t] = moex return[t+1] (лаг 1 день)", () => {
    const matrix = assembleHistoryMatrix(rowsFor(DATES), fallback(), { today: TODAY });
    expect(matrix.returns.gold).toHaveLength(matrix.returns.money_market.length);
    // Последняя пара без «завтрашней» публикации не сравнивается.
    for (let i = 0; i < matrix.returns.gold.length - 1; i += 1) {
      expect(matrix.returns.gold[i]).toBeCloseTo(matrix.returns.money_market[i + 1]!, 12);
    }
  });
});

describe("§3.1: 1-дневный лаг публикации ЦБ", () => {
  it("MOEX Пн–Пт + ЦБ на Вт–Сб: доходность gold дня t = close_cbr(t+1)/close_cbr(t) − 1", () => {
    // MOEX торги 02–06.03.2026 (Пн–Пт), ЦБ публикует 03–07.03 (Вт–Сб).
    const moexDates = ["2026-03-02", "2026-03-03", "2026-03-04", "2026-03-05", "2026-03-06"];
    const rows: HistoryRow[] = [];
    for (const id of STORED_SERIES_IDS) {
      moexDates.forEach((date, index) => {
        if (id === "gold") return;
        rows.push({
          series_id: id, trade_date: date, close: 100 + index,
          source: ISS_SOURCES[id] ?? `moex_iss:${id}`,
        });
      });
    }
    const cbrDates = ["2026-03-03", "2026-03-04", "2026-03-05", "2026-03-06", "2026-03-07"];
    cbrDates.forEach((date, index) => {
      rows.push({ series_id: "gold", trade_date: date, close: 200 + index, source: "cbr:gold" });
    });
    const matrix = assembleHistoryMatrix(rows, fallback(), { today: "2026-03-10", minCommonDays: 1 });
    expect(matrix.source).toBe("sqlite");
    // День 03-03: gold = 201/200 − 1 = 0.005 (публикация 03-04 поверх 03-03), а не 200/... старой пары.
    const i = matrix.dates.indexOf("2026-03-03");
    expect(i).toBeGreaterThanOrEqual(0);
    expect(matrix.returns.gold[i]).toBeCloseTo(201 / 200 - 1, 12);
    // День 03-04: 202/201 − 1.
    const j = matrix.dates.indexOf("2026-03-04");
    expect(matrix.returns.gold[j]).toBeCloseTo(202 / 201 - 1, 12);
    // Индексное совпадение с MOEX-доходностью того же дня, не со сдвинутой.
    expect(matrix.returns.money_market[j]).toBeCloseTo(102 / 101 - 1, 12);
  });

  it("пятничному закрытию сопоставляется субботняя дата ЦБ (≤ 7 дн.); пропуск > 7 дн. исключает день", () => {
    const moexDates = ["2026-03-02", "2026-03-03", "2026-03-04", "2026-03-05", "2026-03-06"];
    const rows: HistoryRow[] = [];
    for (const id of STORED_SERIES_IDS) {
      moexDates.forEach((date, index) => {
        if (id === "gold") return;
        rows.push({
          series_id: id, trade_date: date, close: 100 + index,
          source: ISS_SOURCES[id] ?? `moex_iss:${id}`,
        });
      });
    }
    // Публикации только Вт 03-03 и Суб 03-07: для Пн 03-02 лаг 1 дн., для Вт–Пт — суббота.
    rows.push({ series_id: "gold", trade_date: "2026-03-03", close: 200, source: "cbr:gold" });
    rows.push({ series_id: "gold", trade_date: "2026-03-07", close: 300, source: "cbr:gold" });
    const matrix = assembleHistoryMatrix(rows, fallback(), { today: "2026-03-10", minCommonDays: 1 });
    expect(matrix.source).toBe("sqlite");
    // По правилу «первая d > t»: 03-02 → 03-03 (лаг 1), 03-03…03-06 → 03-07 (лаг 1–4).
    // matrix.dates — close-to-close без базового 03-02; вся неделя 03-03…03-06 на месте.
    expect(matrix.dates).toEqual(["2026-03-03", "2026-03-04", "2026-03-05", "2026-03-06"]);
    // Скачок 300/200 попадает на 03-03 (пара публикаций 03-03 → 03-07), дни 03-04…03-06 = 0.
    expect(matrix.returns.gold[0]).toBeCloseTo(300 / 200 - 1, 12);
    for (let i = 1; i < matrix.returns.gold.length; i += 1) {
      expect(matrix.returns.gold[i]).toBe(0);
    }
  });

  it("пропуск публикации > 7 дн. исключает дни без пары", () => {
    // MOEX Пн 02.03 … Пн 09.03; публикации Вт 03.03 и Пн 16.03:
    // 03-03…03-06 → 03-16 (лаг 10–13 > 7) исключены; 03-09 → 03-16 (лаг 7) остаётся.
    const moexDates = ["2026-03-02", "2026-03-03", "2026-03-04", "2026-03-05", "2026-03-06", "2026-03-09"];
    const rows: HistoryRow[] = [];
    for (const id of STORED_SERIES_IDS) {
      if (id === "gold") continue;
      moexDates.forEach((date, index) => {
        rows.push({
          series_id: id, trade_date: date, close: 100 + index,
          source: ISS_SOURCES[id] ?? `moex_iss:${id}`,
        });
      });
    }
    rows.push({ series_id: "gold", trade_date: "2026-03-03", close: 200, source: "cbr:gold" });
    rows.push({ series_id: "gold", trade_date: "2026-03-16", close: 300, source: "cbr:gold" });
    const matrix = assembleHistoryMatrix(rows, fallback(), { today: "2026-03-16", minCommonDays: 1 });
    expect(matrix.source).toBe("sqlite");
    // Базовый 03-02 не виден в close-to-close dates; 03-09 (лаг 7) остался.
    expect(matrix.dates).toEqual(["2026-03-09"]);
    expect(matrix.dates).not.toContain("2026-03-03");
    expect(matrix.dates).not.toContain("2026-03-06");
  });

  it("не-CBR источник (moex_iss:RURPLTR) не сдвигается", () => {
    const moexDates = ["2026-03-02", "2026-03-03", "2026-03-04", "2026-03-05", "2026-03-06"];
    const rows: HistoryRow[] = [];
    for (const id of STORED_SERIES_IDS) {
      if (id === "replacement_bonds") continue;
      moexDates.forEach((date, index) => {
        rows.push({
          series_id: id, trade_date: date, close: 100 + index,
          source: ISS_SOURCES[id] ?? `moex_iss:${id}`,
        });
      });
    }
    // RURPLTR: точные даты MOEX — источникqualified, лаг не применяется.
    moexDates.forEach((date, index) => {
      rows.push({
        series_id: "replacement_bonds", trade_date: date,
        close: 300 + index, source: "moex_iss:RURPLTR",
      });
    });
    // Отсутствие gold-строк сделало бы матрицу несобираемой — gold как CBR с лагом 1.
    const cbrDates = ["2026-03-03", "2026-03-04", "2026-03-05", "2026-03-06", "2026-03-07"];
    cbrDates.forEach((date, index) => {
      rows.push({ series_id: "gold", trade_date: date, close: 200 + index, source: "cbr:gold" });
    });
    const matrix = assembleHistoryMatrix(rows, fallback(), { today: "2026-03-10", minCommonDays: 1 });
    const i = matrix.dates.indexOf("2026-03-03");
    expect(matrix.returns.replacement_bonds[i]).toBeCloseTo(301 / 300 - 1, 12);
  });
});

describe("§3.1: alignCbrToMarketDates — краевые случаи", () => {
  it("пустые CBR-даты дают пустой результат", () => {
    const result = alignCbrToMarketDates(["2026-03-02"], [], new Map());
    expect(result.dates).toEqual([]);
  });

  it("CBR-дата ровно на t (не > t) пропускается курсором", () => {
    const closes = new Map([["2026-03-03", 200]]);
    const result = alignCbrToMarketDates(["2026-03-02", "2026-03-03"], ["2026-03-03"], closes);
    // 03-02 → 03-03 (лаг 1), 03-03 → нет публикации позже.
    expect(result.dates).toEqual(["2026-03-02"]);
    expect(result.values.get("2026-03-02")).toBe(200);
  });
});
