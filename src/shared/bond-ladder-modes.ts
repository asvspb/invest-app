/**
 * @fileoverview Derive auto-selection targets from the chosen ladder mode.
 */

import { isIsoDate } from "./bond-dates";

export type LadderMode = "horizon" | "budget" | "dates";

export interface LadderModeParams {
  capital: number;
  manualCost: number;
  horizonMonths: number;
  stepMonths: number;
  budgetPerRung: number;
  customDates: string[];
}

export interface LadderModePlan {
  rungCount: number;
  targetDates?: string[];
  autoBudgetPerRung?: number;
  warning?: string;
}

const MAX_RUNG_COUNT = 12;

function clampCount(value: number): number {
  return Math.min(MAX_RUNG_COUNT, Math.max(0, Math.floor(value)));
}

export function planLadderMode(mode: LadderMode, params: LadderModeParams): LadderModePlan {
  if (mode === "budget") {
    const remaining = Math.max(0, params.capital - params.manualCost);
    const count = params.budgetPerRung > 0 ? clampCount(remaining / params.budgetPerRung) : 0;
    return {
      rungCount: count,
      autoBudgetPerRung: params.budgetPerRung,
      warning: count === 0 ? "Остаток капитала меньше бюджета ступени" : undefined,
    };
  }

  if (mode === "dates") {
    const dates = [...new Set(params.customDates)].filter(isIsoDate).sort().slice(0, MAX_RUNG_COUNT);
    return { rungCount: dates.length, targetDates: dates };
  }

  const step = Math.max(1, Math.floor(params.stepMonths));
  const count = clampCount(params.horizonMonths / step);
  return { rungCount: Math.max(1, count) };
}
