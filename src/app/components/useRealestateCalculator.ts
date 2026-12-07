/**
 * @fileoverview State and handlers for the real-estate calculator (spec-realestate-calculator).
 * Extracted from the SFC to keep both files under the 300-line rule.
 */

import { onUnmounted, ref, watch } from "vue";
import {
  formatDecimal,
  formatInputNumber,
  formatNumber,
  formatRate,
  parseFormattedNumber,
} from "@shared/format";
import { REALTY_DEFAULTS, calculateRealestateInvestment } from "@shared/realestate";
import type { HoldingCategory, RealestateResult, RentTaxRegime } from "@shared/realestate";

const KEY_RATE_TIMEOUT_MS = 8_000;
const VACANCY_MAX_MONTHS = 12;
/** Вклады обычно ниже ключевой ставки; типичный спред крупных банков к ключевому диапазону. */
const DEPOSIT_SPREAD_PP = 1.5;

const purchasePrice = ref("0");
const buyCosts = ref("0");
const monthlyRent = ref("0");
const annualCosts = ref(String(REALTY_DEFAULTS.annualCosts));
const vacancy = ref(String(REALTY_DEFAULTS.vacancyMonthsPerYear));
const rentGrowth = ref(String(REALTY_DEFAULTS.rentGrowthPercent));
const appreciation = ref(String(REALTY_DEFAULTS.appreciationPercent));
const sellCosts = ref(String(REALTY_DEFAULTS.sellCostsPercent));
const altRate = ref(String(REALTY_DEFAULTS.altRatePercent));
const horizon = ref(String(REALTY_DEFAULTS.horizonYears));
const rentRegime = ref<RentTaxRegime>(REALTY_DEFAULTS.rentRegime);
const holdingCategory = ref<HoldingCategory>(REALTY_DEFAULTS.holdingCategory);
const hasDocs = ref(REALTY_DEFAULTS.hasPurchaseDocs);

const error = ref("");
const result = ref<RealestateResult | null>(null);
const keyRateHint = ref("");
const keyRateLoading = ref(false);

function onDigits(event: Event): string {
  const input = event.target as HTMLInputElement;
  formatInputNumber(input);
  return input.value;
}

function onDecimal(event: Event): string {
  const input = event.target as HTMLInputElement;
  let value = input.value.replace(",", ".").replace(/[^\d.]/g, "");
  const parts = value.split(".");
  if (parts.length > 2) value = parts[0] + "." + parts.slice(1).join("");
  input.value = value;
  return value;
}

/** Кнопка «↻ ключ.» — единственный сетевой вызов: таймаут 8 с + in-flight guard. */
async function refreshKeyRate(): Promise<void> {
  if (keyRateLoading.value) return; // защита от гонки повторных кликов
  keyRateLoading.value = true;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), KEY_RATE_TIMEOUT_MS);
  try {
    const resp = await fetch("/api/cbr-key-rate", { signal: controller.signal });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = (await resp.json()) as { rate: number };
    const rate = parseFloat(String(data.rate));
    if (isNaN(rate)) throw new Error("Invalid rate value");
    altRate.value = formatRate(rate - DEPOSIT_SPREAD_PP);
    keyRateHint.value =
      `ключевая ставка ЦБ: ${formatRate(rate)} %; вклад ≈ ключ − ${formatRate(DEPOSIT_SPREAD_PP)} п.п.`;
  } catch (err) {
    console.error("Failed to fetch CBR key rate:", err);
    keyRateHint.value = "нет данных";
  } finally {
    clearTimeout(timer);
    keyRateLoading.value = false;
  }
}

function computeRealestate(): RealestateResult | null {
  const priceValue = parseFormattedNumber(purchasePrice.value);
  const rentValue = parseFormattedNumber(monthlyRent.value);
  const vacancyValue = parseFloat(vacancy.value);
  const horizonValue = parseInt(horizon.value, 10);
  const invalid = !(priceValue > 0) || isNaN(rentValue) || rentValue < 0
    || isNaN(horizonValue) || horizonValue < 1
    || isNaN(vacancyValue) || vacancyValue < 0 || vacancyValue > VACANCY_MAX_MONTHS;
  if (invalid) return null;
  return calculateRealestateInvestment({
    purchasePrice: priceValue,
    buyCosts: parseFormattedNumber(buyCosts.value),
    monthlyRent: rentValue,
    vacancyMonthsPerYear: vacancyValue,
    annualCosts: parseFormattedNumber(annualCosts.value),
    appreciationPercent: parseFloat(appreciation.value),
    rentGrowthPercent: parseFloat(rentGrowth.value),
    sellCostsPercent: parseFloat(sellCosts.value),
    horizonYears: horizonValue,
    rentRegime: rentRegime.value,
    holdingCategory: holdingCategory.value,
    hasPurchaseDocs: hasDocs.value,
    altRatePercent: parseFloat(altRate.value),
  });
}

function calculate(): void {
  error.value = "";
  result.value = null;
  const priceValue = parseFormattedNumber(purchasePrice.value);
  const rentValue = parseFormattedNumber(monthlyRent.value);
  const vacancyValue = parseFloat(vacancy.value);
  const horizonValue = parseInt(horizon.value, 10);

  if (!(priceValue > 0)) {
    error.value = "Введите корректную цену покупки";
    return;
  }
  if (isNaN(rentValue) || rentValue < 0) {
    error.value = "Введите корректную аренду";
    return;
  }
  if (isNaN(horizonValue) || horizonValue < 1) {
    error.value = "Введите корректный горизонт";
    return;
  }
  if (isNaN(vacancyValue) || vacancyValue < 0 || vacancyValue > VACANCY_MAX_MONTHS) {
    error.value = "Простой: от 0 до 12 месяцев";
    return;
  }
  result.value = computeRealestate();
}

const DEBOUNCE_MS = 150;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;

/** Тихий автопересчёт при вводе: невалидные поля не мигают красной ошибкой. */
function recalculateSilent(): void {
  const next = computeRealestate();
  if (next === null) return;
  result.value = next;
  error.value = "";
}

watch([purchasePrice, buyCosts, monthlyRent, annualCosts, vacancy, rentGrowth,
  appreciation, sellCosts, altRate, horizon, rentRegime, holdingCategory, hasDocs], () => {
  if (debounceTimer !== null) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(recalculateSilent, DEBOUNCE_MS);
});

onUnmounted(() => {
  if (debounceTimer !== null) clearTimeout(debounceTimer);
});

function clear(): void {
  purchasePrice.value = "0";
  buyCosts.value = "0";
  monthlyRent.value = "0";
  annualCosts.value = String(REALTY_DEFAULTS.annualCosts);
  vacancy.value = String(REALTY_DEFAULTS.vacancyMonthsPerYear);
  rentGrowth.value = String(REALTY_DEFAULTS.rentGrowthPercent);
  appreciation.value = String(REALTY_DEFAULTS.appreciationPercent);
  sellCosts.value = String(REALTY_DEFAULTS.sellCostsPercent);
  altRate.value = String(REALTY_DEFAULTS.altRatePercent);
  horizon.value = String(REALTY_DEFAULTS.horizonYears);
  rentRegime.value = REALTY_DEFAULTS.rentRegime;
  holdingCategory.value = REALTY_DEFAULTS.holdingCategory;
  hasDocs.value = REALTY_DEFAULTS.hasPurchaseDocs;
  error.value = "";
  result.value = null;
  keyRateHint.value = "";
}

const money = (value: number | undefined): string => formatNumber(value ?? 0) + " ₽";
const pct = (value: number | undefined): string => formatDecimal(value ?? 0) + " %";
const signed = (value: number): string => (value >= 0 ? "+" : "") + formatNumber(value) + " ₽";
/** IRR может не существовать (NaN) — тогда «—», а не число. */
const irrOrDash = (value: number | undefined): string =>
  value !== undefined && !Number.isNaN(value) ? formatDecimal(value) + " %" : "—";

/** Дельта «IRR − альтернативная ставка» в п.п.; NaN IRR → «—». */
function irrDeltaText(resultValue: RealestateResult | null, altRateValue: string): string {
  if (!resultValue || Number.isNaN(resultValue.irrPercent)) return "—";
  const alt = parseFloat(altRateValue);
  const delta = resultValue.irrPercent - (isNaN(alt) ? 0 : alt);
  return (delta >= 0 ? "+" : "") + formatDecimal(delta) + " п.п.";
}

/** Класс подсветки дельты в п.п. — тот же знак, что и у altDelta; NaN IRR → нейтрально. */
function irrDeltaSign(resultValue: RealestateResult | null, altRateValue: string): string {
  if (!resultValue || Number.isNaN(resultValue.irrPercent)) return "";
  const alt = parseFloat(altRateValue);
  return resultValue.irrPercent - (isNaN(alt) ? 0 : alt) >= 0 ? "profit-positive" : "profit-negative";
}

export function useRealestateCalculator() {
  return {
    purchasePrice, buyCosts, monthlyRent, annualCosts, vacancy,
    rentGrowth, appreciation, sellCosts, altRate, horizon,
    rentRegime, holdingCategory, hasDocs,
    error, result, keyRateHint, keyRateLoading,
    onDigits, onDecimal, refreshKeyRate, calculate, recalculateSilent, clear,
    money, pct, signed, irrOrDash, irrDeltaText, irrDeltaSign,
  };
}
