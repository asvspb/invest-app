/**
 * @fileoverview Стартовый тикер «Графика» и единый переход на график из других
 * вкладок: выбранный тикер живёт в sessionStorage (новый запуск открывает золото),
 * событие обновляет уже смонтированный ChartView.
 */

import { ref } from "vue";
import { CHART_TICKER_GROUPS, normalizeCustomTicker } from "./chart-tickers";
import { activateTab } from "../../ui/tabs";

export const DEFAULT_CHART_TICKER = "xauusd";
export const CHART_TICKER_STORAGE_KEY = "chart-ticker";
export const CHART_SELECT_EVENT = "chart:select-ticker";

const KNOWN_TICKERS = new Set(CHART_TICKER_GROUPS.flatMap((group) => group.items.map((item) => item.value)));
/** Снятые с торгов бумаги: не восстанавливать из sessionStorage и старых ссылок (URKA — 13.12.2022). */
const REMOVED_TICKERS = new Set<string>(["URKA.TQBR"]);

/** Валиден ли тикер: известный из реестра или кастомный `<SECID>.TQBR`, кроме снятых с торгов. */
export function isValidChartTicker(ticker: string): boolean {
  if (REMOVED_TICKERS.has(ticker)) return false;
  return KNOWN_TICKERS.has(ticker) || normalizeCustomTicker(ticker) !== null;
}

/** Сохранённый за сессию тикер, если валиден, иначе золото по умолчанию. */
export function resolveInitialTicker(saved: string | null | undefined, isValid: (t: string) => boolean): string {
  if (saved && isValid(saved)) return saved;
  return DEFAULT_CHART_TICKER;
}

export function readStoredTicker(): string | null {
  try { return sessionStorage.getItem(CHART_TICKER_STORAGE_KEY); } catch { return null; }
}

/** Реактивный активный тикер «Графика» (Этап G4): обновляется writeStoredTicker. */
export const activeChartTicker = ref(resolveInitialTicker(readStoredTicker(), isValidChartTicker));

export function writeStoredTicker(ticker: string): void {
  activeChartTicker.value = ticker;
  try { sessionStorage.setItem(CHART_TICKER_STORAGE_KEY, ticker); } catch { /* storage disabled */ }
}

/** Переход на «График» по тикеру: storage для ленивого маунта + событие для живого. */
export function openChartTicker(ticker: string): void {
  writeStoredTicker(ticker);
  document.dispatchEvent(new CustomEvent(CHART_SELECT_EVENT, { detail: { ticker } }));
  activateTab("chart");
}
