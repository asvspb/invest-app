/**
 * @fileoverview Ленивый контекст GLI для бейджа в панели «Сигналы» «Графика»
 * (Этап G4): 0 HTTP на других тикерах и при закрытой панели; модульный 5-мин
 * RAM-кэш + in-flight дедуп, таймаут 30 с (AbortController внутри apiFetchRaw).
 * ChartView.vue / useChartRender.ts / useChartData.ts не затрагиваются.
 */

import { onMounted, onUnmounted, ref, watch, type Ref } from "vue";
import { apiFetchRaw, NETWORK_OFFLINE_ERROR } from "../api-client";
import type { GliForecastPayload } from "../../shared/gli-model-types";

const CACHE_TTL_MS = 5 * 60 * 1000;
const FETCH_TIMEOUT_MS = 30_000;

interface CacheEntry {
  at: number;
  payload: GliForecastPayload;
}

let cache: CacheEntry | null = null;
let inFlight: Promise<GliForecastPayload | null> | null = null;

function cachedPayload(): GliForecastPayload | null {
  return cache !== null && Date.now() - cache.at < CACHE_TTL_MS ? cache.payload : null;
}

async function fetchForecast(): Promise<GliForecastPayload | null> {
  const res = await apiFetchRaw<GliForecastPayload>("/api/gli/forecast", { timeoutMs: FETCH_TIMEOUT_MS });
  if (!res.ok || res.body === null) return null;
  cache = { at: Date.now(), payload: res.body };
  return res.body;
}

export interface ChartGliContextApi {
  data: Ref<GliForecastPayload | null>;
  loading: Ref<boolean>;
  error: Ref<string | null>;
}

/** Ленивый контекст GLI: загрузка только при enabled() === true (xauusd + панель открыта). */
export function useChartGliContext(enabled: () => boolean): ChartGliContextApi {
  const data = ref<GliForecastPayload | null>(null);
  const loading = ref(false);
  const error = ref<string | null>(null);
  let alive = true;

  const ensure = (): void => {
    if (!enabled()) return;
    const cached = cachedPayload();
    if (cached !== null) {
      data.value = cached;
      error.value = null;
      return;
    }
    loading.value = true;
    inFlight = inFlight ?? fetchForecast();
    void inFlight.then((payload) => {
      inFlight = null;
      if (!alive) return;
      loading.value = false;
      if (payload !== null) {
        data.value = payload;
        error.value = null;
      } else {
        error.value = NETWORK_OFFLINE_ERROR;
      }
    });
  };

  onMounted(ensure);
  watch(enabled, (on) => { if (on) ensure(); });
  onUnmounted(() => { alive = false; });

  return { data, loading, error };
}
