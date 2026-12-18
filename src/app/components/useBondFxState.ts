/**
 * @fileoverview FX-состояние калькулятора облигаций: детекция валютной/замещающей
 * бумаги, автозагрузка курса ЦБ, пересчёт НКД ₽→валюта, налоговый режим,
 * расчёт fxResult и таблицы сценариев курса. Вынесено из useBondCalculator.
 */

import { computed, ref, watch, type Ref } from "vue";
import { apiRequestJson } from "../api-client";
import { formatDecimal } from "@shared/format";
import type { BondCouponItem, BondIssDetails, CbrRatesResponse } from "@shared/types";
import {
  BOND_FX_UI_TEXT, buildFxScenarios, calculateFxBond, isFxBond, isRubSettlementCurrency,
  type FxBondResult, type FxBondTaxMode, type FxScenarioRow,
} from "@shared/bond-fx";
import { buildFxBondParams } from "./bond-fx-form";

const CBR_RATES_TIMEOUT_MS = 8_000;

export interface BondFxFormRefs {
  quantity: Ref<string>; faceValue: Ref<string>; buyPricePercent: Ref<string>;
  sellPricePercent: Ref<string>; buyDate: Ref<string>; sellDate: Ref<string>;
  buyNkd: Ref<string>; sellNkd: Ref<string>; brokerCommissionPercent: Ref<string>;
  coupons: Ref<BondCouponItem[]>; loadedBond: Ref<BondIssDetails | null>;
}

export function useBondFxState(form: BondFxFormRefs) {
  const buyFxRate = ref("");
  const sellFxRate = ref("");
  const taxMode = ref<FxBondTaxMode>("regular");
  const fxRateDate = ref<string | null>(null);
  const isLoadingFxRate = ref(false);
  const fxRateError = ref("");
  const nkdNote = ref("");
  const fxResult = ref<FxBondResult | null>(null);
  const fxScenarios = ref<FxScenarioRow[]>([]);
  const sellManual = ref(false);
  let lastAutoSell = "";
  let requestId = 0;

  const isFxMode = computed(() => isFxBond(form.loadedBond.value?.faceUnit));
  const currencyLabel = computed(() => {
    const bond = form.loadedBond.value;
    return isFxMode.value && bond ? bond.faceUnit : "₽";
  });
  const settlementLabel = computed(() => {
    const bond = form.loadedBond.value;
    return !isFxMode.value || !bond ? "₽" : isRubSettlementCurrency(bond.currencyId) ? "₽" : bond.faceUnit;
  });

  watch(sellFxRate, (value) => {
    if (value.trim() !== "" && value !== lastAutoSell) sellManual.value = true;
  });

  function resetFx(): void {
    requestId += 1;
    buyFxRate.value = "";
    sellFxRate.value = "";
    taxMode.value = "regular";
    fxRateDate.value = null;
    isLoadingFxRate.value = false;
    fxRateError.value = "";
    nkdNote.value = "";
    fxResult.value = null;
    fxScenarios.value = [];
    sellManual.value = false;
    lastAutoSell = "";
  }

  async function fetchCbrRate(unit: string): Promise<number | null> {
    const code = unit.trim().toUpperCase();
    if (code === "" || code === "RUB") return null;
    const id = ++requestId;
    isLoadingFxRate.value = true;
    fxRateError.value = "";
    try {
      const data = await apiRequestJson<CbrRatesResponse>("/api/cbr-rates", {
        timeoutMs: CBR_RATES_TIMEOUT_MS,
      });
      if (id !== requestId) return null;
      const rate = data.rates?.[code];
      if (typeof rate !== "number" || !(rate > 0)) {
        fxRateError.value = BOND_FX_UI_TEXT.CBR_ERROR;
        return null;
      }
      fxRateDate.value = data.date ?? null;
      return rate;
    } catch (err) {
      if (id === requestId) fxRateError.value = BOND_FX_UI_TEXT.CBR_ERROR;
      console.warn("CBR FX rate load failed:", (err as Error).message);
      return null;
    } finally {
      if (id === requestId) isLoadingFxRate.value = false;
    }
  }
  async function loadCbrRateFor(unit: string): Promise<number | null> {
    const rate = await fetchCbrRate(unit);
    if (rate === null) return null;
    buyFxRate.value = rate.toFixed(2);
    if (!sellManual.value || sellFxRate.value.trim() === "") {
      lastAutoSell = rate.toFixed(2);
      sellFxRate.value = lastAutoSell;
    }
    return rate;
  }
  async function applyNkdForFx(bond: BondIssDetails, isToday: boolean): Promise<void> {
    nkdNote.value = "";
    if (!isFxBond(bond.faceUnit) || bond.accruedInt <= 0 || !isToday) return;
    if (!isRubSettlementCurrency(bond.currencyId)) {
      form.buyNkd.value = String(bond.accruedInt);
      return;
    }
    const rate = await loadCbrRateFor(bond.faceUnit);
    if (form.loadedBond.value?.secid !== bond.secid) return;
    if (rate === null || !(rate > 0)) {
      form.buyNkd.value = "0";
      nkdNote.value = BOND_FX_UI_TEXT.NKD_NEED_RATE;
      return;
    }
    const fxNkd = bond.accruedInt / rate;
    form.buyNkd.value = fxNkd.toFixed(2);
    nkdNote.value = `${BOND_FX_UI_TEXT.NKD_CONVERTED_PREFIX} ${formatDecimal(bond.accruedInt)} ₽ `
      + `÷ ${rate.toFixed(2)} = ${fxNkd.toFixed(2)} ${bond.faceUnit}`;
  }
  function onBondApplied(bond: BondIssDetails | null, isToday: boolean): void {
    resetFx();
    if (bond === null || !isFxBond(bond.faceUnit)) return;
    if (bond.accruedInt > 0 && isToday && isRubSettlementCurrency(bond.currencyId)) {
      form.buyNkd.value = "0";
    }
    void applyNkdForFx(bond, isToday);
  }
  function cbrButton(): void {
    const bond = form.loadedBond.value;
    if (bond && isFxBond(bond.faceUnit)) void loadCbrRateFor(bond.faceUnit);
  }

  function calculateFxFromForm(): string | null {
    const bond = form.loadedBond.value;
    if (bond === null || !isFxBond(bond.faceUnit)) return null;
    const { params, error } = buildFxBondParams({
      quantity: form.quantity.value, faceValue: form.faceValue.value,
      buyPricePercent: form.buyPricePercent.value, sellPricePercent: form.sellPricePercent.value,
      buyDate: form.buyDate.value, sellDate: form.sellDate.value,
      buyFxRate: buyFxRate.value, sellFxRate: sellFxRate.value,
      buyNkd: form.buyNkd.value, sellNkd: form.sellNkd.value,
      brokerCommissionPercent: form.brokerCommissionPercent.value,
      coupons: form.coupons.value, faceUnit: bond.faceUnit, taxMode: taxMode.value,
    });
    if (params === null) {
      fxResult.value = null;
      fxScenarios.value = [];
      return error;
    }
    fxResult.value = calculateFxBond(params);
    fxScenarios.value = buildFxScenarios(params);
    return null;
  }

  return {
    isFxMode, currencyLabel, settlementLabel,
    buyFxRate, sellFxRate, taxMode, fxRateDate, isLoadingFxRate, fxRateError, nkdNote,
    fxResult, fxScenarios,
    loadCbrRateFor, cbrButton, onBondApplied, resetFx, calculateFxFromForm,
  };
}
