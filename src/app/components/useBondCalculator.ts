/**
 * @fileoverview Reactive state and validation for the bond calculator v2.
 * Dates + editable coupon schedule + MOEX ISS autoload (TD-60: флоатеры и защита
 * от тихой перезаписи). No DOM reads. ТЗ: docs/ai/spec-td60-bond-floater-coupons.md.
 */

import { computed, onMounted, onUnmounted, ref } from "vue";
import { calculateBondV2, type BondResultV2 } from "@shared/bonds-v2";
import {
  BOND_COUPON_UI_TEXT, buildBondWarnings, canGenerateCoupons,
  generateCouponSchedule, generateEstimatedCoupons,
} from "@shared/bond-schedule";
import { validateBondForm } from "@shared/bond-form-validate";
import { addYearsIso } from "@shared/bond-dates";
import type { BondCouponItem, BondIssDetails } from "@shared/types";
import { couponsPerYearFromPeriod } from "@shared/bond-moex";
import { formatInputNumber, formatNumber, parseFormattedNumber } from "@shared/format";
import { parseDecimalInput } from "@shared/bond-dates";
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

  const canGenerate = computed((): boolean =>
    canGenerateCoupons(loadedBond.value, buyDate.value, sellDate.value));
  const estimatedCouponsActive = ref(false);
  const hasCustomCoupons = ref(false);
  interface PendingOverwrite { bond: BondIssDetails; stale: boolean }
  const pendingBondOverwrite = ref<PendingOverwrite | null>(null);
  const isSameSecidPending = computed((): boolean =>
    pendingBondOverwrite.value !== null && loadedBond.value?.secid === pendingBondOverwrite.value.bond.secid);

  const warnings = computed<string[]>(() => buildBondWarnings({
    coupons: coupons.value,
    buyDate: buyDate.value,
    sellDate: sellDate.value,
    hasAmortization: loadedBond.value?.hasAmortization ?? false,
    hasUnknownCoupons: loadedBond.value?.hasUnknownCoupons ?? false,
    offerDate: loadedBond.value?.offerDate ?? null,
    isStale: isStale.value,
    estimatedCouponsActive: estimatedCouponsActive.value,
    canGenerate: canGenerate.value,
  }));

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

  function applyBond(bond: BondIssDetails, stale: boolean, replaceCoupons: boolean): void {
    loadedBond.value = bond;
    isStale.value = stale;
    faceValue.value = formatNumber(bond.faceValue);
    if (bond.pricePercent !== null) buyPricePercent.value = String(bond.pricePercent);
    if (bond.matDate !== null && bond.matDate > buyDate.value) sellDate.value = bond.matDate;
    if (bond.accruedInt > 0 && buyDate.value === todayIso()) buyNkd.value = String(bond.accruedInt);
    if (bond.couponPercent !== null && bond.couponPercent > 0) couponRate.value = String(bond.couponPercent);
    const perYear = couponsPerYearFromPeriod(bond.couponPeriodDays);
    if (perYear !== null) couponsPerYear.value = perYear;
    if (replaceCoupons) {
      coupons.value = bond.coupons.map((coupon) => ({ ...coupon }));
      estimatedCouponsActive.value = false;
      hasCustomCoupons.value = false;
    }
  }

  async function loadBond(secid: string): Promise<void> {
    if (hasCustomCoupons.value) {
      // TD-60 P1: не мутируем loadedBond/isStale до решения пользователя (баннер решает).
      const data = await selectBond(secid, false);
      if (data !== null) pendingBondOverwrite.value = data;
      return;
    }
    const data = await selectBond(secid);
    if (data !== null) applyBond(data.bond, data.stale, true);
  }

  function confirmOverwriteAll(): void {
    if (pendingBondOverwrite.value === null) return;
    const data = pendingBondOverwrite.value;
    pendingBondOverwrite.value = null;
    hasCustomCoupons.value = false;
    applyBond(data.bond, data.stale, true);
  }

  /** «Обновить цену, оставить купоны» — только для той же бумаги (спека §1). */
  function confirmKeepCoupons(): void {
    if (pendingBondOverwrite.value === null) return;
    const data = pendingBondOverwrite.value;
    applyBond(data.bond, data.stale, false);
    pendingBondOverwrite.value = null;
  }

  function cancelBondOverwrite(): void {
    pendingBondOverwrite.value = null;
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
    hasCustomCoupons.value = true;
    estimatedCouponsActive.value = false;
  }

  function updateCoupon(index: number, next: BondCouponItem): void {
    coupons.value = coupons.value.map((coupon, i) => (i === index ? next : coupon));
    hasCustomCoupons.value = true;
  }

  function removeCoupon(index: number): void {
    coupons.value = coupons.value.filter((_, i) => i !== index);
    hasCustomCoupons.value = true;
  }

  function generateCoupons(): void {
    if (!canGenerate.value) return;
    const bond = loadedBond.value;
    if (bond === null) {
      coupons.value = generateCouponSchedule(
        parseFormattedNumber(faceValue.value),
        parseDecimalInput(couponRate.value),
        Number(couponsPerYear.value),
        buyDate.value,
        sellDate.value,
      );
      return;
    }
    // TD-60: база — неизменяемый график ISS; расчётные купоны достраиваются после факта.
    const res = generateEstimatedCoupons({
      baseCoupons: bond.coupons,
      buyDate: buyDate.value,
      sellDate: sellDate.value,
      faceValue: parseFormattedNumber(faceValue.value),
      couponRate: parseDecimalInput(couponRate.value),
      couponsPerYear: Number(couponsPerYear.value),
      couponPeriodDays: bond.couponPeriodDays,
      nextCouponDate: bond.nextCouponDate ?? null,
      nextCouponValue: bond.nextCouponValue ?? null,
    });
    coupons.value = res.coupons;
    hasCustomCoupons.value = true;
    estimatedCouponsActive.value = res.estimatedCount > 0;
  }

  /** strict = кнопка «Рассчитать» (пишет ошибку); тихий пересчёт ошибку не пишет. */
  function validate(strict: boolean): ReturnType<typeof validateBondForm>["params"] {
    const { params, error } = validateBondForm({
      quantity: quantity.value, faceValue: faceValue.value,
      buyPricePercent: buyPricePercent.value, sellPricePercent: sellPricePercent.value,
      buyDate: buyDate.value, sellDate: sellDate.value, coupons: coupons.value,
      buyNkd: buyNkd.value, sellNkd: sellNkd.value,
      brokerCommissionPercent: brokerCommissionPercent.value, noTax: noTax.value,
      unsupportedCurrency: isUnsupportedCurrency.value,
      faceUnitLabel: loadedBond.value?.faceUnit ?? "валюта",
      reinvest: validateReinvest(), reinvestError: reinvestError.value,
    });
    if (strict && params === null) errorMessage.value = error ?? "";
    return params;
  }

  function calculate(): void {
    const params = validate(true);
    if (params === null) return;
    errorMessage.value = "";
    result.value = calculateBondV2(params);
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
    hasCustomCoupons.value = false;
    estimatedCouponsActive.value = false;
    pendingBondOverwrite.value = null;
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
    canGenerate, estimatedCouponsActive, hasCustomCoupons, BOND_COUPON_UI_TEXT,
    pendingBondOverwrite, isSameSecidPending,
    confirmOverwriteAll, confirmKeepCoupons, cancelBondOverwrite,
    isUnsupportedCurrency, assetClassLabel,
    calculate, recalculateSilent, openDetails, addToLadder, reset,
  };
}
