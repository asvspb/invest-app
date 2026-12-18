/**
 * @fileoverview Парсер поисковой выдачи MOEX ISS по облигациям (вынесено из
 * bond-moex.ts ради бюджета строк). Pure function, no fetch.
 */

import { cell, readTable, toNumber, toText } from "./bond-moex-raw";

export interface BondSearchItem {
  secid: string;
  isin: string | null;
  shortName: string;
  name: string;
  primaryBoardId: string | null;
}

export interface BondSearchResponse {
  items: BondSearchItem[];
  stale: boolean;
}

const MAX_SEARCH_ITEMS = 10;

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
