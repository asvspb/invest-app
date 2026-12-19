/**
 * @fileoverview Тонкие экшены применения прогноза КС в Калькуляторе облигаций
 * (ТЗ Этап 2, watch-list useBondCalculator.ts — вынесено из композабла).
 * Прогноз КС никогда не перезаписывает ввод автоматически — только по кнопкам.
 */

import type { Ref } from "vue";
import type { BondCouponItem } from "@shared/types";
import type { EarlySaleEstimate, KeyRateFloaterSchedule } from "@shared/bond-keyrate-apply";

export interface BondKeyRateActionRefs {
  coupons: Ref<BondCouponItem[]>;
  hasCustomCoupons: Ref<boolean>;
  estimatedCouponsActive: Ref<boolean>;
  sellPricePercent: Ref<string>;
  sellNkd: Ref<string>;
}

export interface BondKeyRateActions {
  /** Кнопка «Заполнить купоны флоатера»: расчётные купоны + флаг расчётного графика. */
  applyKeyRateCoupons(schedule: KeyRateFloaterSchedule): void;
  /** Кнопка «Подставить цену и НКД продажи»: чистая цена (% ном.) и расчётный НКД. */
  applyKeyRateExitPrice(estimate: EarlySaleEstimate): void;
}

export function createBondKeyRateActions(refs: BondKeyRateActionRefs): BondKeyRateActions {
  function applyKeyRateCoupons(schedule: KeyRateFloaterSchedule): void {
    refs.coupons.value = schedule.coupons.map((coupon) => ({ ...coupon }));
    refs.hasCustomCoupons.value = true;
    refs.estimatedCouponsActive.value = schedule.estimatedCount > 0;
  }

  function applyKeyRateExitPrice(estimate: EarlySaleEstimate): void {
    refs.sellPricePercent.value = String(estimate.cleanPricePercent);
    refs.sellNkd.value = String(estimate.sellNkdRub);
  }

  return { applyKeyRateCoupons, applyKeyRateExitPrice };
}
