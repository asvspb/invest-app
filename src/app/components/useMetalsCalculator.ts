/**
 * @fileoverview State and handlers for the metals calculator (last vanilla → Vue).
 * State and watchers live inside useMetalsCalculator() (effectScope компонента, TD-32).
 */

import { computed, ref, watch } from "vue";
import { formatDecimal, formatInputNumber, formatNumber, formatRate, parseFormattedNumber } from "@shared/format";
import { calculateAssetRoundTrip } from "@shared/asset";
import { METALS_CHANNEL_DEFAULTS, compareMetalsChannels } from "@shared/metals-channels";
import type { AssetRoundTripResult, CbrMetalsResponse } from "@shared/types";
import { useDebouncedTrigger } from "./useDebouncedTrigger";

const DAYS_PER_MONTH = 30.4375; // avg, so holdYears = months / 12 exactly
const DEBOUNCE_MS = 150;

function createMetalsState() {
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
      amount: amountValue, basePrice: base, metal: metal.value,
      barsSpreadPercent: sBars, omsSpreadPercent: sOms,
      fundFeePercent: fFund, exchangeFeePercent: fExch,
    });
  });

  return {
    metal, amount, buyPrice, sellPrice, holdPeriod, hasDocs, cbrPrice, cbrHint, cbrLoading,
    error, result, mode, basePrice, baseSource, baseHint, exchangeLoading,
    barsSpread, omsSpread, fundFee, exchangeFee, channels,
  };
}

type MetalsState = ReturnType<typeof createMetalsState>;

function bindMetalsWatchers(s: MetalsState): void {
  // Цена одного металла не должна применяться к другому.
  watch(s.metal, () => {
    s.buyPrice.value = "0";
    s.sellPrice.value = "0";
    s.basePrice.value = "0";
    s.baseSource.value = "";
    s.baseHint.value = "";
    s.cbrPrice.value = null;
    s.cbrHint.value = "";
    s.error.value = "";
    s.result.value = null;
  });
  useDebouncedTrigger(
    [s.amount, s.buyPrice, s.sellPrice, s.holdPeriod, s.hasDocs],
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

async function refreshCbrMetals(s: MetalsState): Promise<void> {
  s.cbrLoading.value = true;
  const requestedMetal = s.metal.value; // ответ относится только к этому металлу
  try {
    const resp = await fetch("/api/cbr-metals");
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = (await resp.json()) as CbrMetalsResponse;
    if (s.metal.value !== requestedMetal) return; // металл сменили во время запроса
    const price = data.metals[requestedMetal as keyof CbrMetalsResponse["metals"]];
    if (!price) throw new Error(`Металл ${requestedMetal} не найден`);
    s.cbrPrice.value = price;
    s.buyPrice.value = formatRate(price);
    s.sellPrice.value = formatRate(price);
    s.basePrice.value = formatRate(price);
    s.baseSource.value = "cbr";
    s.baseHint.value = `ЦБ ${formatRate(price)} ₽/г · на ${data.date}`;
    const stale = data.stale === true ? " · устаревший кэш" : "";
    s.cbrHint.value = `${formatRate(price)} ₽/г · на ${data.date}${stale}`;
  } catch (err) {
    if (s.metal.value !== requestedMetal) return;
    console.error("Failed to fetch CBR metals:", err);
    s.cbrHint.value = "нет данных";
  } finally {
    s.cbrLoading.value = false;
  }
}

async function refreshGoldRate(s: MetalsState): Promise<void> {
  if (s.metal.value !== "Au") {
    s.baseHint.value = "нет рублёвой биржевой котировки";
    return;
  }
  const requestedMetal = s.metal.value; // ответ относится только к этому металлу
  s.exchangeLoading.value = true;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const resp = await fetch("/api/moex-gold", { signal: controller.signal });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = (await resp.json()) as { price: number; date: string; time: string; stale?: boolean };
    if (s.metal.value !== requestedMetal) return; // металл сменили во время запроса
    s.basePrice.value = formatRate(data.price);
    s.baseSource.value = "exchange";
    const stale = data.stale === true ? " · устаревший кэш" : "";
    const time = data.time ? ` · ${data.time}` : "";
    s.baseHint.value = `биржа ${formatRate(data.price)} ₽/г${time}${stale}`;
  } catch (err) {
    if (s.metal.value !== requestedMetal) return;
    console.error("Failed to fetch MOEX gold:", err);
    s.baseHint.value = "биржа недоступна, оставлена учётная цена";
  } finally {
    clearTimeout(timer);
    s.exchangeLoading.value = false;
  }
}

/** Математика сделки; silent-вариант используется тихим автопересчётом. */
function computeDeal(s: MetalsState): AssetRoundTripResult | null {
  const amountValue = parseFormattedNumber(s.amount.value);
  const buyValue = parseFloat(s.buyPrice.value);
  const sellValue = parseFloat(s.sellPrice.value);
  const holdMonths = parseInt(s.holdPeriod.value, 10);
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
    refPrice: s.cbrPrice.value ?? 0,
    holdPeriod: holdValue,
    hasPurchaseDocs: s.hasDocs.value,
  });
}

function calculate(s: MetalsState): void {
  s.error.value = "";
  s.result.value = null;
  const amountValue = parseFormattedNumber(s.amount.value);
  const buyValue = parseFloat(s.buyPrice.value);
  const sellValue = parseFloat(s.sellPrice.value);
  const holdMonths = parseInt(s.holdPeriod.value, 10);
  const holdValue = isNaN(holdMonths) || holdMonths <= 0
    ? NaN
    : Math.max(1, Math.round(holdMonths * DAYS_PER_MONTH));

  if (isNaN(amountValue) || amountValue <= 0) {
    s.error.value = "Введите корректную сумму";
    return;
  }
  if (isNaN(buyValue) || buyValue <= 0) {
    s.error.value = "Введите корректную цену покупки";
    return;
  }
  if (isNaN(sellValue) || sellValue <= 0) {
    s.error.value = "Введите корректную цену продажи";
    return;
  }
  if (isNaN(holdValue) || holdValue <= 0) {
    s.error.value = "Введите корректный период владения";
    return;
  }
  s.result.value = computeDeal(s);
}

/** Тихий автопересчёт режима «Сделка»; режим «Каналы» уже реактивный (computed). */
function recalculateSilent(s: MetalsState): void {
  if (s.mode.value !== "deal") return;
  const next = computeDeal(s);
  if (next === null) return;
  s.result.value = next;
  s.error.value = "";
}

function clear(s: MetalsState): void {
  s.amount.value = "0";
  s.buyPrice.value = "0";
  s.sellPrice.value = "0";
  s.basePrice.value = "0";
  s.baseSource.value = "";
  s.baseHint.value = "";
  s.barsSpread.value = String(METALS_CHANNEL_DEFAULTS.barsSpreadPercent);
  s.omsSpread.value = String(METALS_CHANNEL_DEFAULTS.omsSpreadPercent);
  s.fundFee.value = String(METALS_CHANNEL_DEFAULTS.fundFeePercent);
  s.exchangeFee.value = String(METALS_CHANNEL_DEFAULTS.exchangeFeePercent);
  s.holdPeriod.value = "12";
  s.hasDocs.value = true;
  s.error.value = "";
  s.result.value = null;
}

const money = (value: number | undefined): string => formatNumber(value ?? 0) + " ₽";
const pct = (value: number | undefined): string => formatDecimal(value ?? 0) + " %";
const units = (value: number | undefined): string => formatDecimal(value ?? 0);
const signed = (value: number): string => (value >= 0 ? "+" : "") + formatNumber(value) + " ₽";
const dec = (value: number | undefined): string => formatDecimal(value ?? 0) + " ₽";

export function useMetalsCalculator() {
  const s = createMetalsState();
  bindMetalsWatchers(s);
  return {
    ...s, onDigits, onDecimal,
    refreshCbrMetals: () => refreshCbrMetals(s), refreshGoldRate: () => refreshGoldRate(s),
    calculate: () => calculate(s), recalculateSilent: () => recalculateSilent(s), clear: () => clear(s),
    money, pct, units, signed, dec,
  };
}
