/**
 * @fileoverview Comparison of physical-metal investment channels (stage metals P1).
 * Pure function, no DOM. Все спреды — допущения: реальные тарифы проверять у банка/брокера.
 */

export type MetalsChannelId = "bars" | "oms" | "fund" | "exchange";

export interface MetalsChannelsParams {
  amount: number;
  /** Базовая цена, ₽/г (по умолчанию — учётная цена ЦБ). */
  basePrice: number;
  /** Металл: НДС при покупке слитков — только серебро (с 01.07.2024). */
  metal: string;
  barsSpreadPercent: number;
  omsSpreadPercent: number;
  fundFeePercent: number;
  exchangeFeePercent: number;
}

export interface MetalsChannelResult {
  channel: MetalsChannelId;
  buyPrice: number;
  sellPrice: number;
  units: number;
  proceeds: number;
  net: number;
  costPercent: number;
  /** Рыночная цена, при которой net = 0 (рост от basePrice). */
  breakEvenPrice: number;
  breakEvenGrowthPercent: number;
}

export interface MetalsChannelsResult {
  channels: MetalsChannelResult[];
  better: MetalsChannelId;
  /** Разница лучшего и худшего канала по net, ₽. */
  savingsRub: number;
}

/** Разумные дефолты для UI; помечены как допущения, не тарифы. */
export const METALS_CHANNEL_DEFAULTS = {
  barsSpreadPercent: 6,
  omsSpreadPercent: 1.5,
  fundFeePercent: 0.5,
  exchangeFeePercent: 0.05,
} as const;

const PERCENT = 100;
const VAT_RATE = 0.2;
const nonNeg = (v: number): number => (Number.isFinite(v) && v > 0 ? v : 0);
// ст. 149 НК РФ: Au/Pt/Pd в слитках освобождены; серебро облагается с 01.07.2024 (49-ФЗ).
const VAT_METALS = new Set(["Ag"]);

function build(
  channel: MetalsChannelId,
  amount: number,
  basePrice: number,
  buy: number,
  sell: number,
  sellHalfFraction: number,
): MetalsChannelResult {
  const amountS = nonNeg(amount);
  const buyS = nonNeg(buy);
  const sellS = nonNeg(sell);
  const baseS = nonNeg(basePrice);
  const units = buyS > 0 ? amountS / buyS : 0;
  const proceeds = units * sellS;
  const net = buyS > 0 && amountS > 0 ? proceeds - amountS : 0;
  const reachable = sellHalfFraction < 1 && buyS > 0 && baseS > 0;
  const breakEvenPrice = reachable ? buyS / (1 - sellHalfFraction) : 0;
  return {
    channel,
    buyPrice: buyS,
    sellPrice: sellS,
    units,
    proceeds,
    net,
    costPercent: amountS > 0 ? (Math.abs(net) / amountS) * PERCENT : 0,
    breakEvenPrice,
    breakEvenGrowthPercent: reachable ? (breakEvenPrice / baseS - 1) * PERCENT : 0,
  };
}

export function compareMetalsChannels(params: MetalsChannelsParams): MetalsChannelsResult {
  const amount = nonNeg(params.amount);
  const basePrice = nonNeg(params.basePrice);
  const vat = VAT_METALS.has(params.metal) ? VAT_RATE : 0;

  const barsHalf = nonNeg(params.barsSpreadPercent) / PERCENT / 2;
  const omsHalf = nonNeg(params.omsSpreadPercent) / PERCENT / 2;
  const fundFee = nonNeg(params.fundFeePercent) / PERCENT;
  const exchFee = nonNeg(params.exchangeFeePercent) / PERCENT;
  const sellAt = (half: number): number => Math.max(0, basePrice * (1 - half));

  const channels = [
    build("bars", amount, basePrice, basePrice * (1 + barsHalf) * (1 + vat), sellAt(barsHalf), barsHalf),
    build("oms", amount, basePrice, basePrice * (1 + omsHalf), sellAt(omsHalf), omsHalf),
    build("fund", amount, basePrice, basePrice * (1 + fundFee), sellAt(fundFee), fundFee),
    build("exchange", amount, basePrice, basePrice * (1 + exchFee), sellAt(exchFee), exchFee),
  ];

  const best = channels.reduce((a, b) => (b.net > a.net ? b : a));
  const worst = channels.reduce((a, b) => (b.net < a.net ? b : a));

  return {
    channels,
    better: best.channel,
    savingsRub: Math.abs(best.net - worst.net),
  };
}
