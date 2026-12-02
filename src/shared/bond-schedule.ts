/**
 * @fileoverview Regular coupon schedule generation for the manual bond mode.
 */

import type { BondCouponItem } from "./types";
import { parseIsoDate, toIsoDate } from "./bond-dates";

const PERCENT_DIVISOR = 100;
const MAX_SCHEDULE_PAYMENTS = 240;

/**
 * Regular coupon dates after buyDate up to sellDate, starting one period later.
 * UI convenience; exact schedules come from MOEX ISS.
 */
export function generateCouponSchedule(
  faceValue: number,
  couponRate: number,
  couponsPerYear: number,
  buyDate: string,
  sellDate: string,
): BondCouponItem[] {
  const buyMs = parseIsoDate(buyDate);
  const sellMs = parseIsoDate(sellDate);
  const step = 12 / couponsPerYear;
  const perPayment = (faceValue * (couponRate / PERCENT_DIVISOR)) / couponsPerYear;
  if (
    buyMs === null || sellMs === null || sellMs <= buyMs
    || !Number.isInteger(step) || step <= 0 || !(perPayment > 0)
  ) {
    return [];
  }

  const start = new Date(buyMs);
  let year = start.getUTCFullYear();
  let month = start.getUTCMonth();
  const day = start.getUTCDate();
  const coupons: BondCouponItem[] = [];

  for (let i = 1; i <= MAX_SCHEDULE_PAYMENTS; i += 1) {
    month += step;
    year += Math.floor(month / 12);
    month %= 12;
    const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const ms = Date.UTC(year, month, Math.min(day, lastDay));
    if (ms > sellMs) break;
    coupons.push({ date: toIsoDate(ms), valueRub: perPayment });
  }
  return coupons;
}
