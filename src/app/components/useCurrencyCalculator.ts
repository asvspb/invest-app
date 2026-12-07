/**
 * @fileoverview State and handlers for the currency calculator (stage 4).
 * Extracted from the SFC to keep both files under the 300-line rule.
 */

import { computed, onUnmounted, ref, watch } from "vue";
import {
  formatDecimal,
  formatInputNumber,
  formatNumber,
  formatRate,
  parseFormattedNumber,
} from "@shared/format";
import { calculateAssetRoundTrip } from "@shared/asset";
import { compareFxChannels } from "@shared/fx-channels";
import { fetchCbrRatesValue } from "../../cbr";
import type { AssetRoundTripResult, FxChannelsResult } from "@shared/types";

const FX_TRADED_CODES = ["USD", "EUR", "CNY"];
const FX_FETCH_TIMEOUT_MS = 8_000;
const SWAP_WARN_DAYS = 2;
const SWAP_WARNING_TEXT =
  "Курс продажи выше курса покупки при периоде 1–2 дня — проверьте, не перепутаны ли поля";
const DAYS_PER_MONTH = 30.4375; // avg, so holdYears = months / 12 exactly
const MARKET_HINT_DEFAULT = "нажмите ↻, чтобы взять котировку с биржи";

const code = ref("USD");
const mode = ref<"trade" | "compare">("trade");
const amount = ref("0");
const holdPeriod = ref("12"); // месяцы владения
const hasDocs = ref(true);
const sellRate = ref("0");
const buyRate = ref("0");

const cbrRate = ref<number | null>(null);
const cbrHint = ref("");
const cbrLoading = ref(false);

const marketPrice = ref("0");
const marketHint = ref(MARKET_HINT_DEFAULT);
const marketLoading = ref(false);
const bankSpread = ref("2");
const brokerFee = ref("0.05");

const warning = ref("");
const error = ref("");
const fxStatus = ref("");
const result = ref<AssetRoundTripResult | null>(null);
const compare = ref<FxChannelsResult | null>(null);

const hasExchangePair = computed(() => FX_TRADED_CODES.includes(code.value));

watch(code, () => {
  // Quote belongs to the previous currency: never price CNY with a USD rate.
  marketPrice.value = "";
  marketHint.value = "";
  warning.value = "";
  error.value = "";
  fxStatus.value = "";
  result.value = null;
  compare.value = null;
});

watch(mode, () => {
  warning.value = "";
  error.value = "";
  fxStatus.value = "";
  result.value = null;
  compare.value = null;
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

async function refreshCbrRates(): Promise<void> {
  cbrLoading.value = true;
  try {
    const data = await fetchCbrRatesValue();
    const rate = data.rates[code.value];
    if (!rate) throw new Error(`Валюта ${code.value} не найдена`);
    cbrRate.value = rate;
    sellRate.value = formatRate(rate);
    buyRate.value = formatRate(rate);
    const stale = data.stale === true ? " · устаревший кэш" : "";
    cbrHint.value = `${formatRate(rate)} · на ${data.date}${stale}`;
  } catch (err) {
    console.error("Failed to fetch CBR rates:", err);
    cbrHint.value = "нет данных";
  } finally {
    cbrLoading.value = false;
  }
}

async function refreshMoex(): Promise<void> {
  if (!hasExchangePair.value) {
    marketHint.value = "нет биржевой пары";
    return;
  }
  marketLoading.value = true;
  const requestedCode = code.value; // ответ относится только к этой валюте
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FX_FETCH_TIMEOUT_MS);
  try {
    const resp = await fetch(`/api/moex-rate?code=${encodeURIComponent(code.value)}`, {
      signal: controller.signal,
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = (await resp.json()) as {
      price: number;
      date: string;
      time: string;
      stale?: boolean;
    };
    if (code.value !== requestedCode) return; // валюту сменили во время запроса
    marketPrice.value = formatRate(data.price);
    const stale = data.stale === true ? " · устаревший кэш" : "";
    const time = data.time ? ` ${data.time}` : "";
    marketHint.value = `${formatRate(data.price)} ₽/ед. · на ${data.date}${time}${stale}`;
  } catch (err) {
    if (code.value !== requestedCode) return;
    console.error("Failed to fetch MOEX rate:", err);
    marketHint.value = "биржа недоступна, введите цену вручную";
  } finally {
    clearTimeout(timer);
    marketLoading.value = false;
  }
}

/** Общая математика сделки; silent = без записи красных ошибок при вводе. */
function computeTrade(): AssetRoundTripResult | null {
  const amountValue = parseFormattedNumber(amount.value);
  const sellValue = parseFloat(sellRate.value);
  const buyValue = parseFloat(buyRate.value);
  const holdMonths = parseInt(holdPeriod.value, 10) || 12;
  const holdValue = Math.max(1, Math.round(holdMonths * DAYS_PER_MONTH));
  const invalid = isNaN(amountValue) || amountValue <= 0
    || isNaN(sellValue) || sellValue <= 0
    || isNaN(buyValue) || buyValue <= 0;
  if (invalid) return null;
  return calculateAssetRoundTrip({
    amount: amountValue,
    buyPrice: sellValue,
    sellPrice: buyValue,
    refPrice: cbrRate.value ?? 0,
    holdPeriod: holdValue,
    hasPurchaseDocs: hasDocs.value,
  });
}

function calculateTrade(): void {
  const next = computeTrade();
  if (next === null) {
    error.value = !(parseFormattedNumber(amount.value) > 0)
      ? "Введите корректную сумму"
      : !(parseFloat(sellRate.value) > 0)
        ? "Введите корректный курс покупки"
        : "Введите корректный курс продажи";
    return;
  }
  const holdMonths = parseInt(holdPeriod.value, 10) || 12;
  const holdValue = Math.max(1, Math.round(holdMonths * DAYS_PER_MONTH));
  warning.value = holdValue <= SWAP_WARN_DAYS && parseFloat(buyRate.value) > parseFloat(sellRate.value)
    ? SWAP_WARNING_TEXT : "";
  result.value = next;
}

function calculateCompare(): void {
  if (!hasExchangePair.value) {
    fxStatus.value = "Для этой валюты нет биржевой пары — сравнение недоступно.";
    return;
  }
  const amountValue = parseFormattedNumber(amount.value);
  const priceValue = parseFloat(marketPrice.value);
  const spreadValue = parseFloat(bankSpread.value);
  const feeValue = parseFloat(brokerFee.value);
  const valid = amountValue > 0 && priceValue > 0 && spreadValue >= 0 && feeValue >= 0;
  if (!valid) {
    fxStatus.value = !(amountValue > 0) ? "Введите корректную сумму"
      : !(priceValue > 0) ? "Введите биржевую цену или нажмите ↻"
        : "Проверьте проценты: они не могут быть отрицательными";
    return;
  }
  compare.value = compareFxChannels({
    amount: amountValue,
    marketPrice: priceValue,
    bankSpreadPercent: spreadValue,
    brokerFeePercent: feeValue,
  });
}

function calculate(): void {
  error.value = "";
  fxStatus.value = "";
  result.value = null;
  compare.value = null;
  warning.value = "";
  if (mode.value === "compare") calculateCompare();
  else calculateTrade();
}

const DEBOUNCE_MS = 150;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;

/** Тихий автопересчёт при вводе: невалидные поля не мигают красными ошибками. */
function recalculateSilent(): void {
  if (mode.value === "compare") {
    const amountValue = parseFormattedNumber(amount.value);
    const priceValue = parseFloat(marketPrice.value);
    if (!(amountValue > 0) || !(priceValue > 0)) return;
    if (!(parseFloat(bankSpread.value) >= 0) || !(parseFloat(brokerFee.value) >= 0)) return;
    compare.value = compareFxChannels({
      amount: amountValue,
      marketPrice: priceValue,
      bankSpreadPercent: parseFloat(bankSpread.value),
      brokerFeePercent: parseFloat(brokerFee.value),
    });
    return;
  }
  const next = computeTrade();
  if (next === null) return;
  result.value = next;
  warning.value = "";
  error.value = "";
}

watch(
  [amount, sellRate, buyRate, holdPeriod, hasDocs, bankSpread, brokerFee, marketPrice],
  () => {
    if (debounceTimer !== null) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(recalculateSilent, DEBOUNCE_MS);
  },
);

onUnmounted(() => {
  if (debounceTimer !== null) clearTimeout(debounceTimer);
});

function clear(): void {
  amount.value = "0";
  holdPeriod.value = "12";
  hasDocs.value = true;
  sellRate.value = "0";
  buyRate.value = "0";
  bankSpread.value = "2";
  brokerFee.value = "0.05";
  warning.value = "";
  error.value = "";
  fxStatus.value = "";
  result.value = null;
  compare.value = null;
}

const money = (value: number | undefined): string => formatNumber(value ?? 0) + " ₽";
const pct = (value: number | undefined): string => formatDecimal(value ?? 0) + " %";
const signedMoney = (value: number): string => (value >= 0 ? "+" : "") + formatNumber(value) + " ₽";
const units = (value: number | undefined): string => formatDecimal(value ?? 0);

export function useCurrencyCalculator() {
  return {
    code, mode, amount, holdPeriod, hasDocs, sellRate, buyRate,
    cbrHint, cbrLoading, marketPrice, marketHint, marketLoading, bankSpread, brokerFee,
    warning, error, fxStatus, result, compare, hasExchangePair,
    onDigits, onDecimal, refreshCbrRates, refreshMoex, calculate, recalculateSilent, clear,
    money, pct, signedMoney, units,
  };
}
