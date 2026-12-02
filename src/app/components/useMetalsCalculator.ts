/**
 * @fileoverview State and handlers for the metals calculator (last vanilla → Vue).
 * Extracted from the SFC to keep both files under the 300-line rule.
 */

import { ref, watch } from "vue";
import { formatDecimal, formatInputNumber, formatNumber, formatRate, parseFormattedNumber } from "@shared/format";
import { calculateAssetRoundTrip } from "@shared/asset";
import type { AssetRoundTripResult, CbrMetalsResponse } from "@shared/types";

const metal = ref("Au");
const amount = ref("0");
const buyPrice = ref("0");
const sellPrice = ref("0");
const holdPeriod = ref("365");
const hasDocs = ref(true);

const cbrPrice = ref<number | null>(null);
const cbrHint = ref("");
const cbrLoading = ref(false);

const error = ref("");
const result = ref<AssetRoundTripResult | null>(null);

// Цена одного металла не должна применяться к другому.
watch(metal, () => {
  buyPrice.value = "0";
  sellPrice.value = "0";
  cbrPrice.value = null;
  cbrHint.value = "";
  error.value = "";
  result.value = null;
});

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

async function refreshCbrMetals(): Promise<void> {
  cbrLoading.value = true;
  const requestedMetal = metal.value; // ответ относится только к этому металлу
  try {
    const resp = await fetch("/api/cbr-metals");
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = (await resp.json()) as CbrMetalsResponse;
    if (metal.value !== requestedMetal) return; // металл сменили во время запроса
    const price = data.metals[requestedMetal as keyof CbrMetalsResponse["metals"]];
    if (!price) throw new Error(`Металл ${requestedMetal} не найден`);
    cbrPrice.value = price;
    buyPrice.value = formatRate(price);
    sellPrice.value = formatRate(price);
    const stale = data.stale === true ? " · устаревший кэш" : "";
    cbrHint.value = `${formatRate(price)} ₽/г · на ${data.date}${stale}`;
  } catch (err) {
    if (metal.value !== requestedMetal) return;
    console.error("Failed to fetch CBR metals:", err);
    cbrHint.value = "нет данных";
  } finally {
    cbrLoading.value = false;
  }
}

function calculate(): void {
  error.value = "";
  result.value = null;
  const amountValue = parseFormattedNumber(amount.value);
  const buyValue = parseFloat(buyPrice.value);
  const sellValue = parseFloat(sellPrice.value);
  const holdValue = parseInt(holdPeriod.value, 10);

  if (isNaN(amountValue) || amountValue <= 0) {
    error.value = "Введите корректную сумму";
    return;
  }
  if (isNaN(buyValue) || buyValue <= 0) {
    error.value = "Введите корректную цену покупки";
    return;
  }
  if (isNaN(sellValue) || sellValue <= 0) {
    error.value = "Введите корректную цену продажи";
    return;
  }
  if (isNaN(holdValue) || holdValue <= 0) {
    error.value = "Введите корректный период владения";
    return;
  }

  result.value = calculateAssetRoundTrip({
    amount: amountValue,
    buyPrice: buyValue,
    sellPrice: sellValue,
    refPrice: cbrPrice.value ?? 0,
    holdPeriod: holdValue,
    hasPurchaseDocs: hasDocs.value,
  });
}

function clear(): void {
  amount.value = "0";
  buyPrice.value = "0";
  sellPrice.value = "0";
  holdPeriod.value = "365";
  hasDocs.value = true;
  error.value = "";
  result.value = null;
}

const money = (value: number | undefined): string => formatNumber(value ?? 0) + " ₽";
const pct = (value: number | undefined): string => formatDecimal(value ?? 0) + " %";
const units = (value: number | undefined): string => formatDecimal(value ?? 0);
const signed = (value: number): string => (value >= 0 ? "+" : "") + formatNumber(value) + " ₽";
const dec = (value: number | undefined): string => formatDecimal(value ?? 0) + " ₽";

export function useMetalsCalculator() {
  return {
    metal, amount, buyPrice, sellPrice, holdPeriod, hasDocs,
    cbrHint, cbrLoading, error, result,
    onDigits, onDecimal, refreshCbrMetals, calculate, clear,
    money, pct, units, signed, dec,
  };
}
