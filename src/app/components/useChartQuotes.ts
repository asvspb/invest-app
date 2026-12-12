/**
 * @fileoverview Клиентский поллер живых котировок: раз в минуту дёргает
 * /api/quotes для открытого тикера (и его RS-пары) и отдаёт бары наружу.
 * На скрытой вкладке и при ручном выборе провайдера опрос не идёт.
 */

import { onUnmounted, ref, watch, type Ref } from "vue";
import { mergeLiveBar, type LiveQuote } from "@shared/quote-merge";
import { setLiveQuoteSource } from "./chart-live-source";
import type { Candle } from "@shared/indicators";
import type { ChartTimeframe } from "@shared/candles-aggregate";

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
  onQuote: (ticker: string, quote: LiveQuote) => void;
}


// shortcut: ряд мутируется по месту — setData() сбрасывал бы масштаб и позицию → docs/tech-debt.md (TD-50)
/**
 * Влить живой бар в ряд по месту: идентичность массива сохраняется, иначе
 * render() увидит «новые данные» и вызовет setData() — это сбрасывает
 * масштаб и позицию прокрутки графика.
 */
function applyLiveBarInPlace(
  candles: Candle[],
  quote: LiveQuote,
  tf: ChartTimeframe,
): Candle | null {
  const merged = mergeLiveBar(candles, quote, tf);
  if (!merged) return null;
  const last = merged.candles.at(-1);
  if (!last) return null;
  if (merged.candles.length > candles.length) {
    candles.push(last);
    return last;
  }
  Object.assign(candles[candles.length - 1]!, last);
  return last;
}

export function useChartQuotes(input: UseChartQuotesInput): void {
  const lastTick = ref(0);
  let timer: ReturnType<typeof setInterval> | null = null;
  let controller: AbortController | null = null;

  function isPolling(): boolean {
    return input.active.value && input.provider.value === "auto" && !document.hidden;
  }

  async function poll(): Promise<void> {
    if (!isPolling()) return;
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
          setLiveQuoteSource(raw.source);
          const merged = applyLiveBarInPlace(input.candles.value, quote, input.tf.value);
          // В серию отдаём слитый бар (его high/low шире исходного).
          input.onQuote(quote.ticker, merged ? { ...quote, ...merged } : quote);
          continue;
        }
        input.onQuote(quote.ticker, quote);
      }
      lastTick.value = Date.now();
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

  // Смена тикера/партнёра — сразу опрашиваем, чтобы не ждать минуту.
  watch([input.ticker, input.peer], () => { void poll(); });
  watch(input.active, (active) => {
    if (active) void poll();
    else stop();
  });

  onUnmounted(stop);
  start();
  // Первый запрос — сразу, а не через минуту: график не должен ждать интервал.
  void poll();
}
