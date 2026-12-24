/**
 * @fileoverview Клиентский поллер живых котировок: раз в минуту дёргает
 * /api/quotes для открытого тикера (и его RS-пары) и отдаёт бары наружу.
 * На скрытой вкладке и при ручном выборе провайдера опрос не идёт.
 */

import { onUnmounted, ref, watch, type Ref } from "vue";
import { applyLiveBarInPlace, type LiveQuote } from "@shared/quote-merge";
import { setLiveQuoteSource } from "./chart-live-source";
import type { Candle } from "@shared/indicators";
import type { ChartTimeframe } from "@shared/candles-aggregate";
import { isSyntheticTicker } from "@shared/synthetic-series";

const POLL_INTERVAL_MS = 60_000;
const FETCH_TIMEOUT_MS = 10_000;

interface QuoteResponse {
  quotes: Record<string, {
    ticker: string;
    date: string;
    open: number;
    high: number;
    low: number;
    close: number;
    volume?: number;
    source: string;
    proxyLabel?: string;
    lane: string;
    updatedAt: string;
    stale: boolean;
  }>;
}

/** Живая котировка с сырым дневным объёмом (display-only, не пишется в историю). */
export interface ChartLiveQuote extends LiveQuote {
  liveVolume?: number;
}

export interface UseChartQuotesInput {
  /** Открытый тикер графика. */
  ticker: Ref<string>;
  /** RS-партнёр (нужен для панели относительной силы). */
  peer: Ref<string>;
  /** Ручной выбор провайдера: авто-пуллинг выключен. */
  provider: Ref<string>;
  /** Вкладка активна и видима. */
  active: Ref<boolean>;
  /** Дневной ряд графика — в него сливается живой бар. */
  candles: Ref<Candle[]>;
  /** Таймфрейм ряда: определяет бакет при слиянии. */
  tf: Ref<ChartTimeframe>;
  /** Колбэк живого бара (точечное обновление серии). */
  onQuote: (ticker: string, quote: ChartLiveQuote) => void;
}


export interface UseChartQuotesResult {
  /** Unix-мс следующего планового опроса (0 — опрос ещё не был запланирован). */
  nextPollAt: Ref<number>;
  /** Полоса открытого тикера: «fast» или «slow» (пусто — ответа ещё не было). */
  lane: Ref<string>;
  /** Unix-мс, когда сервер реально обновил бар (по updatedAt из ответа). */
  barUpdatedAt: Ref<number>;
}

export function useChartQuotes(input: UseChartQuotesInput): UseChartQuotesResult {
  /** Время следующего опроса — для таймера обратного отсчёта в тулбаре. */
  const nextPollAt = ref(0);
  const lane = ref("");
  const barUpdatedAt = ref(0);
  let timer: ReturnType<typeof setInterval> | null = null;
  let controller: AbortController | null = null;

  function isPolling(): boolean {
    return input.active.value
      && input.provider.value === "auto"
      && !isSyntheticTicker(input.ticker.value)
      && !document.hidden;
  }

  async function poll(): Promise<void> {
    if (!isPolling()) return;
    nextPollAt.value = Date.now() + POLL_INTERVAL_MS;
    const tickers = [...new Set([input.ticker.value, input.peer.value])].filter(Boolean);
    if (tickers.length === 0) return;
    controller?.abort();
    const ctl = new AbortController();
    controller = ctl;
    const timerId = setTimeout(() => ctl.abort(), FETCH_TIMEOUT_MS);
    try {
      const resp = await fetch(
        `/api/quotes?tickers=${encodeURIComponent(tickers.join(","))}&priority=1`,
        { signal: ctl.signal },
      );
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const body = (await resp.json()) as QuoteResponse;
      for (const raw of Object.values(body.quotes)) {
        const quote: LiveQuote = {
          ticker: raw.ticker,
          date: raw.date,
          open: raw.open,
          high: raw.high,
          low: raw.low,
          close: raw.close,
          ...(raw.volume !== undefined ? { volume: raw.volume } : {}),
        };
        if (quote.ticker === input.ticker.value) {
          setLiveQuoteSource(!raw.stale && raw.source !== "sqlite" ? raw.source : "");
          lane.value = raw.lane;
          barUpdatedAt.value = Date.parse(raw.updatedAt) || 0;
          const merged = applyLiveBarInPlace(input.candles.value, quote, input.tf.value);
          // В серию отдаём только слитый бар: сырой дневной quote с другой
          // шкалой даты (W/M/Y-бакет) LWC не примет, а пустой ряд — крашнет.
          if (merged) {
            const live = raw.volume !== undefined ? { liveVolume: raw.volume } : {};
            input.onQuote(quote.ticker, { ...quote, ...merged, ...live });
          }
          continue;
        }
        input.onQuote(quote.ticker, quote);
      }
    } catch (error) {
      const err = error as Error;
      if (err.name !== "AbortError") console.error("Chart quotes failed:", err.message);
    } finally {
      clearTimeout(timerId);
    }
  }

  function start(): void {
    if (timer) return;
    timer = setInterval(() => { void poll(); }, POLL_INTERVAL_MS);
  }

  function stop(): void {
    if (timer) clearInterval(timer);
    timer = null;
    controller?.abort();
    controller = null;
  }

  /** Возврат из фоновой вкладки браузера — опрос сразу, а не через минуту. */
  function onVisibility(): void {
    if (!document.hidden && input.active.value && input.provider.value === "auto") {
      void poll();
    }
  }

  // Смена тикера/партнёра — сразу опрашиваем, чтобы не ждать минуту.
  watch([input.ticker, input.peer], () => {
    // Бейдж источника относится к прошлому тикеру — сбрасываем.
    setLiveQuoteSource("");
    if (isSyntheticTicker(input.ticker.value)) {
      controller?.abort();
      controller = null;
      nextPollAt.value = 0;
      lane.value = "";
      barUpdatedAt.value = 0;
      return;
    }
    void poll();
  });
  watch(input.active, (active) => {
    // Уход с вкладки гасит таймер; возврат обязан его поднять заново,
    // иначе поллер умирает навсегда после первого переключения вкладок.
    if (active) {
      start();
      void poll();
      return;
    }
    stop();
  });
  watch(input.provider, (provider) => {
    if (provider !== "auto") {
      setLiveQuoteSource("");
      return;
    }
    if (input.active.value) void poll();
  });

  document.addEventListener("visibilitychange", onVisibility);
  onUnmounted(() => {
    document.removeEventListener("visibilitychange", onVisibility);
    stop();
  });
  start();
  // Первый запрос — сразу, а не через минуту: график не должен ждать интервал.
  void poll();
  return { nextPollAt, lane, barUpdatedAt };
}
