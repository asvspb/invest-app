/**
 * @fileoverview Состояние «Тестера стратегий» (Этап 3): конфиг в localStorage,
 * открытие шторки, маркеры сделок. Реактивный результат считается только при
 * открытой шторке или включённых маркерах — в обычном режиме 0 нагрузки.
 */

import { computed, ref, watch, type ComputedRef, type Ref } from "vue";
import type { SeriesMarker, Time } from "lightweight-charts";
import { runProBacktest, type BacktestIndicators } from "@shared/chart-backtest";
import { DEFAULT_BACKTEST_CONFIG, type BacktestConfig, type BacktestResult, type ChartTf } from "@shared/chart-backtest-types";
import type { Candle } from "@shared/indicators";

const STORAGE_KEY = "invest.chart.backtest.v1";
const CASH_YIELD_MAX_PCT = 30;

/**
 * Миграция сейва: неизвестные/устаревшие поля (useExhaustionGuard, isCrypto) игнорируются,
 * cashYieldPct clamp [0..30]. Чистая функция — тестируется без localStorage.
 */
export function mergeBacktestConfig(parsed: Partial<BacktestConfig>): BacktestConfig {
  const merged = { ...DEFAULT_BACKTEST_CONFIG };
  for (const key of Object.keys(DEFAULT_BACKTEST_CONFIG) as Array<keyof BacktestConfig>) {
    const value = parsed[key];
    if (typeof value === typeof DEFAULT_BACKTEST_CONFIG[key]) merged[key] = value as never;
  }
  merged.cashYieldPct = Math.min(CASH_YIELD_MAX_PCT, Math.max(0, Number(merged.cashYieldPct) || 0));
  return merged;
}

function loadConfig(): BacktestConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_BACKTEST_CONFIG };
    return mergeBacktestConfig(JSON.parse(raw) as Partial<BacktestConfig>);
  } catch {
    return { ...DEFAULT_BACKTEST_CONFIG };
  }
}

/** Крипто-тикеры (365 торговых дней/год для аннуализации Sharpe/Sortino). */
export function isCryptoTicker(ticker: string): boolean {
  const t = ticker.toLowerCase();
  return t === "btc.v" || t === "btcusd" || t === "eth.v" || t === "ethusd";
}

export interface ChartBacktestApi {
  config: Ref<BacktestConfig>;
  patch(patch: Partial<BacktestConfig>): void;
  resetConfig(): void;
  isOpen: Ref<boolean>;
  open(): void;
  close(): void;
  showMarkers: Ref<boolean>;
  result: ComputedRef<BacktestResult | null>;
}

export function useChartBacktest(
  candles: Ref<Candle[]>,
  tf: Ref<ChartTf>,
  indicators: ComputedRef<BacktestIndicators>,
  ticker: Ref<string>,
): ChartBacktestApi {
  const config = ref<BacktestConfig>(loadConfig());
  const isOpen = ref(false);
  const showMarkers = ref(false);
  watch(config, (value) => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(value)); } catch { /* приватный режим — до перезагрузки */ }
  }, { deep: true });

  /** Открыта шторка или включены маркеры → считаем; иначе null (0 нагрузки). */
  const active = computed(() => isOpen.value || showMarkers.value);
  const result = computed<BacktestResult | null>(() => {
    if (!active.value || candles.value.length === 0) return null;
    // isCrypto не сериализуется в localStorage — выводится из тикера сессии.
    return runProBacktest(candles.value, tf.value, { ...config.value, isCrypto: isCryptoTicker(ticker.value) }, indicators.value);
  });

  return {
    config,
    patch(next: Partial<BacktestConfig>): void { config.value = { ...config.value, ...next }; },
    resetConfig(): void { config.value = { ...DEFAULT_BACKTEST_CONFIG }; },
    isOpen, open: () => { isOpen.value = true; }, close: () => { isOpen.value = false; },
    showMarkers,
    result,
  };
}

/** Сделки → маркеры на свечах, строго отсортированные по time (требование LWC v5). */
export function tradesToMarkers(result: BacktestResult | null): Array<SeriesMarker<Time>> {
  if (!result) return [];
  const markers: Array<SeriesMarker<Time>> = [];
  for (const trade of result.trades) {
    const entryText = trade.entryReason === "pullback" ? "Pull" : "Break";
    const colors: Record<"up" | "down", string> = {
      up: getComputedStyle(document.documentElement).getPropertyValue("--color-success").trim(),
      down: getComputedStyle(document.documentElement).getPropertyValue("--color-danger").trim(),
    };
    if (trade.side === "long") {
      markers.push({ time: trade.entryDate as Time, position: "belowBar", shape: "arrowUp", color: colors.up!, text: `${entryText} L` });
    } else {
      markers.push({ time: trade.entryDate as Time, position: "aboveBar", shape: "arrowDown", color: colors.down!, text: `${entryText} S` });
    }
    markers.push({
      time: trade.exitDate as Time,
      position: trade.side === "long" ? "aboveBar" : "belowBar",
      shape: "circle",
      color: trade.pnlPct >= 0 ? colors.up! : colors.down!,
      text: `Exit ${trade.pnlPct >= 0 ? "+" : "−"}${Math.abs(trade.pnlPct).toFixed(0)}%`,
    });
  }
  return markers.sort((a, b) => (a.time as string) < (b.time as string) ? -1 : (a.time as string) > (b.time as string) ? 1 : 0);
}
