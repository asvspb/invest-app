/**
 * @fileoverview Build a ManualRungDraft from the single-bond calculator form.
 */

import type { BondParamsV2 } from "@shared/bonds-v2";
import type { BondIssDetails } from "@shared/types";
import { nextManualId, type ManualRungDraft } from "../bond-ladder-store";

function syntheticBond(params: BondParamsV2): BondIssDetails {
  const dates = params.coupons.map((coupon) => coupon.date).sort();
  return {
    secid: nextManualId(),
    isin: null,
    shortName: "Ручная облигация",
    name: "Ручная облигация",
    boardId: null,
    faceValue: params.faceValue,
    bondType: null,
    faceUnit: "RUB",
    currencyId: "SUR",
    lotSize: 1,
    pricePercent: params.buyPricePercent,
    priceSource: null,
    quoteTime: null,
    accruedInt: params.buyNkd,
    yieldPercent: null,
    couponPercent: null,
    couponPeriodDays: null,
    matDate: params.sellDate,
    offerDate: null,
    coupons: params.coupons.map((coupon) => ({ ...coupon })),
    hasAmortization: false,
    hasUnknownCoupons: false,
    lastCouponDate: dates[dates.length - 1] ?? null,
  };
}

export function buildManualRungDraft(
  bond: BondIssDetails | null,
  params: BondParamsV2,
): ManualRungDraft {
  const selected = bond ?? syntheticBond(params);
  return {
    id: selected.secid,
    bond: selected,
    quantity: params.quantity,
    buyPricePercent: params.buyPricePercent,
    buyNkd: params.buyNkd,
    buyDate: params.buyDate,
    commissionPercent: params.brokerCommissionPercent,
  };
}
