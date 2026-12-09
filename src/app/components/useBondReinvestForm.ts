/**
 * @fileoverview Reactive state for coupon reinvestment (TD-16), reused by the
 * bond calculator (stage 1) and the ladder (stage 2). No DOM reads.
 */

import { onMounted, ref } from "vue";
import { parseDecimalInput } from "@shared/bond-dates";
import type { BondReinvestConfig, BondReinvestMode } from "@shared/bond-reinvest";
import { fetchCbrRateValue } from "../../cbr";

export type ReinvestFormMode = BondReinvestMode | "nearest_rung";

const DEFAULT_BUFFER_RATE = "14";
const DEFAULT_YIELD_SHIFT = "0";
const MIN_SHIFT_PP = -20;
const MAX_SHIFT_PP = 30;
const MAX_BUFFER_RATE = 100;

export function useBondReinvestForm(variant: "bond" | "ladder") {
  const reinvestMode = ref<ReinvestFormMode>("none");
  const reinvestRatePercent = ref<string>(DEFAULT_BUFFER_RATE);
  const yieldShiftPp = ref<string>(DEFAULT_YIELD_SHIFT);
  const reinvestError = ref("");

  onMounted(async () => {
    try {
      const rate = await fetchCbrRateValue();
      if (Number.isFinite(rate) && rate > 0 && reinvestRatePercent.value === DEFAULT_BUFFER_RATE) {
        reinvestRatePercent.value = String(rate);
      }
    } catch (error) {
      // Network unavailable — keep the 14% fallback from the spec.
      console.warn("CBR key rate unavailable, buffer rate stays at default", error);
    }
  });

  function fail(message: string): null {
    reinvestError.value = message;
    return null;
  }

  function validateReinvest(): BondReinvestConfig | null {
    reinvestError.value = "";
    if (reinvestMode.value === "none") {
      return { mode: "none", reinvestRatePercent: 0, yieldShiftPp: 0 };
    }
    if (reinvestMode.value === "nearest_rung") {
      return fail("Режим лестницы подключается на втором этапе");
    }
    if (reinvestMode.value === "buffer") {
      const rate = parseDecimalInput(reinvestRatePercent.value);
      if (Number.isNaN(rate) || rate < 0 || rate > MAX_BUFFER_RATE) {
        return fail(`Ставка буфера должна быть от 0% до ${MAX_BUFFER_RATE}%`);
      }
      return { mode: "buffer", reinvestRatePercent: rate, yieldShiftPp: 0 };
    }
    const shift = parseDecimalInput(yieldShiftPp.value);
    if (Number.isNaN(shift) || shift < MIN_SHIFT_PP || shift > MAX_SHIFT_PP) {
      return fail(`Сдвиг доходности должен быть от ${MIN_SHIFT_PP} до ${MAX_SHIFT_PP} п.п.`);
    }
    return { mode: "same_bond", reinvestRatePercent: 0, yieldShiftPp: shift };
  }

  function setYieldShiftPreset(shift: number): void {
    yieldShiftPp.value = String(shift);
  }

  function resetReinvest(): void {
    reinvestMode.value = "none";
    reinvestRatePercent.value = DEFAULT_BUFFER_RATE;
    yieldShiftPp.value = DEFAULT_YIELD_SHIFT;
    reinvestError.value = "";
  }

  return {
    variant,
    reinvestMode,
    reinvestRatePercent,
    yieldShiftPp,
    reinvestError,
    validateReinvest,
    setYieldShiftPreset,
    resetReinvest,
  };
}
