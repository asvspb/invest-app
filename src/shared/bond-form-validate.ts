/**
 * @fileoverview Чистая валидация формы калькулятора облигаций v2 (вынесено из
 * useBondCalculator ради бюджета строк). Без DOM; пороги — именованные константы.
 */

import type { BondParamsV2 } from "./bonds-v2";
import type { BondReinvestConfig } from "./bond-reinvest";
import { isIsoDate, parseDecimalInput } from "./bond-dates";
import { parseFormattedNumber } from "./format";
import type { BondCouponItem } from "./types";

const MAX_PRICE_PERCENT = 1000;
const MAX_COMMISSION_PERCENT = 100;

export interface BondFormInput {
  quantity: string;
  faceValue: string;
  buyPricePercent: string;
  sellPricePercent: string;
  buyDate: string;
  sellDate: string;
  coupons: BondCouponItem[];
  buyNkd: string;
  sellNkd: string;
  brokerCommissionPercent: string;
  noTax: boolean;
  unsupportedCurrency: boolean;
  faceUnitLabel: string;
  reinvest: BondReinvestConfig | null;
  reinvestError: string;
}

export interface BondFormValidation {
  params: BondParamsV2 | null;
  error: string | null;
}

/** Пороги и сообщения формы; null params + error = провалидироваться не удалось. */
export function validateBondForm(input: BondFormInput): BondFormValidation {
  const fail = (error: string): BondFormValidation => ({ params: null, error });
  if (input.unsupportedCurrency) {
    return fail(`Замещающая / валютная облигация (${input.faceUnitLabel}): калькулятор поддерживает только рублёвые ОФЗ и корпораты`);
  }
  const qty = parseFormattedNumber(input.quantity);
  if (isNaN(qty) || qty < 1) return fail("Количество облигаций должно быть целым числом не меньше 1");

  const face = parseFormattedNumber(input.faceValue);
  if (isNaN(face) || face <= 0) return fail("Введите корректный номинал");

  const buyPrice = parseDecimalInput(input.buyPricePercent);
  if (isNaN(buyPrice) || buyPrice <= 0 || buyPrice > MAX_PRICE_PERCENT) {
    return fail("Цена покупки должна быть больше 0% и не выше 1000%");
  }

  const sellPrice = parseDecimalInput(input.sellPricePercent);
  if (isNaN(sellPrice) || sellPrice < 0 || sellPrice > MAX_PRICE_PERCENT) {
    return fail("Цена продажи должна быть от 0% до 1000%");
  }

  if (!isIsoDate(input.buyDate) || !isIsoDate(input.sellDate)) {
    return fail("Укажите корректные даты покупки и продажи");
  }
  if (input.sellDate <= input.buyDate) return fail("Дата продажи должна быть позже даты покупки");

  const buyNkdValue = parseDecimalInput(input.buyNkd);
  const sellNkdValue = parseDecimalInput(input.sellNkd);
  if (isNaN(buyNkdValue) || buyNkdValue < 0 || isNaN(sellNkdValue) || sellNkdValue < 0) {
    return fail("НКД не может быть отрицательным");
  }

  for (const coupon of input.coupons) {
    if (!isIsoDate(coupon.date)) return fail("В графике купонов есть некорректная дата");
    if (!Number.isFinite(coupon.valueRub) || coupon.valueRub < 0) {
      return fail("Сумма купона не может быть отрицательной");
    }
  }

  const commission = parseDecimalInput(input.brokerCommissionPercent);
  if (isNaN(commission) || commission < 0 || commission >= MAX_COMMISSION_PERCENT) {
    return fail("Комиссия брокера должна быть от 0% до 99,99%");
  }

  if (input.reinvest === null) {
    return fail(input.reinvestError || "Проверьте параметры реинвестирования");
  }

  return {
    params: {
      quantity: qty,
      faceValue: face,
      buyPricePercent: buyPrice,
      sellPricePercent: sellPrice,
      buyDate: input.buyDate,
      sellDate: input.sellDate,
      coupons: input.coupons.map((coupon) => ({ ...coupon })),
      buyNkd: buyNkdValue,
      sellNkd: sellNkdValue,
      brokerCommissionPercent: commission,
      noTax: input.noTax,
      showDetails: true, // события для модалки «Детали расчёта» считаются всегда
      reinvest: input.reinvest,
    },
    error: null,
  };
}

