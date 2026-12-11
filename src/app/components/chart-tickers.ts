/**
 * @fileoverview Ticker registry for the «График» tab (must match the server whitelist,
 * see `server/external-candles.ts` and `server/chart-moex.ts`).
 */

import type { ChartTimeframe } from "@shared/candles-aggregate";

export interface ChartTickerOption {
  value: string;
  label: string;
}

export interface ChartTickerGroup {
  label: string;
  items: ChartTickerOption[];
}

export const CHART_TICKER_GROUPS: ChartTickerGroup[] = [
  {
    label: "Внешние",
    items: [
      { value: "xauusd", label: "Золото (XAU/USD)" },
      { value: "xagusd", label: "Серебро (XAG/USD)" },
      { value: "xptusd", label: "Платина (XPT/USD)" },
      { value: "hg.f", label: "Медь (HG.F)" },
      { value: "cb.f", label: "Brent (CB.F)" },
      { value: "cl.f", label: "WTI (CL.F)" },
      { value: "dx.f", label: "Индекс доллара (DX.F)" },
      { value: "btc.v", label: "Биткоин (BTC)" },
    ],
  },
  { label: "MOEX", items: [{ value: "IMOEX", label: "IMOEX" }, { value: "RGBI", label: "RGBI" }] },
];

export const CHART_TIMEFRAME_OPTIONS: Array<{ value: ChartTimeframe; label: string }> = [
  { value: "D", label: "D" },
  { value: "W", label: "W" },
  { value: "M", label: "M" },
  { value: "Y", label: "Y" },
];

/** Custom TQBR share: `<SECID>.TQBR`, same rule as the server whitelist. */
const TQBR_TICKER_RE = /^[A-Z0-9]{1,12}\.TQBR$/;

export function normalizeCustomTicker(raw: string): string | null {
  const value = raw.trim().toUpperCase();
  return TQBR_TICKER_RE.test(value) ? value : null;
}

/** The relative-strength pane (IMOEX / RGBI) exists only for these two. */
export function hasRsPane(ticker: string): boolean {
  return ticker === "IMOEX" || ticker === "RGBI";
}

/** The other index of the RS pair. */
export function rsPeer(ticker: string): string {
  return ticker === "IMOEX" ? "RGBI" : "IMOEX";
}
