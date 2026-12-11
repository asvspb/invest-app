/**
 * @fileoverview Reactive state and validation for the bond calculator v2.
 * Dates + editable coupon schedule + MOEX ISS autoload. No DOM reads.
 */

import { computed, onMounted, onUnmounted, ref } from "vue";
import { calculateBondV2, type BondParamsV2, type BondResultV2 } from "@shared/bonds-v2";
import { generateCouponSchedule } from "@shared/bond-schedule";
import { addYearsIso, isIsoDate, parseDecimalInput } from "@shared/bond-dates";
import type { BondCouponItem, BondIssDetails } from "@shared/types";
import { couponsPerYearFromPeriod } from "@shared/bond-moex";
import { formatInputNumber, formatNumber, parseFormattedNumber } from "@shared/format";
import { useBondAutoload } from "./useBondAutoload";
import { useBondReinvestForm } from "./useBondReinvestForm";
import { useBondLadderStore } from "../bond-ladder-store";
import { buildManualRungDraft } from "./bond-manual-draft";

const DEFAULTS = {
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

const MAX_PRICE_PERCENT = 1000;
const MAX_COMMISSION_PERCENT = 100;

function todayIso(): string {
  return new Date().toLocaleDateString("sv-SE");
}

export function useBondCalculator() {
  const quantity = ref<string>(DEFAULTS.quantity);
  const faceValue = ref<string>(DEFAULTS.faceValue);
  const buyPricePercent = ref<string>(DEFAULTS.buyPricePercent);
  const sellPricePercent = ref<string>(DEFAULTS.sellPricePercent);
  const buyDate = ref<string>(todayIso());
  const sellDate = ref<string>(addYearsIso(todayIso(), 1));
  const coupons = ref<BondCouponItem[]>([]);
  const couponRate = ref<string>(DEFAULTS.couponRate);
  const couponsPerYear = ref<number>(DEFAULTS.couponsPerYear);
  const buyNkd = ref<string>(DEFAULTS.buyNkd);
  const sellNkd = ref<string>(DEFAULTS.sellNkd);
  const brokerCommissionPercent = ref<string>(DEFAULTS.brokerCommissionPercent);
  const noTax = ref(false);

  const errorMessage = ref("");
  const result = ref<BondResultV2 | null>(null);
  const isModalOpen = ref(false);

  const autoload = useBondAutoload();
  const { upsertManualRung } = useBondLadderStore();
  const {
    reinvestMode, reinvestRatePercent, yieldShiftPp, reinvestError,
    validateReinvest, setYieldShiftPreset, resetReinvest,
  } = useBondReinvestForm("bond");
  const { searchQuery, candidates, isSearching, isLoadingDetails, autoloadError, loadedBond,
    isStale, searchBonds, selectBond, clearAutoload } = autoload;

  const warnings = computed<string[]>(() => {
    const list: string[] = [];
    const validDates = coupons.value.map((c) => c.date).filter(isIsoDate).sort();
    const lastCoupon = validDates[validDates.length - 1];
    if (lastCoupon !== undefined && lastCoupon < sellDate.value) {
      list.push(`График купонов заканчивается ${lastCoupon}: после этой даты выплаты неизвестны`);
    }
    const bond = loadedBond.value;
    if (bond?.hasAmortization) {
      list.push("Амортизация номинала не моделируется — расчёт приблизительный");
    }
    if (bond?.hasUnknownCoupons) {
      list.push("Часть купонов с неизвестной суммой пропущена");
    }
    if (bond?.offerDate !== null && bond?.offerDate !== undefined
      && bond.offerDate > buyDate.value && bond.offerDate <= sellDate.value) {
      list.push(`В периоде есть оферта: ${bond.offerDate}`);
    }
    if (isStale.value) {
      list.push("Данные MOEX ISS взяты из кеша и могут быть устаревшими");
    }
    return list;
  });

  const isUnsupportedCurrency = computed(() => {
    const bond = loadedBond.value;
    if (!bond) return false;
    if (bond.boardId === "TQOY") return true;
    return !!bond.faceUnit && bond.faceUnit !== "SUR" && bond.faceUnit !== "RUB";
  });

  const assetClassLabel = computed(() => {
    const bond = loadedBond.value;
    if (!bond) return "";
    if (isUnsupportedCurrency.value) return `Замещающая (${bond.faceUnit ?? "валюта"})`;
    return bond.boardId === "TQOB" ? "ОФЗ" : "Корпоративная (RUB)";
  });

  function applyBond(bond: BondIssDetails): void {
    faceValue.value = formatNumber(bond.faceValue);
    if (bond.pricePercent !== null) buyPricePercent.value = String(bond.pricePercent);
    if (bond.matDate !== null && bond.matDate > buyDate.value) sellDate.value = bond.matDate;
    if (bond.accruedInt > 0 && buyDate.value === todayIso()) {
      buyNkd.value = String(bond.accruedInt);
    }
    if (bond.couponPercent !== null && bond.couponPercent > 0) {
      couponRate.value = String(bond.couponPercent);
    }
    const perYear = couponsPerYearFromPeriod(bond.couponPeriodDays);
    if (perYear !== null) couponsPerYear.value = perYear;
    coupons.value = bond.coupons.map((coupon) => ({ ...coupon }));
  }

  async function loadBond(secid: string): Promise<void> {
    const bond = await selectBond(secid);
    if (bond !== null) applyBond(bond);
  }

  function onAmountInput(event: Event): string {
    const input = event.target as HTMLInputElement;
    formatInputNumber(input);
    return input.value;
  }

  function onDecimalInput(event: Event): string {
    const input = event.target as HTMLInputElement;
    let value = input.value.replace(",", ".").replace(/[^\d.]/g, "");
    const parts = value.split(".");
    if (parts.length > 2) value = parts[0] + "." + parts.slice(1).join("");
    input.value = value;
    return value;
  }

  function addCoupon(): void {
    coupons.value = [...coupons.value, { date: sellDate.value, valueRub: 0 }];
  }

  function updateCoupon(index: number, next: BondCouponItem): void {
    coupons.value = coupons.value.map((coupon, i) => (i === index ? next : coupon));
  }

  function removeCoupon(index: number): void {
    coupons.value = coupons.value.filter((_, i) => i !== index);
  }

  function generateCoupons(): void {
    // A loaded ISS schedule is authoritative; generation would silently replace it.
    if (loadedBond.value !== null) return;
    coupons.value = generateCouponSchedule(
      parseFormattedNumber(faceValue.value),
      parseDecimalInput(couponRate.value),
      Number(couponsPerYear.value),
      buyDate.value,
      sellDate.value,
    );
  }

  /** strict = кнопка «Рассчитать» (пишет ошибку); тихий пересчёт ошибку не пишет. */
  function validate(strict: boolean): BondParamsV2 | null {
    const fail = (message: string): null => {
      if (strict) errorMessage.value = message;
      return null;
    };
    if (isUnsupportedCurrency.value) {
      return fail(`Замещающая / валютная облигация (${loadedBond.value?.faceUnit ?? "валюта"}): калькулятор поддерживает только рублёвые ОФЗ и корпораты`);
    }
    const qty = parseFormattedNumber(quantity.value);
    if (isNaN(qty) || qty < 1) return fail("Количество облигаций должно быть целым числом не меньше 1");

    const face = parseFormattedNumber(faceValue.value);
    if (isNaN(face) || face <= 0) return fail("Введите корректный номинал");

    const buyPrice = parseDecimalInput(buyPricePercent.value);
    if (isNaN(buyPrice) || buyPrice <= 0 || buyPrice > MAX_PRICE_PERCENT) {
      return fail("Цена покупки должна быть больше 0% и не выше 1000%");
    }

    const sellPrice = parseDecimalInput(sellPricePercent.value);
    if (isNaN(sellPrice) || sellPrice < 0 || sellPrice > MAX_PRICE_PERCENT) {
      return fail("Цена продажи должна быть от 0% до 1000%");
    }

    if (!isIsoDate(buyDate.value) || !isIsoDate(sellDate.value)) {
      return fail("Укажите корректные даты покупки и продажи");
    }
    if (sellDate.value <= buyDate.value) {
      return fail("Дата продажи должна быть позже даты покупки");
    }

    const buyNkdValue = parseDecimalInput(buyNkd.value);
    const sellNkdValue = parseDecimalInput(sellNkd.value);
    if (isNaN(buyNkdValue) || buyNkdValue < 0 || isNaN(sellNkdValue) || sellNkdValue < 0) {
      return fail("НКД не может быть отрицательным");
    }

    for (const coupon of coupons.value) {
      if (!isIsoDate(coupon.date)) return fail("В графике купонов есть некорректная дата");
      if (!Number.isFinite(coupon.valueRub) || coupon.valueRub < 0) {
        return fail("Сумма купона не может быть отрицательной");
      }
    }

    const commission = parseDecimalInput(brokerCommissionPercent.value);
    if (isNaN(commission) || commission < 0 || commission >= MAX_COMMISSION_PERCENT) {
      return fail("Комиссия брокера должна быть от 0% до 99,99%");
    }

    const reinvest = validateReinvest();
    if (reinvest === null) {
      return fail(reinvestError.value || "Проверьте параметры реинвестирования");
    }

    function onOpenBondEvent(event: Event): void {
    const secid = (event as CustomEvent<{ secid?: string }>).detail?.secid;
    if (secid) void loadBond(secid);
  }

  onMounted(() => window.addEventListener("bond:open", onOpenBondEvent));
  onUnmounted(() => window.removeEventListener("bond:open", onOpenBondEvent));

  return {
      quantity: qty,
      faceValue: face,
      buyPricePercent: buyPrice,
      sellPricePercent: sellPrice,
      buyDate: buyDate.value,
      sellDate: sellDate.value,
      coupons: coupons.value.map((coupon) => ({ ...coupon })),
      buyNkd: buyNkdValue,
      sellNkd: sellNkdValue,
      brokerCommissionPercent: commission,
      noTax: noTax.value,
      showDetails: true, // события для модалки «Детали расчёта» считаются всегда
      reinvest,
    };
  }

  function calculate(): void {
    const params = validate(true);
    if (params === null) return;
    errorMessage.value = "";
    result.value = calculateBondV2(params);
    // Модалка открывается ТОЛЬКО кнопкой «Детали расчёта» — никогда сама.
  }

  /** Тихий автопересчёт при вводе: валидно → результат, иначе без красной ошибки. */
  function recalculateSilent(): void {
    const params = validate(false);
    result.value = params === null ? null : calculateBondV2(params);
    if (params !== null) errorMessage.value = "";
  }

  function openDetails(): void {
    isModalOpen.value = result.value !== null && result.value.events.length > 0;
  }

  /** Hand the current position to the ladder tab via the shared store. */
  function addToLadder(): "added" | "updated" | null {
    const params = validate(true);
    if (params === null) return null;
    return upsertManualRung(buildManualRungDraft(loadedBond.value, params));
  }

  function reset(): void {
    quantity.value = DEFAULTS.quantity;
    faceValue.value = DEFAULTS.faceValue;
    buyPricePercent.value = DEFAULTS.buyPricePercent;
    sellPricePercent.value = DEFAULTS.sellPricePercent;
    buyDate.value = todayIso();
    sellDate.value = addYearsIso(todayIso(), 1);
    coupons.value = [];
    couponRate.value = DEFAULTS.couponRate;
    couponsPerYear.value = DEFAULTS.couponsPerYear;
    buyNkd.value = DEFAULTS.buyNkd;
    sellNkd.value = DEFAULTS.sellNkd;
    brokerCommissionPercent.value = DEFAULTS.brokerCommissionPercent;
    noTax.value = false;
    resetReinvest();
    errorMessage.value = "";
    result.value = null;
    isModalOpen.value = false;
    clearAutoload();
  }

  function onOpenBondEvent(event: Event): void {
    const secid = (event as CustomEvent<{ secid?: string }>).detail?.secid;
    if (secid) void loadBond(secid);
  }

  onMounted(() => window.addEventListener("bond:open", onOpenBondEvent));
  onUnmounted(() => window.removeEventListener("bond:open", onOpenBondEvent));

  return {
    quantity, faceValue, buyPricePercent, sellPricePercent, buyDate, sellDate,
    coupons, couponRate, couponsPerYear, buyNkd, sellNkd, brokerCommissionPercent, noTax,
    errorMessage, result, isModalOpen,
    reinvestMode, reinvestRatePercent, yieldShiftPp, reinvestError, setYieldShiftPreset,
    searchQuery, candidates, isSearching, isLoadingDetails, autoloadError, loadedBond, warnings,
    onAmountInput, onDecimalInput, searchBonds, loadBond, clearAutoload,
    addCoupon, updateCoupon, removeCoupon, generateCoupons,
    isUnsupportedCurrency, assetClassLabel,
    calculate, recalculateSilent, openDetails, addToLadder, reset,
  };
}
