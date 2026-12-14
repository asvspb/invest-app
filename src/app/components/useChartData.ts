/**
 * @fileoverview Chart data loading: one selected series per timeframe (+ the RS peer
 * for IMOEX/RGBI only) via GET /api/chart.
 */

import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { relativeStrength, type Candle } from "@shared/indicators";
import type { ChartSeriesKind, ChartTimeframe, ChartUnit } from "@shared/candles-aggregate";
import { hasRsPane, rsPeer } from "./chart-tickers";

const FETCH_TIMEOUT_MS = 30_000;
/** Пауза перед тихим повтором: провайдер был недоступен, данные могли устареть. */
const STALE_RETRY_DELAY_MS = 20_000;

/** Calendar days of daily history to request: enough bars for SMA-200 on every tf. */
const DAYS_BY_TF: Record<ChartTimeframe, number> = { D: 15000, W: 15000, M: 15000, Y: 15000 };

export const ERROR_TEXT = {
  main: "не удалось загрузить данные графика",
  rs: "не удалось загрузить второй индекс для панели относительной силы",
} as const;

interface ChartResponse {
  ticker: string;
  tf: ChartTimeframe;
  points: Candle[];
  cached?: boolean;
  stale?: boolean;
  source?: string;
  /** Отставание от последнего ожидаемого торгового дня (в торговых днях). */
  lagDays?: number;
  /** Вид ряда: свечи или линия (доходности, курсы). */
  seriesKind?: ChartSeriesKind;
  /** Единица значения ("%" — проценты годовых). */
  unit?: ChartUnit;
}

async function fetchChart(
  ticker: string,
  tf: ChartTimeframe,
  force: boolean,
  provider: string,
  signal: AbortSignal,
): Promise<ChartResponse> {
  const suffix = force ? "&refresh=true" : "";
  const prov = provider !== "auto" ? `&provider=${encodeURIComponent(provider)}` : "";
  const resp = await fetch(
    `/api/chart?ticker=${ticker}&tf=${tf}&days=${DAYS_BY_TF[tf]}${suffix}${prov}`,
    { signal },
  );
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return (await resp.json()) as ChartResponse;
}

const TICKER_KEY = "chart-ticker";

/** document-event: чип Pro-сигнала просит график открыть тикер (см. SectorTrafficLight). */
export const CHART_OPEN_TICKER_EVENT = "chart:open-ticker";

/** RAM-кеш бенчмарка IMOEX на сессию: ключ `${tf}` → агрегированные свечи. */
const imoexCache = new Map<string, Candle[]>();
let imoexInFlight: Promise<Candle[]> | null = null;

/** Ленивая загрузка IMOEX (Mansfield RS) через /api/chart: RAM-кеш, мягкий фолбэк. */
async function loadImoexBenchmark(tf: ChartTimeframe, signal: AbortSignal): Promise<Candle[]> {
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

const TF_KEY = "chart-tf";
const VALID_TFS = new Set<string>(["D", "W", "M", "Y"]);

function loadSavedTicker(): string {
  try { return localStorage.getItem(TICKER_KEY) || "IMOEX"; } catch { return "IMOEX"; }
}

function loadSavedTf(): ChartTimeframe {
  try {
    const v = localStorage.getItem(TF_KEY);
    return v && VALID_TFS.has(v) ? (v as ChartTimeframe) : "D";
  } catch { return "D"; }
}

export function useChartData() {
  const ticker = ref(loadSavedTicker());
  const tf = ref<ChartTimeframe>(loadSavedTf());
  const provider = ref<string>((() => { try { return localStorage.getItem("chart-provider") || "auto"; } catch { return "auto"; } })());
  const candles = ref<Candle[]>([]);
  /** The other index of the RS pair (loaded only for IMOEX/RGBI). */
  const peer = ref<Candle[]>([]);
  const loading = ref(false);
  const error = ref("");
  const rsError = ref("");
  const source = ref("");
  const cached = ref(false);
  const stale = ref(false);
  /** Отставание данных в торговых днях: 0 — за последний ожидаемый день. */
  const lagDays = ref(0);
  /** Вид ряда: свечи или линия (доходности ОФЗ, курсы — одно значение на дату). */
  const seriesKind = ref<ChartSeriesKind>("ohlc");
  /** Единица значения: "" или "%" (проценты годовых). */
  const unit = ref<ChartUnit>("");

  let controller: AbortController | null = null;
  let requestSeq = 0;
  let staleRetryTimer: ReturnType<typeof setTimeout> | null = null;
  let staleRetryDone = false;

  function applyResponse(resp: ChartResponse, seq: number): void {
    if (seq !== requestSeq) return; // superseded by a newer request
    source.value = resp.source ?? "";
    cached.value = resp.cached === true;
    stale.value = resp.stale === true;
    lagDays.value = resp.lagDays ?? 0;
    seriesKind.value = resp.seriesKind ?? "ohlc";
    unit.value = resp.unit ?? "";
    if (resp.stale === true) {
      // Служебная информация: провайдер не ответил, показан кеш.
      console.info(`Chart ${ticker.value}: провайдер недоступен, показан кеш (${resp.source ?? "?"})`);
      scheduleStaleRetry();
    } else {
      staleRetryDone = false;
    }
  }

  /**
   * Тихий повтор без force: принудительное обновление обошло бы backoff сервера
   * и снова долбило бы провайдера, у которого сейчас лимит частоты.
   */
  function scheduleStaleRetry(): void {
    if (staleRetryDone) return;
    staleRetryDone = true;
    staleRetryTimer = setTimeout(() => {
      staleRetryTimer = null;
      void refresh();
    }, STALE_RETRY_DELAY_MS);
  }

  function applyResult(
    result: PromiseSettledResult<ChartResponse | null>,
    target: { value: Candle[] },
    name: string,
    seq: number,
  ): boolean {
    if (result.status === "rejected") {
      console.error(`Chart ${name} failed:`, result.reason);
      return false;
    }
    const resp = result.value;
    if (!resp) return false;
    target.value = resp.points;
    if (name === ticker.value) applyResponse(resp, seq);
    return true;
  }

  async function refresh(force = false): Promise<void> {
    const seq = ++requestSeq;
    controller?.abort();
    const ctl = new AbortController();
    controller = ctl;
    const timer = setTimeout(() => {
      if (seq === requestSeq) ctl.abort();
    }, FETCH_TIMEOUT_MS);
    const withRs = hasRsPane(ticker.value);
    loading.value = true;
    error.value = "";
    rsError.value = "";
    try {
      const [main, rs] = await Promise.allSettled([
        fetchChart(ticker.value, tf.value, force, provider.value, ctl.signal),
        withRs ? fetchChart(rsPeer(ticker.value), tf.value, force, provider.value, ctl.signal) : Promise.resolve(null),
      ]);
      if (seq !== requestSeq) return;
      const mainOk = applyResult(main, candles, ticker.value, seq);
      const rsOk = !withRs || applyResult(rs, peer, rsPeer(ticker.value), seq);
      if (!mainOk) error.value = ERROR_TEXT.main;
      else if (!rsOk) rsError.value = ERROR_TEXT.rs;
      if (!withRs) peer.value = [];
    } finally {
      clearTimeout(timer);
      if (seq === requestSeq) {
        loading.value = false;
        controller = null;
      }
    }
  }

  /** RS is always IMOEX to RGBI, whichever of the two is selected. */
  const rsPoints = computed(() => {
    const a = ticker.value === "RGBI" ? peer.value : candles.value;
    const b = ticker.value === "RGBI" ? candles.value : peer.value;
    return hasRsPane(ticker.value) ? relativeStrength(a, b) : [];
  });

  watch([ticker, tf], ([t, frame], [prevTicker]) => {
    try {
      localStorage.setItem(TICKER_KEY, t);
      localStorage.setItem(TF_KEY, frame);
    } catch { /* ignore */ }
    staleRetryDone = false;
    if (staleRetryTimer) {
      clearTimeout(staleRetryTimer);
      staleRetryTimer = null;
    }
    // Другой инструмент — старые свечи не показываем: иначе на графике остался
    // бы ряд прежнего тикера, а подпись уже новая.
    if (t !== prevTicker) {
      candles.value = [];
      peer.value = [];
    }
    void refresh();
  });
  /** Cross-component deep link: another tab's chip asks the chart to open a ticker. */
  const onOpenTicker = (event: Event): void => {
    const detail = (event as CustomEvent<{ ticker?: unknown }>).detail;
    if (typeof detail?.ticker === "string" && detail.ticker) ticker.value = detail.ticker;
  };
  onMounted(() => {
    document.addEventListener(CHART_OPEN_TICKER_EVENT, onOpenTicker);
    // Без принудительного обновления: сервер сам решает, отстают ли данные
    // (провайдеры лимитируют частоту запросов — лишний запрос = 429).
    void refresh();
  });
  onUnmounted(() => {
    document.removeEventListener(CHART_OPEN_TICKER_EVENT, onOpenTicker);
    requestSeq += 1;
    controller?.abort();
    if (staleRetryTimer) clearTimeout(staleRetryTimer);
  });

  watch(provider, (p) => {
    try { localStorage.setItem("chart-provider", p); } catch { /* ignore */ }
    void refresh(true);
  });

  const benchCandles = ref<Candle[]>([]);
  /** Ленивая подгрузка IMOEX (при активных RS/Сигналах); бенчмарк независим от тикера. */
  async function ensureBenchmark(): Promise<void> {
    benchCandles.value = await loadImoexBenchmark(tf.value, new AbortController().signal);
  }

  return {
    ticker, tf, provider, candles, loading, error, rsError, source, cached, stale, lagDays,
    seriesKind, unit, refresh, rsPoints, benchCandles, ensureBenchmark,
  };
}
