/**
 * @fileoverview Начисление доходности свободного капитала в «Тестере стратегий»:
 * фиксированный процент `cashYieldPct` или переменная безрисковая RUONIA (ЦБ) —
 * ставка берётся строго по предыдущему бару (zero look-ahead).
 */

import { stepRiskFreeReturn, type RuoniaLookup } from "./ruonia-curve";

export const CALENDAR_DAY_MS = 86_400_000;
const MAX_CASH_GAP_DAYS = 30;
const CASH_YEAR_DAYS = 365.25;

export interface CashYieldConfig {
  cashYieldPct: number;
  cashYieldMode?: "fixed" | "ruonia";
}

export interface CashPosition {
  cashReserve: number;
}

/**
 * Начисление доходности кэша: вне позиции на cash, в позиции — на cashReserve
 * (залог шорта), не на notional. Возвращает новые значения (без мутации).
 */
export function accrueCash<T extends CashPosition>(
  prevDate: string,
  currDate: string,
  config: CashYieldConfig,
  ruonia: RuoniaLookup | null,
  position: T | null,
  cash: number,
): { cash: number; position: T | null } {
  let factor = 1;
  if (config.cashYieldMode === "ruonia") {
    if (ruonia === null) return { cash, position };
    factor = 1 + stepRiskFreeReturn(prevDate, currDate, ruonia);
  } else {
    if (!(config.cashYieldPct > 0) || config.cashYieldPct > 30) return { cash, position };
    const rawDays = (Date.parse(currDate) - Date.parse(prevDate)) / CALENDAR_DAY_MS;
    if (!Number.isFinite(rawDays)) return { cash, position }; // синтетические даты без календаря
    const days = Math.min(MAX_CASH_GAP_DAYS, Math.max(0, Math.round(rawDays)));
    factor = Math.pow(1 + config.cashYieldPct / 100, days / CASH_YEAR_DAYS);
  }
  if (factor === 1) return { cash, position };
  if (position) return { cash, position: { ...position, cashReserve: position.cashReserve * factor } };
  return { cash: cash * factor, position };
}
