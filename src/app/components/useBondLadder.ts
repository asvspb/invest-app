/**
 * @fileoverview Reactive state for the bond ladder tab (manual rungs + auto modes).
 */

import { ref, watch } from "vue";
import type { BondBoardResponse, BondDetailsResponse, BondIssDetails } from "@shared/types";
import type { LadderSelectedRung, LadderSelection } from "@shared/bond-board";
import { selectLadderCandidates } from "@shared/bond-board";
import { calculateLadder, type LadderResult, type LadderRungInput } from "@shared/bond-ladder";
import { planLadderMode, type LadderModePlan } from "@shared/bond-ladder-modes";
import { parseFormattedNumber } from "@shared/format";
import { parseDecimalInput } from "@shared/bond-dates";
import { useBondLadderStore } from "../bond-ladder-store";
import { useBondLadderForm } from "./useBondLadderForm";

const BOARD_TIMEOUT_MS = 10_000;
const DETAILS_TIMEOUT_MS = 8_000;
const PERCENT_DIVISOR = 100;

async function fetchJson<T>(url: string, timeoutMs: number): Promise<T> {
  const resp = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(text !== "" ? text.slice(0, 120) : `HTTP ${resp.status}`);
  }
  return (await resp.json()) as T;
}

export function useBondLadder() {
  const {
    capital,
    startDate,
    mode,
    horizonMonths,
    stepMonths,
    budgetPerRung,
    customDates,
    risk,
    toleranceDays,
    minLiquidity,
    brokerCommissionPercent,
    noTax,
    sortBy,
    errorMessage,
    reinvestMode,
    reinvestRatePercent,
    yieldShiftPp,
    reinvestError,
    onAmountInput,
    onDecimalInput,
    validate,
    validateLadderReinvest,
    setYieldShiftPreset,
    addCustomDate,
    updateCustomDate,
    removeCustomDate,
    resetForm,
  } = useBondLadderForm();

  const isLoading = ref(false);
  const result = ref<LadderResult | null>(null);
  const boardStale = ref(false);

  const selectedRungs = ref<LadderSelectedRung[]>([]);
  const selectionUnfilled = ref<LadderSelection["unfilled"]>([]);
  const detailsBySecid = ref<Record<string, BondIssDetails>>({});
  const overrides = ref<Record<number, BondIssDetails>>({});
  const lastPlan = ref<LadderModePlan | null>(null);
  let requestId = 0;

  const { manualRungs, removeManualRung, clearManualRungs } = useBondLadderStore();

  function manualCost(): number {
    return manualRungs.value.reduce((sum, draft) => {
      const clean = (draft.bond.faceValue * draft.buyPricePercent) / PERCENT_DIVISOR;
      return sum
        + draft.quantity * (clean + draft.buyNkd)
        * (1 + draft.commissionPercent / PERCENT_DIVISOR);
    }, 0);
  }

  function rebuild(): void {
    const plan = lastPlan.value;
    // Before the first auto-build, show manual rungs immediately instead of an empty panel.
    if (lastPlan.value === null && manualRungs.value.length === 0) {
      result.value = null;
      return;
    }
    const manual: LadderRungInput[] = manualRungs.value.map((draft, i) => ({
      index: i + 1,
      targetDate: draft.bond.matDate ?? draft.buyDate,
      bond: draft.bond,
      ytmPercent: draft.bond.yieldPercent ?? 0,
      lotSize: draft.bond.lotSize,
      isManual: true,
      manualId: draft.id,
      fixedQuantity: draft.quantity,
      buyPricePercent: draft.buyPricePercent,
      buyNkd: draft.buyNkd,
      buyDate: draft.buyDate,
      commissionPercent: draft.commissionPercent,
    }));

    const auto: LadderRungInput[] = [];
    const unfilled = [...selectionUnfilled.value];
    for (const selected of selectedRungs.value) {
      const bond = overrides.value[selected.index] ?? detailsBySecid.value[selected.candidate.secid];
      if (bond === undefined) {
        unfilled.push({ targetDate: selected.targetDate, reason: "Бумага не загружена" });
        continue;
      }
      auto.push({
        index: selected.index,
        targetDate: selected.targetDate,
        bond,
        ytmPercent: bond.yieldPercent ?? selected.candidate.yieldPercent,
        lotSize: bond.lotSize,
      });
    }

    const next = calculateLadder({
      capital: parseFormattedNumber(capital.value),
      rungCount: plan?.rungCount ?? auto.length,
      startDate: startDate.value,
      brokerCommissionPercent: parseDecimalInput(brokerCommissionPercent.value),
      noTax: noTax.value,
      rungs: [...manual, ...auto],
      unfilled,
      autoBudgetPerRung: plan?.autoBudgetPerRung,
      reinvest: validateLadderReinvest() ?? { mode: "none", reinvestRatePercent: 0, yieldShiftPp: 0 },
    });
    if (plan?.warning) next.warnings.unshift(plan.warning);
    if (boardStale.value) {
      next.warnings.unshift("Данные MOEX ISS взяты из кеша и могут быть устаревшими");
    }
    result.value = next;
  }

  async function buildLadder(): Promise<void> {
    if (!validate()) return;
    const id = ++requestId;
    isLoading.value = true;
    errorMessage.value = "";
    result.value = null;
    overrides.value = {};

    const plan = planLadderMode(mode.value, {
      capital: parseFormattedNumber(capital.value),
      manualCost: manualCost(),
      horizonMonths: horizonMonths.value,
      stepMonths: stepMonths.value,
      budgetPerRung: budgetPerRung.value,
      customDates: customDates.value,
    });
    lastPlan.value = plan;

    try {
      const board = await fetchJson<BondBoardResponse>(
        `/api/bonds/board?risk=${risk.value}&minLiquidity=${minLiquidity.value}`,
        BOARD_TIMEOUT_MS,
      );
      if (id !== requestId) return;
      boardStale.value = board.stale;

      const selection = selectLadderCandidates({
        candidates: board.items,
        startDate: startDate.value,
        rungCount: plan.rungCount,
        stepMonths: stepMonths.value,
        toleranceDays: toleranceDays.value,
        targetDates: plan.targetDates,
        sortBy: sortBy.value,
        excludeSecids: manualRungs.value.map((draft) => draft.id),
        excludeIsins: manualRungs.value
          .map((draft) => draft.bond.isin)
          .filter((isin): isin is string => isin !== null),
      });
      selectedRungs.value = selection.selected;
      selectionUnfilled.value = selection.unfilled;

      const settled = await Promise.allSettled(
        selection.selected.map(async (selected) => {
          const data = await fetchJson<BondDetailsResponse>(
            `/api/bonds/${encodeURIComponent(selected.candidate.secid)}`,
            DETAILS_TIMEOUT_MS,
          );
          return { secid: selected.candidate.secid, bond: data.bond };
        }),
      );
      if (id !== requestId) return;

      const details: Record<string, BondIssDetails> = {};
      for (const item of settled) {
        if (item.status === "fulfilled") details[item.value.secid] = item.value.bond;
      }
      detailsBySecid.value = details;
      rebuild();
    } catch (err) {
      if (id !== requestId) return;
      errorMessage.value = `Не удалось построить лестницу: ${(err as Error).message}`;
      // Auto-selection failed, but manual rungs must stay visible.
      if (manualRungs.value.length > 0) rebuild();
    } finally {
      if (id === requestId) isLoading.value = false;
    }
  }

  function replaceRung(index: number, bond: BondIssDetails): void {
    overrides.value = { ...overrides.value, [index]: bond };
    rebuild();
  }

  function reset(): void {
    resetForm();
    isLoading.value = false;
    result.value = null;
    boardStale.value = false;
    selectedRungs.value = [];
    selectionUnfilled.value = [];
    detailsBySecid.value = {};
    overrides.value = {};
    lastPlan.value = null;
    requestId += 1;
    clearManualRungs();
  }

  watch(manualRungs, () => {
    if (result.value !== null || manualRungs.value.length > 0) rebuild();
  }, { deep: true });

  // Scenario switches re-run the pure calc; no MOEX requests.
  watch([reinvestMode, reinvestRatePercent, yieldShiftPp], () => rebuild());

  if (manualRungs.value.length > 0) rebuild();

  return {
    capital,
    startDate,
    mode,
    horizonMonths,
    stepMonths,
    budgetPerRung,
    customDates,
    risk,
    toleranceDays,
    minLiquidity,
    brokerCommissionPercent,
    noTax,
    sortBy,
    errorMessage,
    isLoading,
    result,
    manualRungs,
    reinvestMode,
    reinvestRatePercent,
    yieldShiftPp,
    reinvestError,
    onAmountInput,
    onDecimalInput,
    buildLadder,
    setYieldShiftPreset,
    replaceRung,
    removeManualRung,
    addCustomDate,
    updateCustomDate,
    removeCustomDate,
    reset,
  };
}
