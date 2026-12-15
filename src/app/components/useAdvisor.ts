/**
 * @fileoverview State and computed chain for the advisor tab (stage advisor).
 * Data flows one way: refs → computed inputs → computed analytics (no manual recalc).
 */

import { computed, onMounted, onUnmounted, ref } from "vue";
import { formatNumber, parseFormattedNumber } from "@shared/format";
import {
  ASSET_CLASSES,
  PLAN_CAUTIOUS_SHARES,
  PLAN_V2_SHARES,
  PRIORITY_CHAIN_RU,
  auditAllocation,
  calcPortfolioSummary,
  normalizeAllocation,
  optimizeMaxYield,
  optimizeMinRisk,
} from "@shared/advisor-portfolio";
import { evaluateStopBinding, runStressTests } from "@shared/advisor-stress";
import { calcAdvisorTax, compareDepositsVsBonds } from "@shared/advisor-tax";
import { analyzeReframing, analyzeYieldCeiling, unleveredWorstStress } from "@shared/advisor-yield";
import { buildAdvisorReport } from "@shared/advisor-report";
import { DEFAULT_MU_INPUTS, buildExpectedReturns, muInputsFor } from "@shared/portfolio-mu";
import type { AdvisorInputs, Allocation, AssetClassId } from "@shared/advisor-types";
import { fetchCbrRateValue } from "../../cbr";
import { useAdvisorGates } from "./useAdvisorGates";
import { maxYieldOptionsFor } from "./advisor-gate-profile";
import { FALLBACK_DEFAULTS, useAdvisorProfile } from "./useAdvisorProfile";
import { useAdvisorReinvest } from "./useAdvisorReinvest";

/** Neutral public defaults; the owner's real profile comes from server env via GET /api/profile. */
export const DEFAULTS = FALLBACK_DEFAULTS;

export const INPUT_ERROR = "Проверьте поля: капитал > 0, горизонт 1–20 лет, стоп и ключевая ставка > 0";
const COPY_OK = "Скопировано ✓";
const COPY_FAIL = "Не удалось скопировать";
const COPY_LABEL = "Копировать отчёт";
const COPY_RESET_MS = 2500;
const PERCENT = 100;

const clampShare = (value: number): number => Math.max(0, Math.min(PERCENT, value));

export function useAdvisor() {
  const capitalRaw = ref(formatNumber(DEFAULTS.capital));
  const horizonRaw = ref(String(DEFAULTS.horizon));
  const stopRaw = ref(String(DEFAULTS.stop));
  const keyRateRaw = ref(String(DEFAULTS.keyRate));
  const maxKeyRateRaw = ref(String(DEFAULTS.maxKeyRate));
  const targetYieldRaw = ref(String(DEFAULTS.targetYield));
  const targetCapitalRaw = ref(formatNumber(DEFAULTS.targetCapital));
  const withdrawalRaw = ref(formatNumber(DEFAULTS.withdrawal));
  const cushionRaw = ref(formatNumber(DEFAULTS.cushion));
  const iisRaw = ref(formatNumber(DEFAULTS.iis));
  const preserveMode = ref<"real" | "nominal" | "target">(DEFAULTS.preserveMode);
  const cushionNote = ref<string>(DEFAULTS.cushionNote);
  const autobalance = ref(true);

  const allocation = ref<Allocation>({ ...PLAN_V2_SHARES });
  const rateLoading = ref(false);
  const copyLabel = ref(COPY_LABEL);
  let copyTimer: ReturnType<typeof setTimeout> | null = null;

  const inputs = computed<AdvisorInputs | null>(() => {
    const capitalRub = parseFormattedNumber(capitalRaw.value);
    const horizon = Number(horizonRaw.value);
    const stopAbs = Math.abs(Number(stopRaw.value));
    const keyRatePercent = Number(keyRateRaw.value);
    const maxKeyRate = Number(maxKeyRateRaw.value);
    const targetYield = Number(targetYieldRaw.value);
    const targetCapital = parseFormattedNumber(targetCapitalRaw.value);

    if (capitalRub <= 0 || horizon < 1 || horizon > 20 || stopAbs <= 0 || keyRatePercent <= 0) {
      return null;
    }
    return {
      capitalRub,
      horizonYears: Math.round(horizon),
      annualNetWithdrawalRub: Math.max(0, parseFormattedNumber(withdrawalRaw.value)),
      preserveMode: preserveMode.value,
      externalCushionRub: Math.max(0, parseFormattedNumber(cushionRaw.value)),
      stopPercent: -stopAbs,
      keyRatePercent,
      maxKeyRateOfYearPercent: maxKeyRate > 0 ? maxKeyRate : keyRatePercent,
      requestedYieldPercent: targetYield,
      targetCapitalRub: targetCapital > 0 ? targetCapital : capitalRub,
      iisRub: Math.max(0, parseFormattedNumber(iisRaw.value)),
    };
  });

  const {
    reinvestMode,
    yieldShiftPpRaw,
    iisOpenYearRaw,
    reinvestConfig,
    iisOpenYear,
    projection,
  } = useAdvisorReinvest(inputs, allocation);

  /** Единственный источник доходностей на всём экране: витрина, налоги, потолок, гейты. */
  const mu = computed(() =>
    buildExpectedReturns(muInputsFor({
      horizonYears: inputs.value?.horizonYears ?? DEFAULTS.horizon,
      piRub: DEFAULT_MU_INPUTS.piRub,
      keyRatePercent: inputs.value?.keyRatePercent ?? DEFAULTS.keyRate,
      reinvest: reinvestConfig.value,
    })),
  );

  const summary = computed(() =>
    inputs.value ? calcPortfolioSummary(allocation.value, inputs.value.capitalRub, mu.value) : null,
  );
  const audit = computed(() =>
    inputs.value && summary.value ? auditAllocation(summary.value, inputs.value.capitalRub) : null,
  );
  const tax = computed(() =>
    inputs.value
      ? calcAdvisorTax(
          allocation.value,
          inputs.value.capitalRub,
          inputs.value.maxKeyRateOfYearPercent,
          mu.value,
          inputs.value.iisRub,
          DEFAULT_MU_INPUTS.piRub,
          { openYear: iisOpenYear.value, horizonYears: inputs.value.horizonYears },
        )
      : null,
  );
  const stress = computed(() =>
    inputs.value
      ? runStressTests(allocation.value, inputs.value.capitalRub, inputs.value.stopPercent)
      : null,
  );
  const binding = computed(() =>
    inputs.value && stress.value
      ? evaluateStopBinding(stress.value, allocation.value, inputs.value.stopPercent)
      : null,
  );
  const ceiling = computed(() => {
    const input = inputs.value;
    if (!input || !binding.value) return null;
    return analyzeYieldCeiling(input.stopPercent, input.requestedYieldPercent,
      unleveredWorstStress(allocation.value, input.stopPercent), mu.value,
      maxYieldOptionsFor(input));
  });
  const reframing = computed(() =>
    inputs.value && tax.value
      ? analyzeReframing(
          inputs.value.capitalRub,
          inputs.value.targetCapitalRub,
          projection.value?.pointHorizon.effectiveCagrPercent ?? tax.value.netYieldPercent,
          inputs.value.horizonYears,
        )
      : null,
  );
  const deposit = computed(() =>
    inputs.value
      ? compareDepositsVsBonds(
          allocation.value,
          inputs.value.capitalRub,
          inputs.value.maxKeyRateOfYearPercent,
          mu.value,
        )
      : null,
  );
  const report = computed(() =>
    inputs.value && summary.value && binding.value && tax.value && ceiling.value
      ? buildAdvisorReport(
          inputs.value,
          allocation.value,
          summary.value,
          binding.value,
          tax.value,
          ceiling.value,
          projection.value,
        )
      : "",
  );
  const planLabel = computed(() =>
    summary.value
      ? `План: доли Σ ${summary.value.totalPercent}% · гос-экспозиция ≈ ${summary.value.stateExposurePercent}%`
        + ` · дюрация ${summary.value.weightedDuration} лет`
      : "План",
  );

  function onShareChange(id: AssetClassId, value: number): void {
    const numeric = Number.isNaN(value) ? 0 : value;
    allocation.value = autobalance.value
      ? normalizeAllocation(allocation.value, id, numeric)
      : { ...allocation.value, [id]: clampShare(numeric) };
  }

  function applyPreset(kind: "v2" | "cautious" | "maxyield" | "minrisk"): void {
    const stopPercent = inputs.value?.stopPercent ?? -DEFAULTS.stop;
    if (kind === "v2") allocation.value = { ...PLAN_V2_SHARES };
    else if (kind === "cautious") allocation.value = { ...PLAN_CAUTIOUS_SHARES };
    else if (kind === "maxyield") allocation.value = optimizeMaxYield(stopPercent, mu.value, 0,
      inputs.value ? maxYieldOptionsFor(inputs.value) : undefined);
    else allocation.value = optimizeMinRisk();
  }

  function applyCut(): void {
    // Резать можно только когда есть что резать: при 0 % акций связка просит резать дюрацию.
    if (!inputs.value || !binding.value?.canCutEquities) return;
    const cut = binding.value.recommendedEquityShare;
    const movedTo = allocation.value.index_equities - cut;
    allocation.value = {
      ...allocation.value,
      index_equities: cut,
      ofz_pd_ladder: allocation.value.ofz_pd_ladder + movedTo,
    };
  }

  async function refreshRate(): Promise<void> {
    rateLoading.value = true;
    try {
      const rate = await fetchCbrRateValue();
      keyRateRaw.value = rate.toFixed(1);
    } catch (err) {
      console.error("Failed to fetch CBR rate:", err);
    } finally {
      rateLoading.value = false;
    }
  }

  function copyReport(): void {
    void navigator.clipboard
      .writeText(report.value)
      .then(() => {
        copyLabel.value = COPY_OK;
      })
      .catch((err: unknown) => {
        console.error("Failed to copy advisor report:", err);
        copyLabel.value = COPY_FAIL;
      })
      .finally(() => {
        if (copyTimer) clearTimeout(copyTimer);
        copyTimer = setTimeout(() => {
          copyLabel.value = COPY_LABEL;
        }, COPY_RESET_MS);
      });
  }

  onMounted(() => {
    void refreshRate();
  });
  onUnmounted(() => {
    if (copyTimer) clearTimeout(copyTimer);
  });

  const gateState = useAdvisorGates(inputs, allocation, reinvestConfig);

  useAdvisorProfile({ capitalRaw, horizonRaw, stopRaw, targetCapitalRaw, withdrawalRaw, cushionRaw, iisRaw, preserveMode, cushionNote });

  return {
    ASSET_CLASSES,
    PRIORITY_CHAIN_RU,
    allocation,
    autobalance,
    capitalRaw,
    horizonRaw,
    stopRaw,
    keyRateRaw,
    maxKeyRateRaw,
    targetYieldRaw,
    targetCapitalRaw,
    withdrawalRaw,
    cushionRaw,
    iisRaw,
    preserveMode,
    reinvestMode,
    yieldShiftPpRaw,
    iisOpenYearRaw,
    projection,
    cushionNote,
    rateLoading,
    copyLabel,
    inputs,
    mu,
    errorText: computed(() => (inputs.value ? "" : INPUT_ERROR)),
    summary,
    audit,
    tax,
    stress,
    binding,
    ceiling,
    reframing,
    deposit,
    report,
    planLabel,
    onShareChange,
    applyPreset,
    applyCut,
    refreshRate,
    copyReport,
    ...gateState,
  };
}
