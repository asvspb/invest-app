/**
 * @fileoverview Reactive state for the bond ladder tab.
 * Board candidates → pure selection → bond details → pure ladder calculation.
 */

import { ref } from "vue";
import type {
  BondBoardResponse,
  BondDetailsResponse,
  BondIssDetails,
  LadderRiskFilter,
} from "@shared/types";
import type { LadderSelectedRung, LadderSelection } from "@shared/bond-board";
import { selectLadderCandidates } from "@shared/bond-board";
import { calculateLadder, type LadderResult, type LadderRungInput } from "@shared/bond-ladder";
import { formatInputNumber, parseFormattedNumber } from "@shared/format";
import { isIsoDate, parseDecimalInput } from "@shared/bond-dates";

const BOARD_TIMEOUT_MS = 10_000;
const DETAILS_TIMEOUT_MS = 8_000;
const MAX_RUNG_COUNT = 12;
const MAX_STEP_MONTHS = 60;
const MAX_COMMISSION_PERCENT = 100;

const DEFAULTS = {
  capital: "1 000 000",
  rungCount: 3,
  stepMonths: 12,
  toleranceDays: 90,
  minLiquidity: 1_000_000,
  brokerCommissionPercent: "0.3",
} as const;

function todayIso(): string {
  return new Date().toLocaleDateString("sv-SE");
}

async function fetchJson<T>(url: string, timeoutMs: number): Promise<T> {
  const resp = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(text !== "" ? text.slice(0, 120) : `HTTP ${resp.status}`);
  }
  return (await resp.json()) as T;
}

export function useBondLadder() {
  const capital = ref<string>(DEFAULTS.capital);
  const startDate = ref<string>(todayIso());
  const rungCount = ref<number>(DEFAULTS.rungCount);
  const stepMonths = ref<number>(DEFAULTS.stepMonths);
  const risk = ref<LadderRiskFilter>("ofz");
  const toleranceDays = ref<number>(DEFAULTS.toleranceDays);
  const minLiquidity = ref<number>(DEFAULTS.minLiquidity);
  const brokerCommissionPercent = ref<string>(DEFAULTS.brokerCommissionPercent);
  const noTax = ref(false);

  const errorMessage = ref("");
  const isLoading = ref(false);
  const result = ref<LadderResult | null>(null);
  const boardStale = ref(false);

  const selectedRungs = ref<LadderSelectedRung[]>([]);
  const selectionUnfilled = ref<LadderSelection["unfilled"]>([]);
  const detailsBySecid = ref<Record<string, BondIssDetails>>({});
  const overrides = ref<Record<number, BondIssDetails>>({});
  let requestId = 0;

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

  function rebuild(): void {
    const rungs: LadderRungInput[] = [];
    const unfilled = [...selectionUnfilled.value];

    for (const selected of selectedRungs.value) {
      const bond = overrides.value[selected.index] ?? detailsBySecid.value[selected.candidate.secid];
      if (bond === undefined) {
        unfilled.push({ targetDate: selected.targetDate, reason: "Бумага не загружена" });
        continue;
      }
      rungs.push({
        index: selected.index,
        targetDate: selected.targetDate,
        bond,
        ytmPercent: bond.yieldPercent ?? selected.candidate.yieldPercent,
        lotSize: bond.lotSize,
      });
    }

    const next = calculateLadder({
      capital: parseFormattedNumber(capital.value),
      rungCount: rungCount.value,
      startDate: startDate.value,
      brokerCommissionPercent: parseDecimalInput(brokerCommissionPercent.value),
      noTax: noTax.value,
      rungs,
      unfilled,
    });
    if (boardStale.value) {
      next.warnings.unshift("Данные MOEX ISS взяты из кеша и могут быть устаревшими");
    }
    result.value = next;
  }

  function validate(): boolean {
    const capitalValue = parseFormattedNumber(capital.value);
    if (capitalValue <= 0) {
      errorMessage.value = "Введите корректный капитал";
      return false;
    }
    if (!isIsoDate(startDate.value)) {
      errorMessage.value = "Укажите корректную дату старта";
      return false;
    }
    if (!Number.isInteger(rungCount.value) || rungCount.value < 1 || rungCount.value > MAX_RUNG_COUNT) {
      errorMessage.value = "Число ступеней — целое от 1 до 12";
      return false;
    }
    if (!Number.isInteger(stepMonths.value) || stepMonths.value < 1 || stepMonths.value > MAX_STEP_MONTHS) {
      errorMessage.value = "Шаг — целое число от 1 до 60 месяцев";
      return false;
    }
    if (!Number.isFinite(toleranceDays.value) || toleranceDays.value < 0) {
      errorMessage.value = "Допуск по дате не может быть отрицательным";
      return false;
    }
    if (!Number.isFinite(minLiquidity.value) || minLiquidity.value < 0) {
      errorMessage.value = "Порог ликвидности не может быть отрицательным";
      return false;
    }
    const commission = parseDecimalInput(brokerCommissionPercent.value);
    if (isNaN(commission) || commission < 0 || commission >= MAX_COMMISSION_PERCENT) {
      errorMessage.value = "Комиссия брокера должна быть от 0% до 99,99%";
      return false;
    }
    return true;
  }

  async function buildLadder(): Promise<void> {
    if (!validate()) return;
    const id = ++requestId;
    isLoading.value = true;
    errorMessage.value = "";
    result.value = null;
    overrides.value = {};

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
        rungCount: rungCount.value,
        stepMonths: stepMonths.value,
        toleranceDays: toleranceDays.value,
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
    } finally {
      if (id === requestId) isLoading.value = false;
    }
  }

  function replaceRung(index: number, bond: BondIssDetails): void {
    overrides.value = { ...overrides.value, [index]: bond };
    rebuild();
  }

  function reset(): void {
    capital.value = DEFAULTS.capital;
    startDate.value = todayIso();
    rungCount.value = DEFAULTS.rungCount;
    stepMonths.value = DEFAULTS.stepMonths;
    risk.value = "ofz";
    toleranceDays.value = DEFAULTS.toleranceDays;
    minLiquidity.value = DEFAULTS.minLiquidity;
    brokerCommissionPercent.value = DEFAULTS.brokerCommissionPercent;
    noTax.value = false;
    errorMessage.value = "";
    isLoading.value = false;
    result.value = null;
    boardStale.value = false;
    selectedRungs.value = [];
    selectionUnfilled.value = [];
    detailsBySecid.value = {};
    overrides.value = {};
    requestId += 1;
  }

  return {
    capital,
    startDate,
    rungCount,
    stepMonths,
    risk,
    toleranceDays,
    minLiquidity,
    brokerCommissionPercent,
    noTax,
    errorMessage,
    isLoading,
    result,
    onAmountInput,
    onDecimalInput,
    buildLadder,
    replaceRung,
    reset,
  };
}
