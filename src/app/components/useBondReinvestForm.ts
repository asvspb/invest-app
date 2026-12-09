/**
 * @fileoverview Reactive state for coupon reinvestment (TD-16), reused by the
 * bond calculator (stage 1) and the ladder (stage 2). No DOM reads.
 */

import { onMounted, ref } from "vue";
import { parseDecimalInput } from "@shared/bond-dates";
import type { BondReinvestConfig, BondReinvestMode } from "@shared/bond-reinvest";
import type { LadderReinvestConfig } from "@shared/bond-ladder-reinvest";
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

  function parseShift(): number | null {
    const shift = parseDecimalInput(yieldShiftPp.value);
    if (Number.isNaN(shift) || shift < MIN_SHIFT_PP || shift > MAX_SHIFT_PP) {
      return fail(`Сдвиг доходности должен быть от ${MIN_SHIFT_PP} до ${MAX_SHIFT_PP} п.п.`);
    }
    return shift;
  }

  function parseBufferRate(): number | null {
    const rate = parseDecimalInput(reinvestRatePercent.value);
    if (Number.isNaN(rate) || rate < 0 || rate > MAX_BUFFER_RATE) {
      return fail(`Ставка буфера должна быть от 0% до ${MAX_BUFFER_RATE}%`);
    }
    return rate;
  }

  /** Bond calculator config (stage 1 modes). */
  function validateReinvest(): BondReinvestConfig | null {
    reinvestError.value = "";
    if (reinvestMode.value === "none") {
      return { mode: "none", reinvestRatePercent: 0, yieldShiftPp: 0 };
    }
    if (reinvestMode.value === "nearest_rung") {
      return fail("Режим ближайшей ступени доступен только в лестнице");
    }
    if (reinvestMode.value === "buffer") {
      const rate = parseBufferRate();
      return rate === null ? null : { mode: "buffer", reinvestRatePercent: rate, yieldShiftPp: 0 };
    }
    const shift = parseShift();
    return shift === null ? null : { mode: "same_bond", reinvestRatePercent: 0, yieldShiftPp: shift };
  }

  /** Ladder config (stage 2 modes: "buffer" and "nearest_rung"). */
  function validateLadderReinvest(): LadderReinvestConfig | null {
    reinvestError.value = "";
    if (reinvestMode.value === "none") {
      return { mode: "none", reinvestRatePercent: 0, yieldShiftPp: 0 };
    }
    if (reinvestMode.value === "buffer") {
      const rate = parseBufferRate();
      return rate === null ? null : { mode: "buffer", reinvestRatePercent: rate, yieldShiftPp: 0 };
    }
    if (reinvestMode.value !== "nearest_rung") {
      return fail("Режим докупки этой же ОФЗ доступен только в калькуляторе облигаций");
    }
    const shift = parseShift();
    return shift === null ? null : { mode: "nearest_rung", reinvestRatePercent: 0, yieldShiftPp: shift };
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
    validateLadderReinvest,
    setYieldShiftPreset,
    resetReinvest,
  };
}
