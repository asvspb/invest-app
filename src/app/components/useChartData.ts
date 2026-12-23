/**
 * @fileoverview Chart data loading: one selected series per timeframe (+ the RS peer
 * for IMOEX/RGBI only) via GET /api/chart. Switching instruments renders the
 * session cache instantly and revalidates in the background
 * (spec-chart-stale-while-revalidate §2.3).
 */

import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { relativeStrength, type Candle } from "@shared/indicators";
import type { ChartSeriesKind, ChartTimeframe, ChartUnit } from "@shared/candles-aggregate";
import { hasRsPane, rsPeer } from "./chart-tickers";
import type { SplitAdjustEvent } from "@shared/chart-split-adjust";
import { isSyntheticTicker, type SyntheticStatsPayload } from "@shared/synthetic-series";
import { hasCandlesChanged, REVALIDATE_DELAYS_MS, sessionCacheGet, sessionCacheSet } from "./chart-session-cache";
import { fetchChart, loadImoexBenchmark, FETCH_TIMEOUT_MS, type ChartResponse } from "./chart-fetch";
import {
  CHART_SELECT_EVENT, isValidChartTicker, readStoredTicker, resolveInitialTicker, writeStoredTicker,
} from "./chart-initial-ticker";
import { getSavedTickerTf, saveTickerTf } from "./chart-view-storage";

/** Пауза перед тихим повтором: провайдер был недоступен, данные могли устареть. */
const STALE_RETRY_DELAY_MS = 20_000;

export const ERROR_TEXT = {
  main: "не удалось загрузить данные графика",
  rs: "не удалось загрузить второй индекс для панели относительной силы",
} as const;

export function useChartData() {
  const ticker = ref(resolveInitialTicker(readStoredTicker(), isValidChartTicker));
  const tf = ref<ChartTimeframe>(getSavedTickerTf(ticker.value));
  /** Тикер, к которому относятся текущие candles (не опережает загрузку). */
  const loadedTicker = ref("");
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
  /** Фоновое обновление провайдером идёт — иконка «Обновить» мягко вращается. */
  const revalidating = ref(false);
  /** Отставание данных в торговых днях: 0 — за последний ожидаемый день. */
  const lagDays = ref(0);
  /** Вид ряда: свечи или линия (доходности ОФЗ, курсы — одно значение на дату). */
  const seriesKind = ref<ChartSeriesKind>("ohlc");
  /** Единица значения: "" или "%" (проценты годовых). */
  const unit = ref<ChartUnit>("");
  /** Корректировки истории на сплиты (TD-61) — для бейджа «⇒ /k» в легенде. */
  const splitAdjustments = ref<SplitAdjustEvent[]>([]);
  /** Статистика 5Y для синтетических макро-рацио (SYN:*). */
  const synthetic = ref<SyntheticStatsPayload | null>(null);

  let controller: AbortController | null = null;
  let requestSeq = 0;
  let staleRetryTimer: ReturnType<typeof setTimeout> | null = null;
  let staleRetryDone = false;
  let revalidateTimer: ReturnType<typeof setTimeout> | null = null;
  let revalidateAttempt = 0;

  function clearRevalidateTimer(): void {
    if (revalidateTimer) {
      clearTimeout(revalidateTimer);
      revalidateTimer = null;
    }
    revalidateAttempt = 0;
  }

  /** Ступенчатый re-GET без refresh: фон на сервере мог уже дописать свечи. */
  function scheduleRevalidate(): void {
    if (revalidateTimer) return;
    const delay: number | undefined = REVALIDATE_DELAYS_MS[revalidateAttempt];
    if (delay === undefined) {
      // Лестница исчерпана: снимаем флаг и передаём управление тихому повтору.
      revalidating.value = false;
      if (stale.value) scheduleStaleRetry();
      return;
    }
    revalidateTimer = setTimeout(() => {
      revalidateTimer = null;
      revalidateAttempt += 1;
      void refresh(false);
    }, delay);
  }

  function applyResponse(resp: ChartResponse, seq: number): void {
    if (seq !== requestSeq) return; // superseded by a newer request
    source.value = resp.source ?? "";
    cached.value = resp.cached === true;
    stale.value = resp.stale === true;
    lagDays.value = resp.lagDays ?? 0;
    seriesKind.value = resp.seriesKind ?? "ohlc";
    unit.value = resp.unit ?? "";
    splitAdjustments.value = resp.splitAdjustments ?? [];
    synthetic.value = resp.synthetic ?? null;
    if (resp.revalidating === true) {
      revalidating.value = true;
      scheduleRevalidate();
      return;
    }
    revalidating.value = false;
    clearRevalidateTimer();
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
      void refresh(false);
    }, STALE_RETRY_DELAY_MS);
  }

  /** Записывает ответ в сессионный кеш и возвращает его свечи. */
  function cacheResponse(resp: ChartResponse, name: string): Candle[] {
    sessionCacheSet(`${name}|${resp.tf}`, {
      candles: resp.points,
      peer: [],
      stale: resp.stale === true,
      synthetic: resp.synthetic ?? null,
    });
    return resp.points;
  }

  function applyResult(result: PromiseSettledResult<ChartResponse | null>, name: string, seq: number, isMain: boolean): boolean {
    if (result.status === "rejected") {
      console.error(`Chart ${name} failed:`, result.reason);
      return false;
    }
    const resp = result.value;
    if (!resp) return false;
    const points = cacheResponse(resp, name);
    if (isMain && seq === requestSeq && name === ticker.value
      && candles.value.length > 0 && !hasCandlesChanged(candles.value, points)) {
      applyResponse(resp, seq); // фон не изменил бары — свечи не трогаем (без setData)
    } else if (isMain) {
      candles.value = points;
      loadedTicker.value = name;
      applyResponse(resp, seq);
    } else if (seq === requestSeq) {
      peer.value = points;
    }
    return true;
  }

  async function refresh(force = false): Promise<void> {
    const seq = ++requestSeq;
    if (force) clearRevalidateTimer();
    controller?.abort();
    const ctl = new AbortController();
    controller = ctl;
    const timer = setTimeout(() => {
      if (seq === requestSeq) ctl.abort();
    }, FETCH_TIMEOUT_MS);
    const reqTicker = ticker.value;
    const withRs = hasRsPane(reqTicker);
    loading.value = true;
    error.value = "";
    rsError.value = "";
    try {
      const [main, rs] = await Promise.allSettled([
        fetchChart(reqTicker, tf.value, force, provider.value, ctl.signal),
        withRs ? fetchChart(rsPeer(reqTicker), tf.value, force, provider.value, ctl.signal) : Promise.resolve(null),
      ]);
      if (seq !== requestSeq) return;
      const mainOk = applyResult(main, reqTicker, seq, true);
      const rsOk = !withRs || applyResult(rs, rsPeer(reqTicker), seq, false);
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

  function resetStreamState(): void {
    staleRetryDone = false;
    if (staleRetryTimer) { clearTimeout(staleRetryTimer); staleRetryTimer = null; }
    clearRevalidateTimer();
  }

  /** Сессионный кеш (мгновенно) или пустой экран, затем одна загрузка (ticker, tf). */
  function switchData(t: string, frame: ChartTimeframe): void {
    resetStreamState();
    const cachedEntry = sessionCacheGet(`${t}|${frame}`);
    if (cachedEntry) {
      // Сессионный кеш: рисуем сразу, без кадра пустого экрана.
      candles.value = cachedEntry.candles;
      peer.value = cachedEntry.peer;
      stale.value = cachedEntry.stale;
      revalidating.value = true;
      error.value = "";
      rsError.value = "";
      synthetic.value = cachedEntry.synthetic ?? null;
      loadedTicker.value = t;
    } else {
      // Другой инструмент без кеша — старые свечи не показываем.
      candles.value = [];
      peer.value = [];
      splitAdjustments.value = [];
      synthetic.value = null;
      revalidating.value = false;
      loadedTicker.value = "";
    }
    void refresh(false);
  }

  watch(ticker, (t) => {
    writeStoredTicker(t);
    const nextTf = getSavedTickerTf(t);
    if (nextTf !== tf.value) tf.value = nextTf;
    switchData(t, tf.value);
  });

  /** Явный выбор ТФ владельцем: сохраняет tf тикера и defaultTf, ровно один запрос. */
  function setTf(frame: ChartTimeframe): void {
    if (frame === tf.value) return;
    saveTickerTf(ticker.value, frame);
    tf.value = frame;
    switchData(ticker.value, frame);
  }
  /** Cross-component deep link: another tab's chip asks the chart to open a ticker. */
  const onSelectTicker = (event: Event): void => {
    const detail = (event as CustomEvent<{ ticker?: unknown }>).detail;
    if (typeof detail?.ticker === "string" && isValidChartTicker(detail.ticker)) ticker.value = detail.ticker;
  };
  onMounted(() => {
    document.addEventListener(CHART_SELECT_EVENT, onSelectTicker);
    // Без принудительного обновления: сервер сам решает, отстают ли данные
    // (провайдеры лимитируют частоту запросов — лишний запрос = 429).
    void refresh();
  });
  onUnmounted(() => {
    document.removeEventListener(CHART_SELECT_EVENT, onSelectTicker);
    requestSeq += 1;
    controller?.abort();
    if (staleRetryTimer) clearTimeout(staleRetryTimer);
    clearRevalidateTimer();
  });

  watch(provider, (p) => {
    try { localStorage.setItem("chart-provider", p); } catch { /* ignore */ }
    if (!isSyntheticTicker(ticker.value)) void refresh(true);
  });

  const benchCandles = ref<Candle[]>([]);
  /** Ленивая подгрузка IMOEX (при активных RS/Сигналах); бенчмарк независим от тикера. */
  async function ensureBenchmark(): Promise<void> {
    benchCandles.value = await loadImoexBenchmark(tf.value, new AbortController().signal);
  }

  return {
    ticker, loadedTicker, tf, setTf, provider, candles, loading, error, rsError, source, cached, stale, revalidating,
    splitAdjustments, synthetic,
    lagDays, seriesKind, unit, refresh, rsPoints, benchCandles, ensureBenchmark,
  };
}
