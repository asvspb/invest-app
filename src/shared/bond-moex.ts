/**
 * @fileoverview Pure normalization of MOEX ISS bond responses.
 * No fetch, no Express: usable by the server and covered by Vitest (TD-60: +NEXTCOUPON).
 */

export interface BondSearchItem {
  secid: string;
  isin: string | null;
  shortName: string;
  name: string;
  primaryBoardId: string | null;
}

export interface BondCouponItem {
  /** Payment date, YYYY-MM-DD. */
  date: string;
  /** Coupon per bond, ₽. */
  valueRub: number;
}

export interface BondIssDetails {
  secid: string;
  isin: string | null;
  shortName: string;
  name: string;
  boardId: string | null;
  faceValue: number;
  /** ISS BONDTYPE (e.g. "Облигация с фиксированным (известным) купоном"). */
  bondType: string | null;
  faceUnit?: string | null; currencyId?: string | null;
  /** Bonds per lot on the primary board (>= 1). */
  lotSize: number;
  pricePercent: number | null;
  priceSource: "LAST" | "MARKETPRICE" | "PREVPRICE" | "PREVWAPRICE" | null;
  quoteTime: string | null;
  accruedInt: number;
  /** ISS YIELD, % (null when no quote). */
  yieldPercent: number | null;
  /** ISS COUPONPERCENT (annual coupon rate, %). */
  couponPercent: number | null;
  /** ISS COUPONPERIOD in days. */
  couponPeriodDays: number | null;
  matDate: string | null;
  offerDate: string | null;
  coupons: BondCouponItem[];
  hasAmortization: boolean;
  hasUnknownCoupons: boolean;
  lastCouponDate: string | null;
  /** ISS NEXTCOUPON (факт; сумма может быть ещё не зафиксирована). */
  nextCouponDate?: string | null;
  /** ISS COUPONVALUE ближайшего купона (null — не зафиксирован). */
  nextCouponValue?: number | null;
}

export interface BondSearchResponse {
  items: BondSearchItem[];
  stale: boolean;
}

export interface BondDetailsResponse {
  bond: BondIssDetails;
  stale: boolean;
}

const MAX_SEARCH_ITEMS = 10;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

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

function positiveOrNull(value: unknown): number | null {
  const num = toNumber(value);
  return num !== null && num > 0 ? num : null; // COUPONVALUE 0/null = купон не зафиксирован
}

function toText(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}
function toIsoDate(value: unknown): string | null {
  const text = toText(value);
  return text !== null && ISO_DATE.test(text) && !text.startsWith("0000") ? text : null;
}

/** Keep only traded bonds: ISS ignores the `group` query filter (verified). */
export function parseBondSearch(raw: unknown): BondSearchItem[] {
  const table = readTable(raw, "securities");
  if (!table) return [];

  const items: BondSearchItem[] = [];
  const seen = new Set<string>();
  for (const row of table.rows) {
    if (cell(row, table.columns, "group") !== "stock_bonds") continue;
    if (toNumber(cell(row, table.columns, "is_traded")) !== 1) continue;

    const secid = toText(cell(row, table.columns, "secid"));
    if (secid === null || seen.has(secid)) continue;

    seen.add(secid);
    const name = toText(cell(row, table.columns, "name")) ?? secid;
    items.push({
      secid,
      isin: toText(cell(row, table.columns, "isin")),
      shortName: toText(cell(row, table.columns, "shortname")) ?? name,
      name,
      primaryBoardId: toText(cell(row, table.columns, "primary_boardid")),
    });
    if (items.length >= MAX_SEARCH_ITEMS) break;
  }
  return items;
}

/** Pick the first positive quote; LAST wins, then ISS estimate, then previous prices. */
function pickPrice(
  securities: IssTable,
  market: IssTable | null,
  row: unknown[],
): { price: number | null; source: BondIssDetails["priceSource"] } {
  const marketCell = (name: string): unknown =>
    market === null || market.rows.length === 0
      ? null
      : cell(market.rows[0] ?? [], market.columns, name);

  const sources: Array<[BondIssDetails["priceSource"], unknown]> = [
    ["LAST", marketCell("LAST")],
    ["MARKETPRICE", marketCell("MARKETPRICE")],
    ["PREVPRICE", cell(row, securities.columns, "PREVPRICE")],
    ["PREVWAPRICE", cell(row, securities.columns, "PREVWAPRICE")],
  ];
  for (const [source, value] of sources) {
    const price = toNumber(value);
    if (price !== null && price > 0) return { price, source };
  }
  return { price: null, source: null };
}

function parseCoupons(raw: unknown): {
  coupons: BondCouponItem[];
  hasUnknownCoupons: boolean;
  lastCouponDate: string | null;
} {
  const table = readTable(raw, "coupons");
  if (!table) return { coupons: [], hasUnknownCoupons: false, lastCouponDate: null };

  const coupons: BondCouponItem[] = [];
  let hasUnknownCoupons = false;
  for (const row of table.rows) {
    const date = toIsoDate(cell(row, table.columns, "coupondate"));
    const value = toNumber(cell(row, table.columns, "value_rub"));
    if (date === null) continue;
    if (value === null || value <= 0) {
      hasUnknownCoupons = true;
      continue;
    }
    coupons.push({ date, valueRub: value });
  }
  coupons.sort((a, b) => a.date.localeCompare(b.date));

  return {
    coupons,
    hasUnknownCoupons,
    lastCouponDate: coupons.length > 0 ? coupons[coupons.length - 1]?.date ?? null : null,
  };
}

function parseOfferDate(securities: IssTable, row: unknown[]): string | null {
  const dates = ["OFFERDATE", "PUTOPTIONDATE", "CALLOPTIONDATE"]
    .map((name) => toIsoDate(cell(row, securities.columns, name)))
    .filter((date): date is string => date !== null);
  return dates.sort()[0] ?? null;
}

function hasAmortization(
  raw: unknown,
  matDate: string | null,
): boolean {
  const table = readTable(raw, "amortizations");
  if (!table) return false;
  if (table.rows.length > 1) return true;
  return table.rows.some((row) => {
    const date = toIsoDate(cell(row, table.columns, "amortdate"));
    return date !== null && matDate !== null && date < matDate;
  });
}

function marketYield(market: IssTable | null): number | null {
  if (market === null || market.rows.length === 0) return null;
  const value = toNumber(cell(market.rows[0] ?? [], market.columns, "YIELD"));
  return value !== null && value > 0 ? value : null;
}

/** Map ISS COUPONPERIOD (days) to the supported 1/2/4/12 payments per year. */
export function couponsPerYearFromPeriod(periodDays: number | null): 1 | 2 | 4 | 12 | null {
  if (periodDays === null || !Number.isFinite(periodDays) || periodDays <= 0) return null;
  const perYear = 365 / periodDays;
  if (perYear < 1.5) return 1;
  if (perYear < 3) return 2;
  if (perYear < 8) return 4;
  return 12;
}

export function parseBondDetails(secRaw: unknown, bondizationRaw: unknown): BondIssDetails | null {
  const securities = readTable(secRaw, "securities");
  if (!securities || securities.rows.length === 0) return null;

  const row = securities.rows[0] ?? [];
  const market = readTable(secRaw, "marketdata");
  const { price, source } = pickPrice(securities, market, row);
  const quoteTime =
    source === "LAST" || source === "MARKETPRICE"
      ? toText(
          market === null || market.rows.length === 0
            ? null
            : cell(market.rows[0] ?? [], market.columns, "UPDATETIME"),
        )
      : null;

  const secid = toText(cell(row, securities.columns, "SECID"));
  if (secid === null) return null;

  const shortName = toText(cell(row, securities.columns, "SHORTNAME")) ?? secid;
  const matDate = toIsoDate(cell(row, securities.columns, "MATDATE"));
  const couponData = parseCoupons(bondizationRaw);

  return {
    secid,
    isin: toText(cell(row, securities.columns, "ISIN")),
    shortName,
    name: toText(cell(row, securities.columns, "SECNAME")) ?? shortName,
    boardId: toText(cell(row, securities.columns, "BOARDID")),
    faceValue: toNumber(cell(row, securities.columns, "FACEVALUE")) ?? 0,
    bondType: toText(cell(row, securities.columns, "BONDTYPE")),
    faceUnit: toText(cell(row, securities.columns, "FACEUNIT")), currencyId: toText(cell(row, securities.columns, "CURRENCYID")),
    lotSize: Math.max(1, toNumber(cell(row, securities.columns, "LOTSIZE")) ?? 1),
    pricePercent: price,
    priceSource: source,
    quoteTime,
    accruedInt: toNumber(cell(row, securities.columns, "ACCRUEDINT")) ?? 0,
    yieldPercent: marketYield(market),
    couponPercent: toNumber(cell(row, securities.columns, "COUPONPERCENT")),
    couponPeriodDays: toNumber(cell(row, securities.columns, "COUPONPERIOD")),
    matDate,
    offerDate: parseOfferDate(securities, row),
    coupons: couponData.coupons,
    hasAmortization: hasAmortization(bondizationRaw, matDate),
    hasUnknownCoupons: couponData.hasUnknownCoupons,
    lastCouponDate: couponData.lastCouponDate,
    nextCouponDate: toIsoDate(cell(row, securities.columns, "NEXTCOUPON")),
    nextCouponValue: positiveOrNull(cell(row, securities.columns, "COUPONVALUE")),
  };
}

/**
 * ISS bondization is paginated (default limit=20). Merge pages into one
 * `{ coupons, amortizations }` object so later coupons are not lost.
 */
export function mergeBondizationPages(pages: unknown[]): unknown {
  const merged: Record<string, { columns: unknown[]; data: unknown[] }> = {};

  for (const page of pages) {
    if (!isRecord(page)) continue;
    for (const section of ["coupons", "amortizations"]) {
      const table = page[section];
      if (!isRecord(table)) continue;
      const columns = Array.isArray(table.columns) ? table.columns : [];
      const data = Array.isArray(table.data) ? table.data : [];
      const target: { columns: unknown[]; data: unknown[] } = merged[section] ?? { columns, data: [] };
      if (columns.length > 0) target.columns = columns;
      target.data.push(...data);
      merged[section] = target;
    }
  }
  return merged;
}
