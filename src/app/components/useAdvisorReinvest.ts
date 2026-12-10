import { computed, ref, type Ref } from "vue";
import { simulateAdvisorProjection } from "@shared/advisor-projection";
import { calcIis3MinYears } from "@shared/advisor-tax";
import type {
  AdvisorInputs,
  AdvisorProjectionResult,
  AdvisorReinvestConfig,
  AdvisorReinvestMode,
  Allocation,
} from "@shared/advisor-types";
import { DEFAULT_MU_INPUTS } from "@shared/portfolio-mu";

export const DEFAULT_IIS_OPEN_YEAR = 2026;
export const DEFAULT_YIELD_SHIFT = "0";
export const SHIFT_PRESETS = [-2, 0, 2, 4] as const;
const MIN_SHIFT_PP = -10;
const MAX_SHIFT_PP = 10;
const MIN_OPEN_YEAR = 2024;
const MAX_OPEN_YEAR = 2040;

export function useAdvisorReinvest(
  inputs: Ref<AdvisorInputs | null>,
  allocation: Ref<Allocation>,
) {
  const reinvestMode = ref<AdvisorReinvestMode>("fdm_curve");
  const yieldShiftPpRaw = ref(DEFAULT_YIELD_SHIFT);
  const iisOpenYearRaw = ref(String(DEFAULT_IIS_OPEN_YEAR));

  const reinvestConfig = computed<AdvisorReinvestConfig>(() => {
    const parsed = Number.parseFloat(yieldShiftPpRaw.value.replace(",", "."));
    const clamped = Number.isFinite(parsed)
      ? Math.min(MAX_SHIFT_PP, Math.max(MIN_SHIFT_PP, parsed))
      : 0;
    return { mode: reinvestMode.value, yieldShiftPp: clamped };
  });

  const iisOpenYear = computed<number>(() => {
    const parsed = Number.parseInt(iisOpenYearRaw.value, 10);
    if (!Number.isFinite(parsed)) return DEFAULT_IIS_OPEN_YEAR;
    return Math.min(MAX_OPEN_YEAR, Math.max(MIN_OPEN_YEAR, parsed));
  });

  const iisMinYears = computed(() => calcIis3MinYears(iisOpenYear.value));
  const iisUnlockYear = computed(() => iisOpenYear.value + iisMinYears.value);

  const projection = computed<AdvisorProjectionResult | null>(() => {
    const inp = inputs.value;
    if (!inp) return null;
    return simulateAdvisorProjection({
      allocation: allocation.value,
      capitalRub: inp.capitalRub,
      horizonYears: inp.horizonYears,
      iisRub: inp.iisRub ?? 0,
      iisOpenYear: iisOpenYear.value,
      maxKeyRateOfYearPercent: inp.maxKeyRateOfYearPercent,
      keyRatePercent: inp.keyRatePercent,
      piRub: DEFAULT_MU_INPUTS.piRub,
      annualNetWithdrawalRub: inp.annualNetWithdrawalRub,
      reinvest: reinvestConfig.value,
    });
  });

  return {
    reinvestMode,
    yieldShiftPpRaw,
    iisOpenYearRaw,
    reinvestConfig,
    iisOpenYear,
    iisMinYears,
    iisUnlockYear,
    projection,
  };
}
