/**
 * @fileoverview Form state and validation for the bond ladder tab (v3 modes).
 */

import { ref } from "vue";
import type { LadderRiskFilter } from "@shared/types";
import type { LadderSortBy } from "@shared/bond-board";
import type { LadderMode } from "@shared/bond-ladder-modes";
import { addYearsIso, isIsoDate, parseDecimalInput } from "@shared/bond-dates";
import { formatInputNumber, parseFormattedNumber } from "@shared/format";
import { useBondReinvestForm } from "./useBondReinvestForm";

const MAX_COMMISSION_PERCENT = 100;

const DEFAULTS = {
  capital: "1 000 000",
  horizonMonths: 36,
  stepMonths: 12,
  budgetPerRung: 300_000,
  toleranceDays: 90,
  minLiquidity: 1_000_000,
  brokerCommissionPercent: "0.3",
} as const;

function todayIso(): string {
  return new Date().toLocaleDateString("sv-SE");
}

function defaultDates(): string[] {
  return [
    addYearsIso(todayIso(), 1),
    addYearsIso(todayIso(), 2),
    addYearsIso(todayIso(), 3),
  ];
}

export function useBondLadderForm() {
  const capital = ref<string>(DEFAULTS.capital);
  const startDate = ref<string>(todayIso());
  const mode = ref<LadderMode>("horizon");
  const horizonMonths = ref<number>(DEFAULTS.horizonMonths);
  const stepMonths = ref<number>(DEFAULTS.stepMonths);
  const budgetPerRung = ref<number>(DEFAULTS.budgetPerRung);
  const customDates = ref<string[]>(defaultDates());
  const risk = ref<LadderRiskFilter>("ofz");
  const toleranceDays = ref<number>(DEFAULTS.toleranceDays);
  const minLiquidity = ref<number>(DEFAULTS.minLiquidity);
  const brokerCommissionPercent = ref<string>(DEFAULTS.brokerCommissionPercent);
  const noTax = ref(false);
  const sortBy = ref<LadderSortBy>("date");
  const errorMessage = ref("");

  const {
    reinvestMode,
    reinvestRatePercent,
    yieldShiftPp,
    reinvestError,
    validateLadderReinvest,
    setYieldShiftPreset,
    resetReinvest,
  } = useBondReinvestForm("ladder");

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

  function validate(): boolean {
    if (parseFormattedNumber(capital.value) <= 0) {
      errorMessage.value = "Введите корректный капитал";
      return false;
    }
    if (!isIsoDate(startDate.value)) {
      errorMessage.value = "Укажите корректную дату старта";
      return false;
    }
    if (!Number.isInteger(stepMonths.value) || stepMonths.value < 1 || stepMonths.value > 60) {
      errorMessage.value = "Шаг — целое число от 1 до 60 месяцев";
      return false;
    }
    if (mode.value === "horizon"
      && (!Number.isInteger(horizonMonths.value)
        || horizonMonths.value < 1 || horizonMonths.value > 120)) {
      errorMessage.value = "Горизонт — целое число от 1 до 120 месяцев";
      return false;
    }
    if (mode.value === "budget" && !(budgetPerRung.value > 0)) {
      errorMessage.value = "Бюджет ступени должен быть больше 0";
      return false;
    }
    if (mode.value === "dates" && customDates.value.filter(isIsoDate).length === 0) {
      errorMessage.value = "Добавьте хотя бы одну корректную целевую дату";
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
    if (validateLadderReinvest() === null) {
      errorMessage.value = reinvestError.value || "Проверьте параметры реинвестирования";
      return false;
    }
    return true;
  }

  function addCustomDate(): void {
    customDates.value = [...customDates.value, addYearsIso(todayIso(), customDates.value.length + 1)];
  }

  function updateCustomDate(index: number, value: string): void {
    customDates.value = customDates.value.map((date, i) => (i === index ? value : date));
  }

  function removeCustomDate(index: number): void {
    customDates.value = customDates.value.filter((_, i) => i !== index);
  }

  function resetForm(): void {
    capital.value = DEFAULTS.capital;
    startDate.value = todayIso();
    mode.value = "horizon";
    horizonMonths.value = DEFAULTS.horizonMonths;
    stepMonths.value = DEFAULTS.stepMonths;
    budgetPerRung.value = DEFAULTS.budgetPerRung;
    customDates.value = defaultDates();
    risk.value = "ofz";
    toleranceDays.value = DEFAULTS.toleranceDays;
    minLiquidity.value = DEFAULTS.minLiquidity;
    brokerCommissionPercent.value = DEFAULTS.brokerCommissionPercent;
    noTax.value = false;
    sortBy.value = "date";
    errorMessage.value = "";
    resetReinvest();
  }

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
  };
}
