/**
 * @fileoverview State and handlers for the metals calculator (last vanilla → Vue).
 * Extracted from the SFC to keep both files under the 300-line rule.
 */

import { computed, onUnmounted, ref, watch } from "vue";
import { formatDecimal, formatInputNumber, formatNumber, formatRate, parseFormattedNumber } from "@shared/format";
import { calculateAssetRoundTrip } from "@shared/asset";
import {
  METALS_CHANNEL_DEFAULTS,
  compareMetalsChannels,
} from "@shared/metals-channels";
import type { AssetRoundTripResult, CbrMetalsResponse } from "@shared/types";

const DAYS_PER_MONTH = 30.4375; // avg, so holdYears = months / 12 exactly

const metal = ref("Au");
const amount = ref("0");
const buyPrice = ref("0");
const sellPrice = ref("0");
const holdPeriod = ref("12"); // месяцы владения
const hasDocs = ref(true);

const cbrPrice = ref<number | null>(null);
const cbrHint = ref("");
const cbrLoading = ref(false);

const error = ref("");
const result = ref<AssetRoundTripResult | null>(null);

const mode = ref<"deal" | "channels">("deal");
const basePrice = ref("0");
const baseSource = ref<"cbr" | "exchange" | "">("");
const baseHint = ref("");
const exchangeLoading = ref(false);
const barsSpread = ref(String(METALS_CHANNEL_DEFAULTS.barsSpreadPercent));
const omsSpread = ref(String(METALS_CHANNEL_DEFAULTS.omsSpreadPercent));
const fundFee = ref(String(METALS_CHANNEL_DEFAULTS.fundFeePercent));
const exchangeFee = ref(String(METALS_CHANNEL_DEFAULTS.exchangeFeePercent));

const channels = computed(() => {
  if (mode.value !== "channels") return null;
  const amountValue = parseFormattedNumber(amount.value);
  const base = parseFloat(basePrice.value);
  const sBars = parseFloat(barsSpread.value);
  const sOms = parseFloat(omsSpread.value);
  const fFund = parseFloat(fundFee.value);
  const fExch = parseFloat(exchangeFee.value);
  if (!(amountValue > 0) || !(base > 0)) return null;
  if (!(sBars >= 0) || !(sOms >= 0) || !(fFund >= 0) || !(fExch >= 0)) return null;
  return compareMetalsChannels({
    amount: amountValue,
    basePrice: base,
    metal: metal.value,
    barsSpreadPercent: sBars,
    omsSpreadPercent: sOms,
    fundFeePercent: fFund,
    exchangeFeePercent: fExch,
  });
});

// Цена одного металла не должна применяться к другому.
watch(metal, () => {
  buyPrice.value = "0";
  sellPrice.value = "0";
  basePrice.value = "0";
  baseSource.value = "";
  baseHint.value = "";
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
    basePrice.value = formatRate(price);
    baseSource.value = "cbr";
    baseHint.value = `ЦБ ${formatRate(price)} ₽/г · на ${data.date}`;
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

async function refreshGoldRate(): Promise<void> {
  if (metal.value !== "Au") {
    baseHint.value = "нет рублёвой биржевой котировки";
    return;
  }
  const requestedMetal = metal.value; // ответ относится только к этому металлу
  exchangeLoading.value = true;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const resp = await fetch("/api/moex-gold", { signal: controller.signal });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = (await resp.json()) as { price: number; date: string; time: string; stale?: boolean };
    if (metal.value !== requestedMetal) return; // металл сменили во время запроса
    basePrice.value = formatRate(data.price);
    baseSource.value = "exchange";
    const stale = data.stale === true ? " · устаревший кэш" : "";
    const time = data.time ? ` · ${data.time}` : "";
    baseHint.value = `биржа ${formatRate(data.price)} ₽/г${time}${stale}`;
  } catch (err) {
    if (metal.value !== requestedMetal) return;
    console.error("Failed to fetch MOEX gold:", err);
    baseHint.value = "биржа недоступна, оставлена учётная цена";
  } finally {
    clearTimeout(timer);
    exchangeLoading.value = false;
  }
}

/** Математика сделки; silent-вариант используется тихим автопересчётом. */
function computeDeal(): AssetRoundTripResult | null {
  const amountValue = parseFormattedNumber(amount.value);
  const buyValue = parseFloat(buyPrice.value);
  const sellValue = parseFloat(sellPrice.value);
  const holdMonths = parseInt(holdPeriod.value, 10);
  const holdValue = isNaN(holdMonths) || holdMonths <= 0
    ? NaN
    : Math.max(1, Math.round(holdMonths * DAYS_PER_MONTH));
  const invalid = isNaN(amountValue) || amountValue <= 0
    || isNaN(buyValue) || buyValue <= 0
    || isNaN(sellValue) || sellValue <= 0
    || isNaN(holdValue) || holdValue <= 0;
  if (invalid) return null;
  return calculateAssetRoundTrip({
    amount: amountValue,
    buyPrice: buyValue,
    sellPrice: sellValue,
    refPrice: cbrPrice.value ?? 0,
    holdPeriod: holdValue,
    hasPurchaseDocs: hasDocs.value,
  });
}

function calculate(): void {
  error.value = "";
  result.value = null;
  const amountValue = parseFormattedNumber(amount.value);
  const buyValue = parseFloat(buyPrice.value);
  const sellValue = parseFloat(sellPrice.value);
  const holdMonths = parseInt(holdPeriod.value, 10);
  const holdValue = isNaN(holdMonths) || holdMonths <= 0
    ? NaN
    : Math.max(1, Math.round(holdMonths * DAYS_PER_MONTH));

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
  result.value = computeDeal();
}

const DEBOUNCE_MS = 150;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;

/** Тихий автопересчёт режима «Сделка»; режим «Каналы» уже реактивный (computed). */
function recalculateSilent(): void {
  if (mode.value !== "deal") return;
  const next = computeDeal();
  if (next === null) return;
  result.value = next;
  error.value = "";
}

watch([amount, buyPrice, sellPrice, holdPeriod, hasDocs], () => {
  if (debounceTimer !== null) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(recalculateSilent, DEBOUNCE_MS);
});

onUnmounted(() => {
  if (debounceTimer !== null) clearTimeout(debounceTimer);
});

function clear(): void {
  amount.value = "0";
  buyPrice.value = "0";
  sellPrice.value = "0";
  basePrice.value = "0";
  baseSource.value = "";
  baseHint.value = "";
  barsSpread.value = String(METALS_CHANNEL_DEFAULTS.barsSpreadPercent);
  omsSpread.value = String(METALS_CHANNEL_DEFAULTS.omsSpreadPercent);
  fundFee.value = String(METALS_CHANNEL_DEFAULTS.fundFeePercent);
  exchangeFee.value = String(METALS_CHANNEL_DEFAULTS.exchangeFeePercent);
  holdPeriod.value = "12";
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
    mode, basePrice, barsSpread, omsSpread, fundFee, exchangeFee, channels,
    baseSource, baseHint, exchangeLoading,
    onDigits, onDecimal, refreshCbrMetals, refreshGoldRate, calculate, recalculateSilent, clear,
    money, pct, units, signed, dec,
  };
}
