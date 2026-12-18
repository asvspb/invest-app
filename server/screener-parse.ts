/**
 * @fileoverview Pure MOEX ISS JSON parsers and board-merge helpers for the screener.
 */

import { isRecord } from "./http";
import type { RawBondCandidate, RawFundCandidate, RawGoldSpot } from "../src/shared/screener-types";

const DAYS_PER_YEAR = 365;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface IssTable {
  columns: string[];
  rows: unknown[][];
}

export function readIssTable(raw: unknown, section: string): IssTable | null {
  if (!isRecord(raw) || !isRecord(raw[section])) return null;
  const tbl = raw[section];
  if (!Array.isArray(tbl.columns) || !Array.isArray(tbl.data)) return null;
  return {
    columns: tbl.columns.filter((c): c is string => typeof c === "string"),
    rows: tbl.data.filter((r): r is unknown[] => Array.isArray(r)),
  };
}

export function cell(row: unknown[], cols: string[], name: string): unknown {
  const idx = cols.indexOf(name);
  return idx >= 0 && idx < row.length ? row[idx] : null;
}

export const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

export const txt = (v: unknown): string | null =>
  typeof v === "string" && v.trim() !== "" ? v.trim() : null;

export const iso = (v: unknown): string | null => {
  const s = txt(v);
  return s !== null && ISO_DATE.test(s) && !s.startsWith("0000") ? s : null;
};

export function pickVolumeRub(
  md: unknown[],
  mdCols: string[],
  fxRate = 1,
  isFxBoard = false,
): number {
  const valRur = num(cell(md, mdCols, "VALTODAY_RUR"));
  if (valRur !== null && valRur > 0) return valRur;
  const val = num(cell(md, mdCols, "VALTODAY"));
  if (val !== null && val > 0) return isFxBoard ? val * fxRate : val;
  return 0;
}

function indexMarketRows(mdTbl: IssTable): Map<string, unknown[]> {
  const map = new Map<string, unknown[]>();
  for (const r of mdTbl.rows) {
    const id = txt(cell(r, mdTbl.columns, "SECID"));
    if (id) map.set(id, r);
  }
  return map;
}

function isBoardClosed(items: ReadonlyArray<{ dailyVolumeRub: number; bid: number | null; ask: number | null }>): boolean {
  if (items.length === 0) return false;
  return items.every((x) => x.dailyVolumeRub === 0 && x.bid === null && x.ask === null);
}

export function parseBondsFromIss(
  raw: unknown,
  boardId: string,
  fxRates: Record<string, number> = {},
): RawBondCandidate[] {
  const secTbl = readIssTable(raw, "securities");
  const mdTbl = readIssTable(raw, "marketdata");
  if (!secTbl || !mdTbl) return [];
  const mdBySecid = indexMarketRows(mdTbl);
  const isFxBoard = boardId === "TQOY";

  const out: RawBondCandidate[] = [];
  for (const sec of secTbl.rows) {
    const secid = txt(cell(sec, secTbl.columns, "SECID"));
    if (!secid) continue;
    const md = mdBySecid.get(secid) ?? [];
    const faceUnit = txt(cell(sec, secTbl.columns, "FACEUNIT")) ?? "SUR";
    const fxRate = fxRates[faceUnit] ?? (faceUnit === "CNY" ? 13.8 : 100);
    const pricePercent = num(cell(md, mdTbl.columns, "LAST"))
      ?? num(cell(md, mdTbl.columns, "MARKETPRICE"))
      ?? num(cell(sec, secTbl.columns, "PREVPRICE"))
      ?? num(cell(sec, secTbl.columns, "PREVWAPRICE"))
      ?? 0;
    const yieldPercent = num(cell(md, mdTbl.columns, "YIELD"))
      ?? num(cell(md, mdTbl.columns, "YIELDATPREVWAPRICE"))
      ?? num(cell(sec, secTbl.columns, "YIELDATPREVWAPRICE"))
      ?? 0;
    const durDays = num(cell(md, mdTbl.columns, "DURATION"))
      ?? num(cell(sec, secTbl.columns, "DURATION"));
    const callOfferDate = iso(cell(sec, secTbl.columns, "CALLOPTIONDATE"));
    const putOfferDate = iso(cell(sec, secTbl.columns, "PUTOPTIONDATE"));
    const offerDate = ["OFFERDATE", "PUTOPTIONDATE", "CALLOPTIONDATE"]
      .map((k) => iso(cell(sec, secTbl.columns, k)))
      .filter((d): d is string => d !== null)
      .sort()[0] ?? null;
    const lastTradeDate = iso(cell(sec, secTbl.columns, "PREVDATE"))
      ?? iso(cell(md, mdTbl.columns, "LASTBTRADE"));
    const faceValueIss = num(cell(sec, secTbl.columns, "FACEVALUE")) ?? 1000;
    const couponValueRub = num(cell(sec, secTbl.columns, "COUPONVALUE"));
    const couponPeriodDays = num(cell(sec, secTbl.columns, "COUPONPERIOD"));
    // Ставка: готовый COUPONPERCENT ISS, иначе расчёт выплата × (365/период) / номинал.
    const couponRatePercent = num(cell(sec, secTbl.columns, "COUPONPERCENT"))
      ?? (couponValueRub !== null && couponPeriodDays !== null && couponPeriodDays > 0 && faceValueIss > 0
        ? Number((couponValueRub * (365 / couponPeriodDays) / faceValueIss * 100).toFixed(2))
        : null);

    out.push({
      secid,
      isin: txt(cell(sec, secTbl.columns, "ISIN")),
      shortName: txt(cell(sec, secTbl.columns, "SHORTNAME")) ?? secid,
      boardId,
      bondType: txt(cell(sec, secTbl.columns, "BONDTYPE")),
      faceUnit,
      faceValue: faceValueIss,
      pricePercent,
      lotSize: num(cell(sec, secTbl.columns, "LOTSIZE")) ?? 1,
      listLevel: num(cell(sec, secTbl.columns, "LISTLEVEL")) ?? 3,
      matDate: iso(cell(sec, secTbl.columns, "MATDATE")),
      offerDate,
      callOfferDate,
      putOfferDate,
      lastTradeDate,
      couponValueRub,
      couponPeriodDays,
      couponRatePercent,
      nextCouponDate: iso(cell(sec, secTbl.columns, "NEXTCOUPON")),
      nkdRub: num(cell(sec, secTbl.columns, "ACCRUEDINT")),
      yieldPercent,
      durationYears: durDays !== null && durDays > 0 ? Number((durDays / DAYS_PER_YEAR).toFixed(2)) : null,
      dailyVolumeRub: pickVolumeRub(md, mdTbl.columns, fxRate, isFxBoard),
      bid: num(cell(md, mdTbl.columns, "BID")),
      ask: num(cell(md, mdTbl.columns, "OFFER")),
    });
  }
  const closed = isBoardClosed(out);
  return closed ? out.map((item) => ({ ...item, marketClosed: true })) : out;
}

export function mergeBondBoardsBySecid(
  primary: RawBondCandidate[],
  secondary: RawBondCandidate[],
): RawBondCandidate[] {
  const bySecid = new Map<string, RawBondCandidate>();
  for (const row of [...primary, ...secondary]) {
    const prev = bySecid.get(row.secid);
    if (!prev || row.dailyVolumeRub > prev.dailyVolumeRub) {
      bySecid.set(row.secid, row);
    }
  }
  return Array.from(bySecid.values());
}

export function parseFundsFromIss(raw: unknown, sectype?: string): RawFundCandidate[] {
  const secTbl = readIssTable(raw, "securities");
  const mdTbl = readIssTable(raw, "marketdata");
  if (!secTbl || !mdTbl) return [];
  const mdBySecid = indexMarketRows(mdTbl);
  const out: RawFundCandidate[] = [];
  for (const sec of secTbl.rows) {
    const secid = txt(cell(sec, secTbl.columns, "SECID"));
    if (!secid) continue;
    if (sectype !== undefined && txt(cell(sec, secTbl.columns, "SECTYPE")) !== sectype) continue;
    const md = mdBySecid.get(secid) ?? [];
    const prevPriceRub = num(cell(sec, secTbl.columns, "PREVPRICE"));
    const priceRub = num(cell(md, mdTbl.columns, "LAST"))
      ?? num(cell(md, mdTbl.columns, "MARKETPRICE"))
      ?? prevPriceRub
      ?? 0;
    out.push({
      secid,
      isin: txt(cell(sec, secTbl.columns, "ISIN")),
      shortName: txt(cell(sec, secTbl.columns, "SHORTNAME")) ?? secid,
      secName: txt(cell(sec, secTbl.columns, "SECNAME")),
      priceRub,
      lotSize: num(cell(sec, secTbl.columns, "LOTSIZE")) ?? 1,
      dailyVolumeRub: pickVolumeRub(md, mdTbl.columns),
      bid: num(cell(md, mdTbl.columns, "BID")),
      ask: num(cell(md, mdTbl.columns, "OFFER")),
      prevPriceRub,
    });
  }
  const closed = isBoardClosed(out);
  return closed ? out.map((item) => ({ ...item, marketClosed: true })) : out;
}

export function parseGoldSpotFromIss(raw: unknown, cbrFallback: number | null): RawGoldSpot | null {
  const secTbl = readIssTable(raw, "securities");
  const mdTbl = readIssTable(raw, "marketdata");
  if (!secTbl && !mdTbl) return null;
  const sec = secTbl?.rows[0] ?? [];
  const md = mdTbl?.rows[0] ?? [];
  const priceRubPerGram = (mdTbl && num(cell(md, mdTbl.columns, "MARKETPRICE")))
    ?? (mdTbl && num(cell(md, mdTbl.columns, "LAST")))
    ?? (secTbl && num(cell(sec, secTbl.columns, "PREVPRICE")))
    ?? cbrFallback
    ?? 0;
  return {
    secid: "GLDRUB_TOM",
    shortName: "Биржевое золото (спот CETS)",
    priceRubPerGram,
    lotSize: (secTbl && num(cell(sec, secTbl.columns, "LOTSIZE"))) ?? 1,
    dailyVolumeRub: mdTbl ? pickVolumeRub(md, mdTbl.columns) : 0,
    bid: mdTbl ? num(cell(md, mdTbl.columns, "BID")) : null,
    ask: mdTbl ? num(cell(md, mdTbl.columns, "OFFER")) : null,
  };
}
