/**
 * @fileoverview Дефолты формы калькулятора облигаций и форматтеры ввода
 * (вынесено из useBondCalculator ради бюджета строк). No DOM reads besides event target.
 */

import { formatInputNumber } from "@shared/format";

export const BOND_FORM_DEFAULTS = {
  quantity: "10000",
  faceValue: "1 000",
  buyPricePercent: "100",
  sellPricePercent: "100",
  couponRate: "16",
  couponsPerYear: 2,
  buyNkd: "0",
  sellNkd: "0",
  brokerCommissionPercent: "0.3",
} as const;

export function todayIso(): string {
  return new Date().toLocaleDateString("sv-SE");
}

export function onAmountInput(event: Event): string {
  const input = event.target as HTMLInputElement;
  formatInputNumber(input);
  return input.value;
}

export function onDecimalInput(event: Event): string {
  const input = event.target as HTMLInputElement;
  let value = input.value.replace(",", ".").replace(/[^\d.]/g, "");
  const parts = value.split(".");
  if (parts.length > 2) value = parts[0] + "." + parts.slice(1).join("");
  input.value = value;
  return value;
}
