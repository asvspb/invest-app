/**
 * @fileoverview State and handlers for the real-estate calculator (spec-realestate-calculator).
 * State and watchers live inside useRealestateCalculator() (effectScope компонента, TD-32).
 */

import { ref } from "vue";
import {
  formatDecimal, formatInputNumber, formatNumber, formatRate, parseFormattedNumber,
} from "@shared/format";
import { REALTY_DEFAULTS, calculateRealestateInvestment } from "@shared/realestate";
import type { HoldingCategory, RealestateResult, RentTaxRegime } from "@shared/realestate";
import { useDebouncedTrigger } from "./useDebouncedTrigger";

const KEY_RATE_TIMEOUT_MS = 8_000;
const VACANCY_MAX_MONTHS = 12;
/** Вклады обычно ниже ключевой ставки; типичный спред крупных банков к ключевому диапазону. */
const DEPOSIT_SPREAD_PP = 1.5;
const DEBOUNCE_MS = 150;

function createRealestateState() {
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
  return {
    purchasePrice, buyCosts, monthlyRent, annualCosts, vacancy, rentGrowth, appreciation,
    sellCosts, altRate, horizon, rentRegime, holdingCategory, hasDocs,
    error, result, keyRateHint, keyRateLoading,
  };
}

type RealestateState = ReturnType<typeof createRealestateState>;

function bindRealestateWatchers(s: RealestateState): void {
  useDebouncedTrigger(
    [s.purchasePrice, s.buyCosts, s.monthlyRent, s.annualCosts, s.vacancy, s.rentGrowth,
      s.appreciation, s.sellCosts, s.altRate, s.horizon, s.rentRegime, s.holdingCategory, s.hasDocs],
    () => recalculateSilent(s), DEBOUNCE_MS,
  );
}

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
async function refreshKeyRate(s: RealestateState): Promise<void> {
  if (s.keyRateLoading.value) return; // защита от гонки повторных кликов
  s.keyRateLoading.value = true;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), KEY_RATE_TIMEOUT_MS);
  try {
    const resp = await fetch("/api/cbr-key-rate", { signal: controller.signal });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = (await resp.json()) as { rate: number };
    const rate = parseFloat(String(data.rate));
    if (isNaN(rate)) throw new Error("Invalid rate value");
    s.altRate.value = formatRate(rate - DEPOSIT_SPREAD_PP);
    s.keyRateHint.value =
      `ключевая ставка ЦБ: ${formatRate(rate)} %; вклад ≈ ключ − ${formatRate(DEPOSIT_SPREAD_PP)} п.п.`;
  } catch (err) {
    console.error("Failed to fetch CBR key rate:", err);
    s.keyRateHint.value = "нет данных";
  } finally {
    clearTimeout(timer);
    s.keyRateLoading.value = false;
  }
}

function computeRealestate(s: RealestateState): RealestateResult | null {
  const priceValue = parseFormattedNumber(s.purchasePrice.value);
  const rentValue = parseFormattedNumber(s.monthlyRent.value);
  const vacancyValue = parseFloat(s.vacancy.value);
  const horizonValue = parseInt(s.horizon.value, 10);
  const invalid = !(priceValue > 0) || isNaN(rentValue) || rentValue < 0
    || isNaN(horizonValue) || horizonValue < 1
    || isNaN(vacancyValue) || vacancyValue < 0 || vacancyValue > VACANCY_MAX_MONTHS;
  if (invalid) return null;
  return calculateRealestateInvestment({
    purchasePrice: priceValue,
    buyCosts: parseFormattedNumber(s.buyCosts.value),
    monthlyRent: rentValue,
    vacancyMonthsPerYear: vacancyValue,
    annualCosts: parseFormattedNumber(s.annualCosts.value),
    appreciationPercent: parseFloat(s.appreciation.value),
    rentGrowthPercent: parseFloat(s.rentGrowth.value),
    sellCostsPercent: parseFloat(s.sellCosts.value),
    horizonYears: horizonValue,
    rentRegime: s.rentRegime.value,
    holdingCategory: s.holdingCategory.value,
    hasPurchaseDocs: s.hasDocs.value,
    altRatePercent: parseFloat(s.altRate.value),
  });
}

function calculate(s: RealestateState): void {
  s.error.value = "";
  s.result.value = null;
  const priceValue = parseFormattedNumber(s.purchasePrice.value);
  const rentValue = parseFormattedNumber(s.monthlyRent.value);
  const vacancyValue = parseFloat(s.vacancy.value);
  const horizonValue = parseInt(s.horizon.value, 10);

  if (!(priceValue > 0)) {
    s.error.value = "Введите корректную цену покупки";
    return;
  }
  if (isNaN(rentValue) || rentValue < 0) {
    s.error.value = "Введите корректную аренду";
    return;
  }
  if (isNaN(horizonValue) || horizonValue < 1) {
    s.error.value = "Введите корректный горизонт";
    return;
  }
  if (isNaN(vacancyValue) || vacancyValue < 0 || vacancyValue > VACANCY_MAX_MONTHS) {
    s.error.value = "Простой: от 0 до 12 месяцев";
    return;
  }
  s.result.value = computeRealestate(s);
}

/** Тихий автопересчёт при вводе: невалидные поля не мигают красной ошибкой. */
function recalculateSilent(s: RealestateState): void {
  const next = computeRealestate(s);
  if (next === null) return;
  s.result.value = next;
  s.error.value = "";
}

function clear(s: RealestateState): void {
  s.purchasePrice.value = "0";
  s.buyCosts.value = "0";
  s.monthlyRent.value = "0";
  s.annualCosts.value = String(REALTY_DEFAULTS.annualCosts);
  s.vacancy.value = String(REALTY_DEFAULTS.vacancyMonthsPerYear);
  s.rentGrowth.value = String(REALTY_DEFAULTS.rentGrowthPercent);
  s.appreciation.value = String(REALTY_DEFAULTS.appreciationPercent);
  s.sellCosts.value = String(REALTY_DEFAULTS.sellCostsPercent);
  s.altRate.value = String(REALTY_DEFAULTS.altRatePercent);
  s.horizon.value = String(REALTY_DEFAULTS.horizonYears);
  s.rentRegime.value = REALTY_DEFAULTS.rentRegime;
  s.holdingCategory.value = REALTY_DEFAULTS.holdingCategory;
  s.hasDocs.value = REALTY_DEFAULTS.hasPurchaseDocs;
  s.error.value = "";
  s.result.value = null;
  s.keyRateHint.value = "";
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
  const s = createRealestateState();
  bindRealestateWatchers(s);
  return {
    ...s, onDigits, onDecimal,
    refreshKeyRate: () => refreshKeyRate(s),
    calculate: () => calculate(s), recalculateSilent: () => recalculateSilent(s), clear: () => clear(s),
    money, pct, signed, irrOrDash, irrDeltaText, irrDeltaSign,
  };
}
