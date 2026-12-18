/**
 * @fileoverview Валидация и сборка FxBondParams из строковых полей формы
 * валютной облигации (вынесено из useBondFxState ради бюджета строк).
 */

import { isIsoDate, parseDecimalInput, parseIsoDate } from "@shared/bond-dates";
import { parseFormattedNumber } from "@shared/format";
import { BOND_FX_UI_TEXT, type FxBondParams, type FxBondTaxMode } from "@shared/bond-fx";
import type { BondCouponItem } from "@shared/types";

const MAX_PRICE_PERCENT = 1000;
const MAX_COMMISSION_PERCENT = 100;

export interface FxFormSnapshot {
  quantity: string;
  faceValue: string;
  buyPricePercent: string;
  sellPricePercent: string;
  buyDate: string;
  sellDate: string;
  buyFxRate: string;
  sellFxRate: string;
  buyNkd: string;
  sellNkd: string;
  brokerCommissionPercent: string;
  coupons: BondCouponItem[];
  faceUnit: string;
  taxMode: FxBondTaxMode;
}

export interface FxFormBuild {
  params: FxBondParams | null;
  error: string | null;
}

export function buildFxBondParams(form: FxFormSnapshot): FxFormBuild {
  const qty = parseFormattedNumber(form.quantity);
  const face = parseFormattedNumber(form.faceValue);
  const buyPrice = parseDecimalInput(form.buyPricePercent);
  const sellPrice = parseDecimalInput(form.sellPricePercent);
  const buyFx = parseDecimalInput(form.buyFxRate);
  const sellFx = parseDecimalInput(form.sellFxRate);
  const buyNkd = parseDecimalInput(form.buyNkd);
  const sellNkd = parseDecimalInput(form.sellNkd);
  const comm = parseDecimalInput(form.brokerCommissionPercent);
  if (isNaN(qty) || qty < 1 || isNaN(face) || face <= 0) {
    return { params: null, error: "Проверьте количество и номинал" };
  }
  if (isNaN(buyPrice) || buyPrice <= 0 || buyPrice > MAX_PRICE_PERCENT || isNaN(sellPrice)
    || sellPrice < 0 || sellPrice > MAX_PRICE_PERCENT) {
    return { params: null, error: "Проверьте цены покупки и продажи (%)" };
  }
  if (!isIsoDate(form.buyDate) || !isIsoDate(form.sellDate)
    || parseIsoDate(form.sellDate) === null || form.sellDate <= form.buyDate) {
    return { params: null, error: "Дата продажи должна быть позже даты покупки" };
  }
  if (isNaN(buyFx) || buyFx <= 0) return { params: null, error: BOND_FX_UI_TEXT.ERR_RATE_BUY };
  if (isNaN(sellFx) || sellFx <= 0) return { params: null, error: BOND_FX_UI_TEXT.ERR_RATE_SELL };
  if (isNaN(buyNkd) || buyNkd < 0 || isNaN(sellNkd) || sellNkd < 0) {
    return { params: null, error: "НКД не может быть отрицательным" };
  }
  if (isNaN(comm) || comm < 0 || comm >= MAX_COMMISSION_PERCENT) {
    return { params: null, error: "Комиссия брокера должна быть от 0% до 99,99%" };
  }
  for (const coupon of form.coupons) {
    if (!isIsoDate(coupon.date) || !Number.isFinite(coupon.valueFx ?? 0) || (coupon.valueFx ?? 0) < 0) {
      return { params: null, error: "Проверьте график купонов (даты и суммы в валюте)" };
    }
  }
  return {
    params: {
      quantity: qty, faceValueFx: face, faceUnit: form.faceUnit,
      buyPricePercent: buyPrice, sellPricePercent: sellPrice,
      buyDate: form.buyDate, sellDate: form.sellDate,
      buyFxRate: buyFx, sellFxRate: sellFx,
      coupons: form.coupons.map((c) => ({ date: c.date, valueFx: c.valueFx ?? 0 })),
      buyNkdFx: buyNkd, sellNkdFx: sellNkd, brokerCommissionPercent: comm,
      taxMode: form.taxMode, showDetails: true,
    },
    error: null,
  };
}
