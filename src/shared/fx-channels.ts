/**
 * @fileoverview Pure comparison of FX purchase channels: bank vs exchange.
 * Spec: docs/ai/spec-fx-bank-vs-exchange.md §3.
 *
 * Шаблон сделки одинаковый: купили на всю сумму, продали обратно по курсу канала.
 */

// shortcut: симметричный спред банка и единая комиссия → docs/tech-debt.md (TD-12)

import type { FxChannelParams, FxChannelResult, FxChannelsResult } from "./types";

/** Percent base — rates are passed as percent, prices need fractions. */
const PERCENT = 100;
/** The bank spread is split evenly between buy and sell (shortcut). */
const SPREAD_HALVES = 2;
/** Cost difference below this (p.p.) counts as "equal". */
export const EQUAL_EPSILON_PP = 0.01;

function buildChannel(
  channel: FxChannelResult["channel"],
  amount: number,
  buyPrice: number,
  sellPrice: number,
  marketPrice: number,
  halfSpreadFraction: number,
): FxChannelResult {
  const units = amount / buyPrice;
  const proceeds = units * sellPrice;
  const net = proceeds - amount;
  // Break-even is a MARKET price, not a sale price: to get back the amount you paid,
  // the market must rise until the channel's own buy-side rate reaches buyPrice,
  // i.e. sellPrice(market) = market × (1 − halfSpreadFraction) = buyPrice.
  const breakEvenPrice = buyPrice / (1 - halfSpreadFraction);
  return {
    channel,
    buyPrice,
    sellPrice,
    units,
    proceeds,
    net,
    costPercent: (Math.abs(net) / amount) * PERCENT,
    breakEvenPrice,
    breakEvenGrowthPercent: (breakEvenPrice / marketPrice - 1) * PERCENT,
  };
}

export function compareFxChannels(params: FxChannelParams): FxChannelsResult {
  const { amount, marketPrice, bankSpreadPercent, brokerFeePercent } = params;

  const bankHalf = bankSpreadPercent / PERCENT / SPREAD_HALVES;
  const fee = brokerFeePercent / PERCENT;

  const bank = buildChannel(
    "bank",
    amount,
    marketPrice * (1 + bankHalf),
    marketPrice * (1 - bankHalf),
    marketPrice,
    bankHalf,
  );
  const exchange = buildChannel(
    "exchange",
    amount,
    marketPrice * (1 + fee),
    marketPrice * (1 - fee),
    marketPrice,
    fee,
  );

  const diffPp = bank.costPercent - exchange.costPercent;
  const better: FxChannelsResult["better"] =
    Math.abs(diffPp) < EQUAL_EPSILON_PP ? "equal" : diffPp < 0 ? "bank" : "exchange";
  const savingsRub = better === "equal" ? 0 : Math.abs(bank.net - exchange.net);

  return { bank, exchange, better, savingsRub };
}
