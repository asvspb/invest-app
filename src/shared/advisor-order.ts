/**
 * @fileoverview Canonical ASSET_ORDER split into a dependency-free module to avoid
 * circular imports between advisor-portfolio and advisor-optimize.
 */

import type { AssetClassId } from "./advisor-types";

export const ASSET_ORDER: AssetClassId[] = [
  "money_market",
  "ofz_pd_ladder",
  "corporate_bonds",
  "replacement_bonds",
  "gold",
  "index_equities",
  "bank_deposits",
];
