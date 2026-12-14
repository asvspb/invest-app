/**
 * @fileoverview State and handlers for the currency calculator (stage 4).
 * State and watchers live inside useCurrencyCalculator() (effectScope компонента, TD-32).
 */

import { computed, ref, watch } from "vue";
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
import { useDebouncedTrigger } from "./useDebouncedTrigger";

const FX_TRADED_CODES = ["USD", "EUR", "CNY"];
const FX_FETCH_TIMEOUT_MS = 8_000;
const SWAP_WARN_DAYS = 2;
const SWAP_WARNING_TEXT =
  "Курс продажи выше курса покупки при периоде 1–2 дня — проверьте, не перепутаны ли поля";
const DAYS_PER_MONTH = 30.4375; // avg, so holdYears = months / 12 exactly
const MARKET_HINT_DEFAULT = "нажмите ↻, чтобы взять котировку с биржи";
const DEBOUNCE_MS = 150;

function createCurrencyState() {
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
  return {
    code, mode, amount, holdPeriod, hasDocs, sellRate, buyRate, cbrRate, cbrHint, cbrLoading,
    marketPrice, marketHint, marketLoading, bankSpread, brokerFee, warning, error, fxStatus,
    result, compare, hasExchangePair,
  };
}

type CurrencyState = ReturnType<typeof createCurrencyState>;

function clearOutputs(s: CurrencyState): void {
  s.warning.value = "";
  s.error.value = "";
  s.fxStatus.value = "";
  s.result.value = null;
  s.compare.value = null;
}

function bindCurrencyWatchers(s: CurrencyState): void {
  watch(s.code, () => {
    // Quote belongs to the previous currency: never price CNY with a USD rate.
    s.marketPrice.value = "";
    s.marketHint.value = "";
    clearOutputs(s);
  });
  watch(s.mode, () => clearOutputs(s));
  useDebouncedTrigger(
    [s.amount, s.sellRate, s.buyRate, s.holdPeriod, s.hasDocs, s.bankSpread, s.brokerFee, s.marketPrice],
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

async function refreshCbrRates(s: CurrencyState): Promise<void> {
  s.cbrLoading.value = true;
  try {
    const data = await fetchCbrRatesValue();
    const rate = data.rates[s.code.value];
    if (!rate) throw new Error(`Валюта ${s.code.value} не найдена`);
    s.cbrRate.value = rate;
    s.sellRate.value = formatRate(rate);
    s.buyRate.value = formatRate(rate);
    const stale = data.stale === true ? " · устаревший кэш" : "";
    s.cbrHint.value = `${formatRate(rate)} · на ${data.date}${stale}`;
  } catch (err) {
    console.error("Failed to fetch CBR rates:", err);
    s.cbrHint.value = "нет данных";
  } finally {
    s.cbrLoading.value = false;
  }
}

async function refreshMoex(s: CurrencyState): Promise<void> {
  if (!s.hasExchangePair.value) {
    s.marketHint.value = "нет биржевой пары";
    return;
  }
  s.marketLoading.value = true;
  const requestedCode = s.code.value; // ответ относится только к этой валюте
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FX_FETCH_TIMEOUT_MS);
  try {
    const resp = await fetch(`/api/moex-rate?code=${encodeURIComponent(s.code.value)}`, {
      signal: controller.signal,
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = (await resp.json()) as { price: number; date: string; time: string; stale?: boolean };
    if (s.code.value !== requestedCode) return; // валюту сменили во время запроса
    s.marketPrice.value = formatRate(data.price);
    const stale = data.stale === true ? " · устаревший кэш" : "";
    const time = data.time ? ` ${data.time}` : "";
    s.marketHint.value = `${formatRate(data.price)} ₽/ед. · на ${data.date}${time}${stale}`;
  } catch (err) {
    if (s.code.value !== requestedCode) return;
    console.error("Failed to fetch MOEX rate:", err);
    s.marketHint.value = "биржа недоступна, введите цену вручную";
  } finally {
    clearTimeout(timer);
    s.marketLoading.value = false;
  }
}

/** Общая математика сделки; silent = без записи красных ошибок при вводе. */
function computeTrade(s: CurrencyState): AssetRoundTripResult | null {
  const amountValue = parseFormattedNumber(s.amount.value);
  const sellValue = parseFloat(s.sellRate.value);
  const buyValue = parseFloat(s.buyRate.value);
  const holdMonths = parseInt(s.holdPeriod.value, 10) || 12;
  const holdValue = Math.max(1, Math.round(holdMonths * DAYS_PER_MONTH));
  const invalid = isNaN(amountValue) || amountValue <= 0
    || isNaN(sellValue) || sellValue <= 0
    || isNaN(buyValue) || buyValue <= 0;
  if (invalid) return null;
  return calculateAssetRoundTrip({
    amount: amountValue,
    buyPrice: sellValue,
    sellPrice: buyValue,
    refPrice: s.cbrRate.value ?? 0,
    holdPeriod: holdValue,
    hasPurchaseDocs: s.hasDocs.value,
  });
}

function calculateTrade(s: CurrencyState): void {
  const next = computeTrade(s);
  if (next === null) {
    s.error.value = !(parseFormattedNumber(s.amount.value) > 0)
      ? "Введите корректную сумму"
      : !(parseFloat(s.sellRate.value) > 0)
        ? "Введите корректный курс покупки"
        : "Введите корректный курс продажи";
    return;
  }
  const holdMonths = parseInt(s.holdPeriod.value, 10) || 12;
  const holdValue = Math.max(1, Math.round(holdMonths * DAYS_PER_MONTH));
  s.warning.value = holdValue <= SWAP_WARN_DAYS && parseFloat(s.buyRate.value) > parseFloat(s.sellRate.value)
    ? SWAP_WARNING_TEXT : "";
  s.result.value = next;
}

function calculateCompare(s: CurrencyState): void {
  if (!s.hasExchangePair.value) {
    s.fxStatus.value = "Для этой валюты нет биржевой пары — сравнение недоступно.";
    return;
  }
  const amountValue = parseFormattedNumber(s.amount.value);
  const priceValue = parseFloat(s.marketPrice.value);
  const spreadValue = parseFloat(s.bankSpread.value);
  const feeValue = parseFloat(s.brokerFee.value);
  const valid = amountValue > 0 && priceValue > 0 && spreadValue >= 0 && feeValue >= 0;
  if (!valid) {
    s.fxStatus.value = !(amountValue > 0) ? "Введите корректную сумму"
      : !(priceValue > 0) ? "Введите биржевую цену или нажмите ↻"
        : "Проверьте проценты: они не могут быть отрицательными";
    return;
  }
  s.compare.value = compareFxChannels({
    amount: amountValue,
    marketPrice: priceValue,
    bankSpreadPercent: spreadValue,
    brokerFeePercent: feeValue,
  });
}

function calculate(s: CurrencyState): void {
  clearOutputs(s);
  if (s.mode.value === "compare") calculateCompare(s);
  else calculateTrade(s);
}

/** Тихий автопересчёт при вводе: невалидные поля не мигают красными ошибками. */
function recalculateSilent(s: CurrencyState): void {
  if (s.mode.value === "compare") {
    const amountValue = parseFormattedNumber(s.amount.value);
    const priceValue = parseFloat(s.marketPrice.value);
    if (!(amountValue > 0) || !(priceValue > 0)) return;
    if (!(parseFloat(s.bankSpread.value) >= 0) || !(parseFloat(s.brokerFee.value) >= 0)) return;
    s.compare.value = compareFxChannels({
      amount: amountValue,
      marketPrice: priceValue,
      bankSpreadPercent: parseFloat(s.bankSpread.value),
      brokerFeePercent: parseFloat(s.brokerFee.value),
    });
    return;
  }
  const next = computeTrade(s);
  if (next === null) return;
  s.result.value = next;
  s.warning.value = "";
  s.error.value = "";
}

function clear(s: CurrencyState): void {
  s.amount.value = "0";
  s.holdPeriod.value = "12";
  s.hasDocs.value = true;
  s.sellRate.value = "0";
  s.buyRate.value = "0";
  s.bankSpread.value = "2";
  s.brokerFee.value = "0.05";
  clearOutputs(s);
}

const money = (value: number | undefined): string => formatNumber(value ?? 0) + " ₽";
const pct = (value: number | undefined): string => formatDecimal(value ?? 0) + " %";
const signedMoney = (value: number): string => (value >= 0 ? "+" : "") + formatNumber(value) + " ₽";
const units = (value: number | undefined): string => formatDecimal(value ?? 0);

export function useCurrencyCalculator() {
  const s = createCurrencyState();
  bindCurrencyWatchers(s);
  return {
    ...s, onDigits, onDecimal,
    refreshCbrRates: () => refreshCbrRates(s), refreshMoex: () => refreshMoex(s),
    calculate: () => calculate(s), recalculateSilent: () => recalculateSilent(s), clear: () => clear(s),
    money, pct, signedMoney, units,
  };
}
