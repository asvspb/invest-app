/**
 * @fileoverview HTTP layer of the chart data: GET /api/chart plus the lazy
 * IMOEX benchmark loader (Mansfield RS). Extracted from useChartData
 * (300-line cap, spec-chart-stale-while-revalidate).
 */

import type { Candle } from "@shared/indicators";
import { KS_EXPECT_TICKER } from "@shared/ks-expect-indicator";
import type { ChartSeriesKind, ChartTimeframe, ChartUnit } from "@shared/candles-aggregate";
import type { SplitAdjustEvent } from "@shared/chart-split-adjust";
import type { SyntheticStatsPayload } from "@shared/synthetic-series";

const FETCH_TIMEOUT_MS = 30_000;
/** Calendar days of daily history to request: enough bars for SMA-200 on every tf. */
export const DAYS_BY_TF: Record<ChartTimeframe, number> = { D: 15000, W: 15000, M: 15000, Y: 15000 };

export interface ChartResponse {
  ticker: string;
  tf: ChartTimeframe;
  points: Candle[];
  cached?: boolean;
  stale?: boolean;
  /** Фоновое обновление провайдером запущено — клиент повторит GET по лестнице. */
  revalidating?: boolean;
  source?: string;
  /** Отставание от последнего ожидаемого торгового дня (в торговых днях). */
  lagDays?: number;
  /** Вид ряда: свечи или линия (доходности, курсы). */
  seriesKind?: ChartSeriesKind;
  /** Единица значения ("%" — проценты годовых). */
  unit?: ChartUnit;
  /** Корректировки истории на сплиты (TD-61); пустой/отсутствующий — их не было. */
  splitAdjustments?: SplitAdjustEvent[];
  /** Статистика 5Y для синтетических макро-рацио (SYN:*). */
  synthetic?: SyntheticStatsPayload;
}

export async function fetchChart(
  ticker: string,
  tf: ChartTimeframe,
  force: boolean,
  provider: string,
  signal: AbortSignal,
): Promise<ChartResponse> {
  const suffix = force ? "&refresh=true" : "";
  const prov = provider !== "auto" ? `&provider=${encodeURIComponent(provider)}` : "";
  const resp = await fetch(
    `/api/chart?ticker=${encodeURIComponent(ticker)}&tf=${tf}&days=${DAYS_BY_TF[tf]}${suffix}${prov}`,
    { signal },
  );
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return (await resp.json()) as ChartResponse;
}

/** RAM-кеш бенчмарка IMOEX на сессию: ключ `${tf}` → агрегированные свечи. */
const imoexCache = new Map<string, Candle[]>();
let imoexInFlight: Promise<Candle[]> | null = null;

/** Ленивая загрузка IMOEX (Mansfield RS) через /api/chart: RAM-кеш, мягкий фолбэк. */
export async function loadImoexBenchmark(tf: ChartTimeframe, signal: AbortSignal): Promise<Candle[]> {
  const cachedCandles = imoexCache.get(tf);
  if (cachedCandles) return cachedCandles;
  if (!imoexInFlight) imoexInFlight = fetchChart("IMOEX", tf, false, "auto", signal)
    .then((resp) => {
      const rows: Candle[] = resp.points.map((p) => ({ date: p.date, open: p.open, high: p.high, low: p.low, close: p.close, volume: p.volume }));
      imoexCache.set(tf, rows);
      return rows;
    })
    .catch((reason: unknown) => {
      console.warn(`Бенчмарк IMOEX недоступен (${String(reason)}) — панель RS деградирует`);
      return [] as Candle[];
    })
    .finally(() => { imoexInFlight = null; });
  return imoexInFlight;
}

/** RAM-кеш дневного ряда «Ожидание КС»: сбой сети не залипает пустым. */
let ksExpectCache: Candle[] | null = null;
let ksExpectInFlight: Promise<Candle[]> | null = null;

/** Сброс RAM-кеша «Ожидание КС» (для тестов/диагностики). */
export function clearKsExpectCache(): void { ksExpectCache = null; }

/**
 * Ленивая загрузка SYN:KS_EXPECT_1Y (D) через /api/chart: RAM-кеш + in-flight дедуп,
 * мягкий фолбэк (console.warn + []), пустой ответ в кеш не пишется.
 */
export async function loadKsExpectDaily(signal: AbortSignal, force = false): Promise<Candle[]> {
  if (force) ksExpectCache = null;
  const cached = ksExpectCache;
  if (cached && cached.length > 0) return cached;
  if (!force && ksExpectInFlight) return ksExpectInFlight;
  const pending = fetchChart(KS_EXPECT_TICKER, "D", force, "auto", signal)
    .then((resp) => {
      if (resp.points.length > 0) ksExpectCache = resp.points;
      return resp.points;
    })
    .catch((reason: unknown) => {
      console.warn(`${KS_EXPECT_TICKER} недоступен (${String(reason)}) — панель «Ожидание КС» деградирует`);
      return [] as Candle[];
    })
    .finally(() => { ksExpectInFlight = null; });
  if (!force) ksExpectInFlight = pending;
  return pending;
}

/** Таймаут клиентского запроса: больше, чем каскад внешних провайдеров. */
export { FETCH_TIMEOUT_MS };
