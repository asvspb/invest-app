import { describe, expect, it } from "vitest";
import {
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

function rowsFor(dates: string[], skipSeries?: string): HistoryRow[] {
  const rows: HistoryRow[] = [];
  for (const id of STORED_SERIES_IDS) {
    if (id === skipSeries) continue;
    dates.forEach((date, index) => {
      rows.push({ series_id: id, trade_date: date, close: 100 + index });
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
    expect(matrix.dates).not.toContain(skipDate);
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
});
