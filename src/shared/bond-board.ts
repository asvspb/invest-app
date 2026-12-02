/**
 * @fileoverview Pure parser/filter for MOEX ISS bond board listings (TQOB/TQCB).
 * No fetch: the server calls it, Vitest covers it.
 */

import { addMonthsIso, parseIsoDate } from "./bond-dates";

export type LadderRiskFilter = "ofz" | "ofz_corp";
export type LadderSortBy = "date" | "yield";

export interface BondBoardCandidate {
  secid: string;
  isin: string | null;
  shortName: string;
  boardId: "TQOB" | "TQCB";
  matDate: string;
  faceValue: number;
  pricePercent: number;
  accruedInt: number;
  lotSize: number;
  listLevel: number;
  yieldPercent: number;
  valToday: number;
  offerDate: string | null;
}

export interface BondBoardResponse {
  items: BondBoardCandidate[];
  stale: boolean;
}

export interface SelectLadderParams {
  candidates: BondBoardCandidate[];
  startDate: string;
  rungCount: number;
  stepMonths: number;
  toleranceDays: number;
  /** Explicit target dates (sorted, deduped); takes precedence over start + step. */
  targetDates?: string[];
  sortBy?: LadderSortBy;
  excludeSecids?: string[];
  excludeIsins?: string[];
}

export interface LadderSelectedRung {
  index: number;
  targetDate: string;
  candidate: BondBoardCandidate;
}

export interface LadderSelection {
  selected: LadderSelectedRung[];
  unfilled: Array<{ targetDate: string; reason: string }>;
}

const DAY_MS = 86_400_000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const FIXED_COUPON = "Облигация с фиксированным (известным) купоном";
const RUB_FACE = new Set(["SUR", "RUB"]);

interface IssTable {
  columns: string[];
  rows: unknown[][];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readTable(raw: unknown, section: string): IssTable | null {
  if (!isRecord(raw) || !isRecord(raw[section])) return null;
  const table = raw[section];
  if (!Array.isArray(table.columns) || !Array.isArray(table.data)) return null;
  const columns = table.columns.filter((c): c is string => typeof c === "string");
  const rows = table.data.filter((row): row is unknown[] => Array.isArray(row));
  return { columns, rows };
}

function cell(row: unknown[], columns: string[], name: string): unknown {
  const index = columns.indexOf(name);
  return index >= 0 && index < row.length ? row[index] : null;
}

function toNumber(value: unknown): number | null {
  const num = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(num) ? num : null;
}

function toText(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function toIsoDate(value: unknown): string | null {
  const text = toText(value);
  return text !== null && ISO_DATE.test(text) && !text.startsWith("0000") ? text : null;
}

function nearestOffer(row: unknown[], columns: string[]): string | null {
  const dates = ["OFFERDATE", "PUTOPTIONDATE", "CALLOPTIONDATE"]
    .map((name) => toIsoDate(cell(row, columns, name)))
    .filter((date): date is string => date !== null);
  return dates.sort()[0] ?? null;
}

function pickPrice(row: unknown[], columns: string[]): number | null {
  for (const name of ["PREVPRICE", "PREVWAPRICE"]) {
    const value = toNumber(cell(row, columns, name));
    if (value !== null && value > 0) return value;
  }
  return null;
}

/**
 * Keep only RUB fixed-known bonds with a future maturity, positive yield,
 * enough liquidity, acceptable list level and no offer inside the holding period.
 */
export function parseBondBoard(
  raw: unknown,
  boardId: "TQOB" | "TQCB",
  today: string,
  minLiquidity: number,
  maxListLevel: number,
): BondBoardCandidate[] {
  const securities = readTable(raw, "securities");
  const market = readTable(raw, "marketdata");
  if (!securities || !market) return [];

  const items: BondBoardCandidate[] = [];
  const count = Math.min(securities.rows.length, market.rows.length);
  for (let i = 0; i < count; i += 1) {
    const sec = securities.rows[i] ?? [];
    const md = market.rows[i] ?? [];

    if (!RUB_FACE.has(String(cell(sec, securities.columns, "FACEUNIT") ?? ""))) continue;
    if (cell(sec, securities.columns, "BONDTYPE") !== FIXED_COUPON) continue;

    const matDate = toIsoDate(cell(sec, securities.columns, "MATDATE"));
    if (matDate === null || matDate <= today) continue;

    const yieldPercent = toNumber(cell(md, market.columns, "YIELD"));
    if (yieldPercent === null || yieldPercent <= 0) continue;

    const priceFromMarket = toNumber(cell(md, market.columns, "LAST"))
      ?? toNumber(cell(md, market.columns, "MARKETPRICE"));
    const pricePercent = priceFromMarket !== null && priceFromMarket > 0
      ? priceFromMarket
      : pickPrice(sec, securities.columns);
    if (pricePercent === null || pricePercent <= 0) continue;

    const valToday = toNumber(cell(md, market.columns, "VALTODAY")) ?? 0;
    if (valToday < minLiquidity) continue;

    const listLevel = toNumber(cell(sec, securities.columns, "LISTLEVEL"));
    if (listLevel === null || listLevel > maxListLevel) continue;

    const offerDate = nearestOffer(sec, securities.columns);
    if (offerDate !== null && offerDate > today && offerDate <= matDate) continue;

    const secid = toText(cell(sec, securities.columns, "SECID"));
    if (secid === null) continue;

    items.push({
      secid,
      isin: toText(cell(sec, securities.columns, "ISIN")),
      shortName: toText(cell(sec, securities.columns, "SHORTNAME")) ?? secid,
      boardId,
      matDate,
      faceValue: toNumber(cell(sec, securities.columns, "FACEVALUE")) ?? 0,
      pricePercent,
      accruedInt: toNumber(cell(sec, securities.columns, "ACCRUEDINT")) ?? 0,
      lotSize: Math.max(1, toNumber(cell(sec, securities.columns, "LOTSIZE")) ?? 1),
      listLevel,
      yieldPercent,
      valToday,
      offerDate,
    });
  }
  return items;
}

function dayDistance(a: string, b: string): number | null {
  const aMs = parseIsoDate(a);
  const bMs = parseIsoDate(b);
  return aMs === null || bMs === null ? null : Math.abs(aMs - bMs) / DAY_MS;
}

/** One candidate per target date, nearest maturity first, then yield and liquidity. */
export function selectLadderCandidates(params: SelectLadderParams): LadderSelection {
  const { candidates, startDate, stepMonths, toleranceDays, sortBy = "date" } = params;
  const excluded = new Set(params.excludeSecids ?? []);
  const excludedIsins = new Set(params.excludeIsins ?? []);
  const usedSecids = new Set<string>();
  const usedIsins = new Set<string>();
  const selected: LadderSelectedRung[] = [];
  const unfilled: Array<{ targetDate: string; reason: string }> = [];

  const targets = params.targetDates !== undefined
    ? [...new Set(params.targetDates)].sort()
    : Array.from(
        { length: params.rungCount },
        (_, i) => addMonthsIso(startDate, (i + 1) * stepMonths),
      );

  for (let i = 0; i < targets.length; i += 1) {
    const targetDate = targets[i] ?? "";
    const eligible = candidates
      .filter((candidate) => {
        if (excluded.has(candidate.secid) || usedSecids.has(candidate.secid)) return false;
        if (candidate.isin !== null && excludedIsins.has(candidate.isin)) return false;
        if (candidate.isin !== null && usedIsins.has(candidate.isin)) return false;
        const distance = dayDistance(candidate.matDate, targetDate);
        return distance !== null && distance <= toleranceDays;
      })
      .sort((a, b) => compareCandidates(a, b, targetDate, sortBy));

    const chosen = eligible[0];
    if (!chosen) {
      unfilled.push({
        targetDate,
        reason: `Нет бумаг в окне ±${toleranceDays} дней`,
      });
      continue;
    }

    usedSecids.add(chosen.secid);
    if (chosen.isin !== null) usedIsins.add(chosen.isin);
    selected.push({ index: i + 1, targetDate, candidate: chosen });
  }

  return { selected, unfilled };
}

function compareCandidates(
  a: BondBoardCandidate,
  b: BondBoardCandidate,
  targetDate: string,
  sortBy: LadderSortBy,
): number {
  const da = dayDistance(a.matDate, targetDate) ?? Number.POSITIVE_INFINITY;
  const db = dayDistance(b.matDate, targetDate) ?? Number.POSITIVE_INFINITY;

  if (sortBy === "yield") {
    if (a.yieldPercent !== b.yieldPercent) return b.yieldPercent - a.yieldPercent;
    if (da !== db) return da - db;
  } else {
    if (da !== db) return da - db;
    if (a.yieldPercent !== b.yieldPercent) return b.yieldPercent - a.yieldPercent;
  }
  if (a.valToday !== b.valToday) return b.valToday - a.valToday;
  return a.secid.localeCompare(b.secid);
}
