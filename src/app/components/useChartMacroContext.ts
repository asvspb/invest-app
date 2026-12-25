/**
 * @fileoverview Контекст «Макро-фон» (6-я справочная ось, Этап M4): ленивая загрузка
 * /api/market/stress + /api/market/breadth (Promise.allSettled — отказ одного источника
 * не ломает другой), 5-мин RAM-кэш + in-flight дедуп, таймаут 10 с (AbortController
 * внутри apiFetchRaw). Композабл монтируется внутри ChartSignalPanel.vue → пока панель
 * закрыта, 0 запросов; ChartView.vue не трогается.
 */

import { onMounted, onUnmounted, ref, type Ref } from "vue";
import { buildChartMacroContext, type ChartMacroContext } from "@shared/chart-macro-context";
import type { MarketBreadthSnapshot } from "@shared/market-breadth";
import type { MarketStressSnapshot } from "@shared/systemic-stress";
import { apiFetchRaw } from "../api-client";

const CACHE_TTL_MS = 5 * 60 * 1000;
const FETCH_TIMEOUT_MS = 10_000;

interface CacheEntry {
  at: number;
  stress: MarketStressSnapshot | null;
  breadth: MarketBreadthSnapshot | null;
}

const UNAVAILABLE: ChartMacroContext = buildChartMacroContext(null, null);

let cache: CacheEntry | null = null;
let inFlight: Promise<CacheEntry> | null = null;

async function fetchBoth(): Promise<CacheEntry> {
  const [stressSettled, breadthSettled] = await Promise.allSettled([
    apiFetchRaw<MarketStressSnapshot>("/api/market/stress", { timeoutMs: FETCH_TIMEOUT_MS }),
    apiFetchRaw<MarketBreadthSnapshot>("/api/market/breadth", { timeoutMs: FETCH_TIMEOUT_MS }),
  ]);
  const stress = stressSettled.status === "fulfilled" && stressSettled.value.ok ? stressSettled.value.body : null;
  const breadth = breadthSettled.status === "fulfilled" && breadthSettled.value.ok ? breadthSettled.value.body : null;
  return { at: Date.now(), stress, breadth };
}

function cachedEntry(): CacheEntry | null {
  return cache !== null && Date.now() - cache.at < CACHE_TTL_MS ? cache : null;
}

export interface ChartMacroContextApi {
  context: Ref<ChartMacroContext>;
  loading: Ref<boolean>;
}

/** Ленивый контекст «Макро-фон»: загрузка при монтировании панели «Сигналы». */
export function useChartMacroContext(): ChartMacroContextApi {
  const context = ref<ChartMacroContext>(UNAVAILABLE);
  const loading = ref(false);
  let alive = true;

  onMounted(() => {
    const cached = cachedEntry();
    if (cached) {
      context.value = buildChartMacroContext(cached.stress, cached.breadth);
      return;
    }
    loading.value = true;
    inFlight = inFlight ?? fetchBoth();
    void inFlight.then((entry) => {
      // Полностью пустой ответ (оба источника недоступны) в кэш не пишем —
      // следующее открытие панели повторит попытку.
      if (entry.stress !== null || entry.breadth !== null) cache = entry;
      if (alive) {
        context.value = buildChartMacroContext(entry.stress, entry.breadth);
        loading.value = false;
      }
    });
  });

  onUnmounted(() => {
    alive = false;
  });

  return { context, loading };
}
