/**
 * @fileoverview Reactive state and validation for the bond calculator.
 * Keeps BondCalculator.vue under the 300-line limit (AGENTS.md §6.1).
 */

import { ref } from "vue";
import {
  calculateBond,
  type BondParams,
  type BondResult,
  type CouponFrequency,
} from "@shared/bonds";
import { formatInputNumber, parseFormattedNumber } from "@shared/format";

const DEFAULTS = {
  quantity: "10",
  faceValue: "1 000",
  buyPricePercent: "100",
  sellPricePercent: "100",
  couponRate: "16",
  couponsPerYear: 2,
  holdingMonths: "12",
  buyNkd: "0",
  sellNkd: "0",
  brokerCommissionPercent: "0.3",
} as const;

const MAX_PRICE_PERCENT = 1000;
const MAX_HOLDING_MONTHS = 600;
const MAX_COMMISSION_PERCENT = 100;

function isCouponFrequency(value: number): value is CouponFrequency {
  return value === 1 || value === 2 || value === 4 || value === 12;
}

function parseDecimal(raw: string): number {
  return parseFloat(raw.replace(",", ".").replace(/\s/g, ""));
}

export function useBondCalculator() {
  const quantity = ref<string>(DEFAULTS.quantity);
  const faceValue = ref<string>(DEFAULTS.faceValue);
  const buyPricePercent = ref<string>(DEFAULTS.buyPricePercent);
  const sellPricePercent = ref<string>(DEFAULTS.sellPricePercent);
  const couponRate = ref<string>(DEFAULTS.couponRate);
  const couponsPerYear = ref<number>(DEFAULTS.couponsPerYear);
  const holdingMonths = ref<string>(DEFAULTS.holdingMonths);
  const buyNkd = ref<string>(DEFAULTS.buyNkd);
  const sellNkd = ref<string>(DEFAULTS.sellNkd);
  const brokerCommissionPercent = ref<string>(DEFAULTS.brokerCommissionPercent);
  const noTax = ref(false);
  const showDetails = ref(false);

  const errorMessage = ref("");
  const result = ref<BondResult | null>(null);
  const isModalOpen = ref(false);

  /** Thousands-separated integer input; returns the formatted value for the template. */
  function onAmountInput(event: Event): string {
    const input = event.target as HTMLInputElement;
    formatInputNumber(input);
    return input.value;
  }

  /** Decimal input: comma → dot, digits and one dot only. */
  function onDecimalInput(event: Event): string {
    const input = event.target as HTMLInputElement;
    let value = input.value.replace(",", ".").replace(/[^\d.]/g, "");
    const parts = value.split(".");
    if (parts.length > 2) value = parts[0] + "." + parts.slice(1).join("");
    input.value = value;
    return value;
  }

  function fail(message: string): null {
    errorMessage.value = message;
    return null;
  }

  function validate(): BondParams | null {
    const qty = parseInt(quantity.value, 10);
    if (isNaN(qty) || qty < 1) {
      return fail("Количество облигаций должно быть целым числом не меньше 1");
    }

    const face = parseFormattedNumber(faceValue.value);
    if (isNaN(face) || face <= 0) return fail("Введите корректный номинал");

    const buyPrice = parseDecimal(buyPricePercent.value);
    if (isNaN(buyPrice) || buyPrice <= 0 || buyPrice > MAX_PRICE_PERCENT) {
      return fail("Цена покупки должна быть больше 0% и не выше 1000%");
    }

    const sellPrice = parseDecimal(sellPricePercent.value);
    if (isNaN(sellPrice) || sellPrice < 0 || sellPrice > MAX_PRICE_PERCENT) {
      return fail("Цена продажи должна быть от 0% до 1000%");
    }

    const coupon = parseDecimal(couponRate.value);
    if (isNaN(coupon) || coupon < 0) {
      return fail("Ставка купона не может быть отрицательной");
    }

    const frequency = Number(couponsPerYear.value);
    if (!isCouponFrequency(frequency)) {
      return fail("Выберите частоту выплат: 1, 2, 4 или 12 в год");
    }

    const months = parseInt(holdingMonths.value, 10);
    if (isNaN(months) || months < 1 || months > MAX_HOLDING_MONTHS) {
      return fail("Срок удержания — целое число от 1 до 600 месяцев");
    }

    const buyNkdValue = parseFormattedNumber(buyNkd.value);
    const sellNkdValue = parseFormattedNumber(sellNkd.value);
    if (isNaN(buyNkdValue) || buyNkdValue < 0 || isNaN(sellNkdValue) || sellNkdValue < 0) {
      return fail("НКД не может быть отрицательным");
    }

    const commission = parseDecimal(brokerCommissionPercent.value);
    if (isNaN(commission) || commission < 0 || commission >= MAX_COMMISSION_PERCENT) {
      return fail("Комиссия брокера должна быть от 0% до 99,99%");
    }

    return {
      quantity: qty,
      faceValue: face,
      buyPricePercent: buyPrice,
      sellPricePercent: sellPrice,
      couponRate: coupon,
      couponsPerYear: frequency,
      holdingMonths: months,
      buyNkd: buyNkdValue,
      sellNkd: sellNkdValue,
      brokerCommissionPercent: commission,
      noTax: noTax.value,
      showDetails: showDetails.value,
    };
  }

  function calculate(): void {
    const params = validate();
    if (!params) return;

    errorMessage.value = "";
    const next = calculateBond(params);
    result.value = next;
    isModalOpen.value = next.events.length > 0;
  }

  function reset(): void {
    quantity.value = DEFAULTS.quantity;
    faceValue.value = DEFAULTS.faceValue;
    buyPricePercent.value = DEFAULTS.buyPricePercent;
    sellPricePercent.value = DEFAULTS.sellPricePercent;
    couponRate.value = DEFAULTS.couponRate;
    couponsPerYear.value = DEFAULTS.couponsPerYear;
    holdingMonths.value = DEFAULTS.holdingMonths;
    buyNkd.value = DEFAULTS.buyNkd;
    sellNkd.value = DEFAULTS.sellNkd;
    brokerCommissionPercent.value = DEFAULTS.brokerCommissionPercent;
    noTax.value = false;
    showDetails.value = false;
    errorMessage.value = "";
    result.value = null;
    isModalOpen.value = false;
  }

  function closeModal(): void {
    isModalOpen.value = false;
  }

  return {
    quantity,
    faceValue,
    buyPricePercent,
    sellPricePercent,
    couponRate,
    couponsPerYear,
    holdingMonths,
    buyNkd,
    sellNkd,
    brokerCommissionPercent,
    noTax,
    showDetails,
    errorMessage,
    result,
    isModalOpen,
    onAmountInput,
    onDecimalInput,
    calculate,
    reset,
    closeModal,
  };
}
