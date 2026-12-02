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
  const units = amount / buy;
  const proceeds = units * sell;
  const net = proceeds - amount;
  const breakEvenPrice = buy / (1 - sellHalfFraction);
  return {
    channel,
    buyPrice: buy,
    sellPrice: sell,
    units,
    proceeds,
    net,
    costPercent: (Math.abs(net) / amount) * PERCENT,
    breakEvenPrice,
    breakEvenGrowthPercent: (breakEvenPrice / basePrice - 1) * PERCENT,
  };
}

export function compareMetalsChannels(params: MetalsChannelsParams): MetalsChannelsResult {
  const { amount, basePrice, metal } = params;
  const vat = VAT_METALS.has(metal) ? VAT_RATE : 0;

  const barsHalf = params.barsSpreadPercent / PERCENT / 2;
  const omsHalf = params.omsSpreadPercent / PERCENT / 2;
  const fundFee = params.fundFeePercent / PERCENT;
  const exchFee = params.exchangeFeePercent / PERCENT;

  const channels = [
    build(
      "bars",
      amount,
      basePrice,
      basePrice * (1 + barsHalf) * (1 + vat),
      basePrice * (1 - barsHalf),
      barsHalf,
    ),
    build("oms", amount, basePrice, basePrice * (1 + omsHalf), basePrice * (1 - omsHalf), omsHalf),
    build("fund", amount, basePrice, basePrice * (1 + fundFee), basePrice * (1 - fundFee), fundFee),
    build("exchange", amount, basePrice, basePrice * (1 + exchFee), basePrice * (1 - exchFee), exchFee),
  ];

  const best = channels.reduce((a, b) => (b.net > a.net ? b : a));
  const worst = channels.reduce((a, b) => (b.net < a.net ? b : a));

  return {
    channels,
    better: best.channel,
    savingsRub: Math.abs(best.net - worst.net),
  };
}
