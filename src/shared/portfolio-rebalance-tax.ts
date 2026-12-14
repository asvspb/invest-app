/**
 * @fileoverview Налогово-календарная логика планировщика ребалансировки (TD-38):
 * календарный +3 года ЛДВ (ст. 6.1, 219.1 НК РФ), ранжирование кандидатов продажи
 * и сальдирование убытков/прибылей БС-лотов (ст. 214.1 НК РФ).
 * Чистый модуль без DOM; вынесен из portfolio-rebalance.ts ради лимитов строк.
 */

import type { RebalanceLot } from "./portfolio-rebalance";

export const LDV_YEARS = 3;
export const LDV_WARN_DAYS = 180;
const MS_PER_DAY = 86_400_000;

const round2 = (value: number): number => Math.round(value * 100) / 100;

export interface SellCandidate {
  lot: RebalanceLot;
  daysHeld: number;
  taxPerUnit: number;
  ldvAtRisk: boolean;
  ldvExempt: boolean;
  taxed: boolean;
}

export interface PendingSell {
  lot: RebalanceLot;
  units: number;
  taxed: boolean;
  estimatedTaxRub: number;
}

export function daysBetween(fromIso: string, toIso: string): number {
  const from = Date.parse(`${fromIso}T00:00:00Z`);
  const to = Date.parse(`${toIso}T00:00:00Z`);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return 0;
  return Math.max(0, Math.floor((to - from) / MS_PER_DAY));
}

/** Календарное +years лет к дате YYYY-MM-DD (день клампится к последнему дню месяца). */
export function addCalendarYears(isoDate: string, years: number): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const targetYear = year + years;
  const lastDay = new Date(Date.UTC(targetYear, month, 0)).getUTCDate();
  const clampedDay = Math.min(day, lastDay);
  const dt = new Date(Date.UTC(targetYear, month - 1, clampedDay));
  if (Number.isNaN(dt.getTime())) return null;
  if (dt.getUTCMonth() !== month - 1) return null;
  return dt.toISOString().slice(0, 10);
}

/** Функция B (IIS-3, без удержания) перед C (БС, с учётом календарного ЛДВ), убыточные первыми. */
export function rankCandidates(
  lots: RebalanceLot[],
  asOfDate: string,
  taxRate: number,
  ldvWarnDays: number,
): SellCandidate[] {
  return lots.map((lot) => {
    const daysHeld = daysBetween(lot.buyDate, asOfDate);
    const unitProfit = lot.priceRub - lot.avgBuyPrice;
    const ldvDate = addCalendarYears(lot.buyDate, LDV_YEARS);
    const ldvExempt = lot.accountType === "BROKER" && ldvDate !== null && asOfDate >= ldvDate;
    const taxed = lot.accountType === "BROKER" && !ldvExempt;
    const daysToLdv = ldvDate !== null && asOfDate < ldvDate ? daysBetween(asOfDate, ldvDate) : 0;
    return {
      lot, daysHeld, ldvExempt, taxed,
      taxPerUnit: taxed && unitProfit > 0 ? unitProfit * taxRate : 0,
      ldvAtRisk: taxed && daysToLdv > 0 && daysToLdv < ldvWarnDays,
    };
  }).sort((a, b) => {
    if (a.lot.accountType === "IIS3" && b.lot.accountType !== "IIS3") return -1;
    if (b.lot.accountType === "IIS3" && a.lot.accountType !== "IIS3") return 1;
    const aLoss = a.lot.priceRub < a.lot.avgBuyPrice ? 0 : 1;
    const bLoss = b.lot.priceRub < b.lot.avgBuyPrice ? 0 : 1;
    if (aLoss !== bLoss) return aLoss - bLoss;
    const aLdv = a.ldvExempt ? 0 : 1;
    const bLdv = b.ldvExempt ? 0 : 1;
    if (aLdv !== bLdv) return aLdv - bLdv;
    return a.taxPerUnit - b.taxPerUnit;
  });
}

/**
 * Сальдирование убытков и прибылей облагаемых БС-продаж внутри плана (ст. 214.1 НК РФ):
 * в базу входят только taxed-продажи (БС и не ЛДВ); IIS3/ЛДВ не участвуют ни в плюс, ни в минус.
 * Налог распределяется по прибыльным ордерам пропорционально их rawPnl.
 */
export function applyBrokerTaxNetting(sells: PendingSell[], taxRate: number): void {
  const pnlBySell = new Map<PendingSell, number>();
  let netSum = 0;
  let grossGain = 0;
  for (const sell of sells) {
    if (!sell.taxed) continue;
    const rawPnl = (sell.lot.priceRub - sell.lot.avgBuyPrice) * sell.units;
    pnlBySell.set(sell, rawPnl);
    netSum += rawPnl;
    if (rawPnl > 0) grossGain += rawPnl;
  }
  const totalTax = Math.max(0, netSum) * taxRate;
  for (const sell of sells) {
    const rawPnl = pnlBySell.get(sell);
    if (!sell.taxed || rawPnl === undefined || rawPnl <= 0 || grossGain <= 0) {
      sell.estimatedTaxRub = 0;
      continue;
    }
    sell.estimatedTaxRub = round2(totalTax * (rawPnl / grossGain));
  }
}
