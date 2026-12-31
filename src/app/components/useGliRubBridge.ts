/**
 * @fileoverview Композабл моста XAU/USD → XAU/RUB (Этап G4B): загрузка
 * /api/gli/rub-bridge, 5-мин модульный RAM-кэш + in-flight дедуп, раздельные
 * таймауты (15 с — peek RMLI, 45 с — холодный ?includeRmli=1, TD-77).
 * Общий кэш для карточки моста и полосы барьеров в калькуляторе.
 */

import { onUnmounted, ref, type Ref } from "vue";
import { apiFetchRaw, NETWORK_OFFLINE_ERROR } from "../api-client";
import type { GliRubBridgePayload } from "../../shared/gli-rub-bridge";

const CACHE_TTL_MS = 5 * 60 * 1000;
const FETCH_TIMEOUT_MS = 15_000;
const RMLI_TIMEOUT_MS = 45_000;

interface CacheEntry {
  at: number;
  payload: GliRubBridgePayload;
}

let cache: CacheEntry | null = null;
// Дедуп по флагу: обычный запрос не должен «съедать» клик «Подтянуть FX из RMLI».
const inFlight = new Map<boolean, Promise<GliRubBridgePayload | null>>();

function cachedPayload(): GliRubBridgePayload | null {
  return cache !== null && Date.now() - cache.at < CACHE_TTL_MS ? cache.payload : null;
}

async function fetchBridge(includeRmli: boolean): Promise<GliRubBridgePayload | null> {
  const url = includeRmli ? "/api/gli/rub-bridge?includeRmli=1" : "/api/gli/rub-bridge";
  const res = await apiFetchRaw<GliRubBridgePayload>(url, {
    timeoutMs: includeRmli ? RMLI_TIMEOUT_MS : FETCH_TIMEOUT_MS,
  });
  if (!res.ok || res.body === null) return null;
  cache = { at: Date.now(), payload: res.body };
  return res.body;
}

export interface GliRubBridgeApi {
  bridge: Ref<GliRubBridgePayload | null>;
  loading: Ref<boolean>;
  rmliBusy: Ref<boolean>;
  error: Ref<string | null>;
  loadBridge: (includeRmli?: boolean) => Promise<void>;
  refreshWithRmli: () => Promise<void>;
}

export function useGliRubBridge(): GliRubBridgeApi {
  const bridge = ref<GliRubBridgePayload | null>(null);
  const loading = ref(false);
  const rmliBusy = ref(false);
  const error = ref<string | null>(null);
  let alive = true;

  const run = async (includeRmli: boolean): Promise<void> => {
    if (includeRmli) rmliBusy.value = true;
    else loading.value = true;
    error.value = null;
    try {
      const pending = inFlight.get(includeRmli) ?? fetchBridge(includeRmli);
      inFlight.set(includeRmli, pending);
      const payload = await pending;
      inFlight.delete(includeRmli);
      if (!alive) return;
      if (payload !== null) {
        bridge.value = payload;
        error.value = null;
      } else {
        error.value = NETWORK_OFFLINE_ERROR;
      }
    } finally {
      inFlight.delete(includeRmli);
      if (alive) {
        loading.value = false;
        rmliBusy.value = false;
      }
    }
  };

  const loadBridge = async (includeRmli = false): Promise<void> => {
    if (!includeRmli) {
      const cached = cachedPayload();
      if (cached !== null) {
        bridge.value = cached;
        return;
      }
    }
    await run(includeRmli);
  };

  const refreshWithRmli = async (): Promise<void> => { await run(true); };

  onUnmounted(() => { alive = false; });

  return { bridge, loading, rmliBusy, error, loadBridge, refreshWithRmli };
}
