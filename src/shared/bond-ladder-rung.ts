/**
 * @fileoverview Build one ladder rung (manual or auto) from a bond and position params.
 * Pure: no DOM, no fetch.
 */

import type { BondCouponItem, BondIssDetails } from "./types";
import type { LadderRung } from "./bond-ladder";

const PERCENT_DIVISOR = 100;
const FIXED_COUPON = "Облигация с фиксированным (известным) купоном";

export interface RungCalcInput {
  index: number;
  targetDate: string;
  bond: BondIssDetails;
  ytmPercent: number;
  lotSize: number;
  isManual: boolean;
  manualId?: string;
  quantity: number;
  pricePercent: number;
  nkd: number;
  buyDate: string;
  commissionPercent: number;
}

export interface RungCalcResult {
  rung: LadderRung;
  coupons: BondCouponItem[];
  priceDiff: number;
  nkdDiff: number;
  commission: number;
}

function rungWarnings(input: RungCalcInput, matDate: string): string[] {
  const { bond } = input;
  const warnings: string[] = [];
  if (bond.bondType !== null && bond.bondType !== FIXED_COUPON) {
    warnings.push(`Тип бумаги: ${bond.bondType}`);
  }
  if (bond.hasAmortization) warnings.push("Амортизация номинала не моделируется");
  if (bond.hasUnknownCoupons) warnings.push("Часть купонов с неизвестной суммой пропущена");
  if (bond.lastCouponDate !== null && bond.lastCouponDate < matDate) {
    warnings.push(`График купонов заканчивается ${bond.lastCouponDate}: выплаты после неё неизвестны`);
  }
  if (bond.offerDate !== null && bond.offerDate > input.buyDate && bond.offerDate <= matDate) {
    warnings.push(`В периоде есть оферта ${bond.offerDate}`);
  }
  const lotSize = Math.max(1, input.lotSize);
  if (input.isManual && input.quantity % lotSize !== 0) {
    warnings.push(`Количество ${input.quantity} не кратно размеру лота ${lotSize}`);
  }
  return warnings;
}

export function buildLadderRung(input: RungCalcInput): RungCalcResult | null {
  const { bond } = input;
  const matDate = bond.matDate;
  if (
    matDate === null
    || input.quantity < 1
    || input.pricePercent <= 0
    || bond.faceValue <= 0
  ) {
    return null;
  }

  const cleanPrice = (bond.faceValue * input.pricePercent) / PERCENT_DIVISOR;
  const buyAmount = input.quantity * (cleanPrice + input.nkd);
  const commission = (buyAmount * input.commissionPercent) / PERCENT_DIVISOR;
  const cost = buyAmount + commission;
  const redemption = input.quantity * bond.faceValue;
  const priceDiff = input.quantity * (bond.faceValue - cleanPrice);
  const nkdDiff = -input.quantity * input.nkd;

  const coupons = bond.coupons.filter(
    (coupon) => coupon.valueRub > 0
      && coupon.date > input.buyDate
      && coupon.date <= matDate,
  );
  const totalCoupons =
    input.quantity * coupons.reduce((sum, coupon) => sum + coupon.valueRub, 0);

  const lots = Math.floor(input.quantity / Math.max(1, input.lotSize));

  return {
    rung: {
      index: input.index,
      targetDate: input.targetDate,
      bond,
      lots,
      quantity: input.quantity,
      cost,
      accruedInt: input.quantity * input.nkd,
      coupons: totalCoupons,
      redemption,
      profitBeforeTax: totalCoupons + priceDiff + nkdDiff - commission,
      ytmPercent: input.ytmPercent,
      buyDate: input.buyDate,
      isManual: input.isManual,
      manualId: input.manualId,
      warnings: rungWarnings(input, matDate),
    },
    coupons,
    priceDiff,
    nkdDiff,
    commission,
  };
}
