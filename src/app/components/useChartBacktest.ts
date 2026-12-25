/**
 * @fileoverview Состояние «Тестера стратегий» (Этап 3): конфиг в localStorage,
 * открытие шторки, маркеры сделок. Реактивный результат считается только при
 * открытой шторке или включённых маркерах — в обычном режиме 0 нагрузки.
 */

import { computed, ref, watch, type ComputedRef, type Ref } from "vue";
import type { SeriesMarker, Time } from "lightweight-charts";
import { runProBacktest, type BacktestIndicators } from "@shared/chart-backtest";
import { DEFAULT_BACKTEST_CONFIG, type BacktestConfig, type BacktestResult, type ChartTf } from "@shared/chart-backtest-types";
import type { MacroRegimePoint } from "@shared/macro-regime-series";
import { useChartSettings } from "./useChartSettings";
import type { DividendRecord } from "@shared/chart-total-return";
import type { RuoniaPoint } from "@shared/ruonia-curve";
import { apiFetchRaw } from "../api-client";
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
  merged.divTaxPct = Math.min(50, Math.max(0, Number(merged.divTaxPct) || 0));
  if (merged.cashYieldMode !== "ruonia") merged.cashYieldMode = "fixed";
  return merged;
}

/** Акции TQBR: для них доступен Total Return (дивиденды + сплиты). */
export function isTqbrTicker(ticker: string): boolean {
  return /\.TQBR$/.test(ticker);
}

/** SECID без борда (GMKN… — ключи MOEX_KNOWN_SPLITS). */
export function secidOf(ticker: string): string {
  return ticker.split(".")[0] ?? ticker;
}

interface DividendsApiResponse { dividends: DividendRecord[]; supported: boolean; }
interface RuoniaApiResponse { points: RuoniaPoint[]; stale: boolean; fetchedAt: string | null; }

/** RAM-кеш кривой RUONIA + дедуп параллельных запросов (сброс — только перезагрузка). */
let ruoniaCache: RuoniaPoint[] | null = null;
let ruoniaInFlight: Promise<RuoniaPoint[]> | null = null;

export function fetchRuoniaCurve(): Promise<RuoniaPoint[]> {
  if (ruoniaCache) return Promise.resolve(ruoniaCache);
  if (ruoniaInFlight) return ruoniaInFlight;
  const request = apiFetchRaw<RuoniaApiResponse>("/api/ruonia")
    .then(({ ok, body }) => {
      const list = ok && body?.points ? body.points : [];
      if (ok && list.length > 0) ruoniaCache = list;
      return list;
    })
    .catch((error: unknown) => {
      console.warn("RUONIA failed:", String(error));
      return [] as RuoniaPoint[];
    })
    .finally(() => { ruoniaInFlight = null; });
  ruoniaInFlight = request;
  return request;
}

/** RAM-кеш дивидендов по тикеру + дедуп параллельных запросов (сброс — только перезагрузка). */
const dividendsCache = new Map<string, DividendRecord[]>();
const dividendsInFlight = new Map<string, Promise<DividendRecord[]>>();

function fetchDividends(ticker: string): Promise<DividendRecord[]> {
  const cached = dividendsCache.get(ticker);
  if (cached) return Promise.resolve(cached);
  const running = dividendsInFlight.get(ticker);
  if (running) return running;
  const request = apiFetchRaw<DividendsApiResponse>(`/api/chart/dividends?ticker=${encodeURIComponent(ticker)}`)
    .then(({ ok, body }) => {
      const list = ok && body?.supported ? body.dividends : [];
      if (ok) dividendsCache.set(ticker, list);
      return list;
    })
    .catch((error: unknown) => {
      console.warn(`Dividends ${ticker} failed:`, String(error));
      return [] as DividendRecord[];
    })
    .finally(() => { dividendsInFlight.delete(ticker); });
  dividendsInFlight.set(ticker, request);
  return request;
}

/** RAM-кеш ряда макро-режима + дедуп параллельных запросов (сброс — только перезагрузка). */
let macroRegimeCache: MacroRegimePoint[] | null = null;
let macroRegimeInFlight: Promise<MacroRegimePoint[]> | null = null;

interface MacroRegimeApiResponse {
  points: MacroRegimePoint[];
}

/** Ленивая загрузка ряда макро-режима; только при активном Тестере с фильтром — иначе 0 запросов. */
export function fetchMacroRegimeSeries(): Promise<MacroRegimePoint[]> {
  if (macroRegimeCache) return Promise.resolve(macroRegimeCache);
  if (macroRegimeInFlight) return macroRegimeInFlight;
  const request = apiFetchRaw<MacroRegimeApiResponse>("/api/market/macro-regime-series")
    .then(({ ok, body }) => {
      const points = ok && body?.points ? body.points : [];
      if (ok && points.length > 0) macroRegimeCache = points;
      return points;
    })
    .catch((error: unknown) => {
      console.warn("Macro regime series failed:", String(error));
      return [] as MacroRegimePoint[];
    })
    .finally(() => { macroRegimeInFlight = null; });
  macroRegimeInFlight = request;
  return request;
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
  const settingsStore = useChartSettings();
  const seeded = { ...loadConfig(), cashYieldPct: settingsStore.settings.value.backtest.cashYieldPct };
  const config = ref<BacktestConfig>(mergeBacktestConfig(seeded));
  const isOpen = ref(false);
  const showMarkers = ref(false);
  watch(config, (value) => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(value)); } catch { /* приватный режим — до перезагрузки */ }
    settingsStore.updateSection("backtest", { cashYieldPct: value.cashYieldPct });
  }, { deep: true });

  /** Открыта шторка или включены маркеры → считаем; иначе null (0 нагрузки). */
  const active = computed(() => isOpen.value || showMarkers.value);
  /** Дивиденды TQBR: ленивая загрузка при активном Тестере, сброс при смене тикера. */
  const dividends = ref<DividendRecord[]>([]);
  watch([active, ticker], ([isActive, current], _prev, onCleanup) => {
    if (!isActive || !isTqbrTicker(current)) {
      dividends.value = [];
      return;
    }
    // Синхронно: чужие дивиденды прежнего тикера не должны попасть в расчёт нового.
    dividends.value = dividendsCache.get(current) ?? [];
    let alive = true;
    onCleanup(() => { alive = false; });
    void fetchDividends(current).then((list) => {
      if (alive && ticker.value === current) dividends.value = list;
    });
  }, { immediate: true });
  /** Кривая RUONIA: ленивая однократная загрузка при первом открытии Тестера. */
  const ruonia = ref<RuoniaPoint[]>(ruoniaCache ?? []);
  watch(active, (isActive) => {
    if (!isActive || ruonia.value.length > 0) return;
    void fetchRuoniaCurve().then((points) => {
      if (points.length > 0) ruonia.value = points;
    });
  }, { immediate: true });
  /** Ряд макро-режима: ленивая однократная загрузка при фильтре + активном Тестере. */
  const macroRegime = ref<MacroRegimePoint[]>(macroRegimeCache ?? []);
  watch(() => active.value && config.value.useMacroRegimeFilter, (needed) => {
    if (!needed || macroRegime.value.length > 0) return;
    void fetchMacroRegimeSeries().then((points) => { macroRegime.value = points; });
  }, { immediate: true });
  const result = computed<BacktestResult | null>(() => {
    if (!active.value || candles.value.length === 0) return null;
    // isCrypto и secid не сериализуются в localStorage — выводятся из тикера сессии.
    return runProBacktest(
      candles.value, tf.value,
      { ...config.value, isCrypto: isCryptoTicker(ticker.value), secid: secidOf(ticker.value) },
      indicators.value, dividends.value, ruonia.value,
      config.value.useMacroRegimeFilter ? macroRegime.value : [],
    );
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
