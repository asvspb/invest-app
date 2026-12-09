/**
 * @fileoverview View-model for the bond result panel: hero values and KV rows.
 * Keeps the SFC thin (AGENTS.md §6.1) and centralises "%"-vs-"п.п." formatting.
 */

import { formatDecimal } from "@shared/format";
import type { BondResultV2 } from "@shared/bonds-v2";

export interface KvRow { term: string; value: string; strong?: boolean; }
export interface HeroMetric { label: string; value: string; }
export interface BondHeroView {
  label: string;
  profitText: string;
  profitPositive: boolean;
  metrics: HeroMetric[];
  baseNote: string | null;
  effectNote: string | null;
  effectPositive: boolean;
}

const money = (value: number | undefined): string => formatDecimal(value ?? 0) + " ₽";
const percent = (value: number | undefined): string => formatDecimal(value ?? 0) + " %";
const pp = (value: number | undefined): string => formatDecimal(value ?? 0) + " п.п.";
const signed = (value: number): string => (value >= 0 ? "+" : "") + money(value);

/** Hero switches to the selected scenario so the headline reacts to the mode. */
export function buildBondHero(result: BondResultV2): BondHeroView {
  const rv = result.reinvest;
  if (!rv) {
    return {
      label: "Чистый результат",
      profitText: signed(result.netProfit),
      profitPositive: result.netProfit >= 0,
      metrics: [
        { label: "Доходность годовых", value: percent(result.annualYieldPercent) },
        { label: "Всего на руках", value: money(result.finalAmount) },
        { label: "НДФЛ", value: money(result.taxAmount) },
      ],
      baseNote: null,
      effectNote: null,
      effectPositive: true,
    };
  }
  return {
    label: "Чистый результат с реинвестированием",
    profitText: signed(rv.netProfit),
    profitPositive: rv.netProfit >= 0,
    metrics: [
      { label: "Эффективная годовая (CAGR)", value: percent(rv.effectiveAnnualYieldPercent) },
      { label: "Всего на руках", value: money(rv.finalAmount) },
      { label: "НДФЛ всего", value: money(result.taxAmount + rv.extraTaxAmount) },
    ],
    baseNote: `без реинвестирования: ${signed(result.netProfit)} · ${percent(result.annualYieldPercent)}`,
    effectNote: `эффект ${signed(rv.effectRub)} · ${pp(rv.effectYieldPp)}`,
    effectPositive: rv.effectRub >= 0,
  };
}

export function buildBaseRows(result: BondResultV2): KvRow[] {
  return [
    { term: "Вложено", value: money(result.totalInvested) },
    { term: `Купонный доход (${result.couponCount} шт.)`, value: money(result.totalCoupons) },
    { term: "Курсовая разница", value: money(result.priceDiff) },
    { term: "Сальдо НКД", value: money(result.nkdDiff) },
    { term: "Комиссии", value: money(result.totalCommission) },
    { term: "Итого НДФЛ", value: money(result.taxAmount), strong: true },
    { term: "Доходность за период", value: percent(result.periodYieldPercent) },
    { term: "Простая годовая", value: percent(result.annualYieldPercent) },
    { term: "Эффективная годовая (XIRR)", value: result.xirrPercent === null ? "—" : percent(result.xirrPercent) },
    { term: "ИТОГО на руках", value: money(result.finalAmount), strong: true },
  ];
}

export function buildReinvestRows(result: BondResultV2): KvRow[] {
  const rv = result.reinvest;
  if (!rv) return [];
  const details = rv.mode === "buffer"
    ? { term: "Доход буфера (до налога)", value: money(rv.bufferInterestGross) }
    : { term: "Докуплено бумаг", value: `${rv.extraQuantity} шт.` };
  return [
    { term: "Применённая ставка", value: percent(rv.appliedRatePercent) },
    details,
    { term: "Доп. НДФЛ", value: money(rv.extraTaxAmount) },
    { term: "Доп. комиссии", value: money(rv.extraCommissions) },
    { term: "Остаток кэша", value: money(rv.endingCashBuffer) },
    { term: "Эффективная годовая (CAGR)", value: percent(rv.effectiveAnnualYieldPercent) },
    { term: "Эффект", value: `${signed(rv.effectRub)} · ${pp(rv.effectYieldPp)}`, strong: true },
    { term: "ИТОГО с реинвестированием", value: money(rv.finalAmount), strong: true },
  ];
}
