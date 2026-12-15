/**
 * @fileoverview Six market asset classes (bank_deposits excluded: not marked to market)
 * and covariance embedding helpers (spec-audit-batch2 §2A.1).
 */

import { ASSET_ORDER } from "./advisor-portfolio";
import { zeros, type Matrix } from "./portfolio-matrix";

export const MARKET_ASSET_ORDER = ASSET_ORDER.filter((id) => id !== "bank_deposits");
export const MARKET_INDICES = MARKET_ASSET_ORDER.map((id) => ASSET_ORDER.indexOf(id));

/** Embed a 6×6 market covariance into the 7×7 ASSET_ORDER matrix (zero deposits row/col). */
export function embedMarketSigma(sigma6: Matrix): Matrix {
  const out = zeros(ASSET_ORDER.length);
  MARKET_INDICES.forEach((rowIndex, i) => {
    MARKET_INDICES.forEach((colIndex, j) => {
      out[rowIndex]![colIndex] = sigma6[i]?.[j] ?? 0;
    });
  });
  return out;
}

/** Extract the 6×6 market block from a 7×7 ASSET_ORDER matrix. */
export function extractMarketSigma(sigma: Matrix): Matrix {
  return MARKET_INDICES.map((rowIndex) => (
    MARKET_INDICES.map((colIndex) => sigma[rowIndex]?.[colIndex] ?? 0)
  ));
}

/** Project 7-column scenario rows onto the 6 market columns. */
export function projectMarketRows(rows: number[][]): number[][] {
  return rows.map((row) => MARKET_INDICES.map((index) => row[index] ?? 0));
}
