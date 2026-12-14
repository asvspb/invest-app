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
const nonNeg = (v: number): number => (Number.isFinite(v) && v > 0 ? v : 0);

function buildChannel(
  channel: FxChannelResult["channel"],
  amount: number,
  buyPrice: number,
  sellPrice: number,
  marketPrice: number,
  halfSpreadFraction: number,
): FxChannelResult {
  const amountS = nonNeg(amount);
  const buyS = nonNeg(buyPrice);
  const sellS = nonNeg(sellPrice);
  const marketS = nonNeg(marketPrice);
  const units = buyS > 0 ? amountS / buyS : 0;
  const proceeds = units * sellS;
  const net = buyS > 0 && amountS > 0 ? proceeds - amountS : 0;
  // Break-even is a MARKET price, not a sale price: to get back the amount you paid,
  // the market must rise until the channel's own buy-side rate reaches buyPrice,
  // i.e. sellPrice(market) = market × (1 − halfSpreadFraction) = buyPrice.
  const reachable = halfSpreadFraction < 1 && buyS > 0 && marketS > 0;
  const breakEvenPrice = reachable ? buyS / (1 - halfSpreadFraction) : 0;
  return {
    channel,
    buyPrice: buyS,
    sellPrice: sellS,
    units,
    proceeds,
    net,
    costPercent: amountS > 0 ? (Math.abs(net) / amountS) * PERCENT : 0,
    breakEvenPrice,
    breakEvenGrowthPercent: reachable ? (breakEvenPrice / marketS - 1) * PERCENT : 0,
  };
}

export function compareFxChannels(params: FxChannelParams): FxChannelsResult {
  const amount = nonNeg(params.amount);
  const marketPrice = nonNeg(params.marketPrice);
  const bankSpreadPercent = nonNeg(params.bankSpreadPercent);
  const brokerFeePercent = nonNeg(params.brokerFeePercent);

  const bankHalf = bankSpreadPercent / PERCENT / SPREAD_HALVES;
  const fee = brokerFeePercent / PERCENT;

  const bank = buildChannel(
    "bank",
    amount,
    marketPrice * (1 + bankHalf),
    Math.max(0, marketPrice * (1 - bankHalf)),
    marketPrice,
    bankHalf,
  );
  const exchange = buildChannel(
    "exchange",
    amount,
    marketPrice * (1 + fee),
    Math.max(0, marketPrice * (1 - fee)),
    marketPrice,
    fee,
  );

  const diffPp = bank.costPercent - exchange.costPercent;
  const better: FxChannelsResult["better"] =
    Math.abs(diffPp) < EQUAL_EPSILON_PP ? "equal" : diffPp < 0 ? "bank" : "exchange";
  const savingsRub = better === "equal" ? 0 : Math.abs(bank.net - exchange.net);

  return { bank, exchange, better, savingsRub };
}
