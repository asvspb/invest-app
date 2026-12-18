/**
 * @fileoverview Pure MOEX ISS parsers for BPIF monitoring: iNAV map, board
 * history slices, benchmark history points and benchmark summaries.
 */

import { cell, num, readIssTable, txt } from "./screener-parse";
import {
  BPIF_UI_TEXT,
  computeBpifReturn,
  type BpifBenchmarkId,
  type BpifBenchmarkSummary,
  type InavQuote,
} from "../src/shared/screener-bpif";

const ANCHOR_MAX_LAG_DAYS = 14;
const MS_PER_DAY = 86_400_000;
const INAV_RE = /\biNAV\b/i;

export interface SeriesPoint {
  date: string;
  close: number;
}

export function isoMinusDays(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) - days * MS_PER_DAY).toISOString().slice(0, 10);
}

function firstPositive(...values: Array<number | null>): number | null {
  for (const value of values) if (value !== null && value > 0) return value;
  return null;
}

/** Разбор markets/index: iNAV-строки обоих форматов («iNAV …» и «… iNAV руб»). */
export function parseInavFromIss(raw: unknown): Map<string, InavQuote> {
  const out = new Map<string, InavQuote>();
  const secTbl = readIssTable(raw, "securities");
  const mdTbl = readIssTable(raw, "marketdata");
  if (!secTbl || !mdTbl) return out;
  const mdById = new Map<string, unknown[]>();
  for (const row of mdTbl.rows) {
    const id = txt(cell(row, mdTbl.columns, "SECID"));
    if (id) mdById.set(id, row);
  }
  for (const row of secTbl.rows) {
    const secid = txt(cell(row, secTbl.columns, "SECID"));
    const shortName = txt(cell(row, secTbl.columns, "SHORTNAME")) ?? "";
    if (!secid || !INAV_RE.test(shortName)) continue;
    const md = mdById.get(secid) ?? [];
    const current = num(cell(md, mdTbl.columns, "CURRENTVALUE"));
    const last = num(cell(md, mdTbl.columns, "LASTVALUE"));
    const value = current !== null && current > 0 ? current : last;
    if (value === null || !(value > 0)) continue;
    out.set(secid, { value, currencyId: txt(cell(row, secTbl.columns, "CURRENCYID")) ?? "RUB" });
  }
  return out;
}

/** Разбор исторического среза доски: SECID → первое положительное CLOSE/LEGAL/WAP. */
export function parseBoardHistoryMap(raw: unknown, allowed?: ReadonlySet<string>): Map<string, number> {
  const map = new Map<string, number>();
  const tbl = readIssTable(raw, "history");
  if (!tbl) return map;
  for (const row of tbl.rows) {
    const secid = txt(cell(row, tbl.columns, "SECID"));
    if (!secid || (allowed !== undefined && !allowed.has(secid))) continue;
    const price = firstPositive(
      num(cell(row, tbl.columns, "CLOSE")),
      num(cell(row, tbl.columns, "LEGALCLOSEPRICE")),
      num(cell(row, tbl.columns, "WAPRICE")),
    );
    if (price !== null) map.set(secid, price);
  }
  return map;
}

export function readCursorTotal(raw: unknown): number {
  const tbl = readIssTable(raw, "history.cursor");
  const row = tbl?.rows[0];
  if (!tbl || !row) return 0;
  return num(cell(row, tbl.columns, "TOTAL")) ?? 0;
}

export function parseIssHistoryPoints(raw: unknown): SeriesPoint[] {
  const out: SeriesPoint[] = [];
  const tbl = readIssTable(raw, "history");
  if (!tbl) return out;
  for (const row of tbl.rows) {
    const date = txt(cell(row, tbl.columns, "TRADEDATE"));
    const close = firstPositive(
      num(cell(row, tbl.columns, "CLOSE")),
      num(cell(row, tbl.columns, "LEGALCLOSEPRICE")),
      num(cell(row, tbl.columns, "WAPRICE")),
    );
    if (date && close !== null) out.push({ date, close });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** Сводка бенчмарка: последняя EOD-точка к ближайшей <= якорной дате (лаг <= 14 дн.). */
export function summarizeBenchmark(
  id: BpifBenchmarkId,
  points: SeriesPoint[],
  anchors: { d1m: string; d3m: string; d1y: string },
): BpifBenchmarkSummary {
  const label = BPIF_UI_TEXT.BENCHMARK_LABEL[id];
  const end = points[points.length - 1];
  if (!end) {
    return { id, label, return1mPct: null, return3mPct: null, return1yPct: null, asOfDate: null };
  }
  const pick = (anchorDate: string): number | null => {
    let anchor: SeriesPoint | null = null;
    for (const point of points) if (point.date <= anchorDate) anchor = point;
    if (!anchor) return null;
    const lagDays = (Date.parse(`${anchorDate}T00:00:00Z`) - Date.parse(`${anchor.date}T00:00:00Z`)) / MS_PER_DAY;
    if (lagDays > ANCHOR_MAX_LAG_DAYS) return null;
    return computeBpifReturn(end.close, anchor.close);
  };
  return {
    id, label,
    return1mPct: pick(anchors.d1m),
    return3mPct: pick(anchors.d3m),
    return1yPct: pick(anchors.d1y),
    asOfDate: end.date,
  };
}
