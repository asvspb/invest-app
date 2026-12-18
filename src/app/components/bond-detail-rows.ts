/**
 * @fileoverview Unified rows for the «Детали вычислений» modal: ruble events
 * (BondResultV2) and FX events (FxBondResult) → one table contract.
 */

import type { BondResultV2 } from "@shared/bonds-v2";
import type { FxBondResult } from "@shared/bond-fx";

export interface BondDetailRow {
  index: number;
  label: string;
  date: string;
  fxRate: number | null;
  amountFx: number | null;
  amountRub: number;
  cumulativeRub: number;
}

export function buildRubDetailRows(result: BondResultV2 | null): BondDetailRow[] {
  if (result === null) return [];
  const events = result.reinvest && result.reinvest.events.length > 0
    ? result.reinvest.events : result.events;
  return events.map((event) => ({
    index: event.index, label: event.label, date: event.date,
    fxRate: null, amountFx: null, amountRub: event.amount, cumulativeRub: event.cumulativeCashflow,
  }));
}

export function buildFxDetailRows(result: FxBondResult | null): BondDetailRow[] {
  if (result === null) return [];
  return result.events.map((event) => ({
    index: event.index, label: event.label, date: event.date,
    fxRate: event.fxRate, amountFx: event.amountFx,
    amountRub: event.amountRub, cumulativeRub: event.cumulativeRub,
  }));
}
