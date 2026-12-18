/**
 * @fileoverview Состояние карточки «История цены и iNAV»: загрузка истории
 * (api-client с таймаутом), сессионный LRU-кеш, контролы окна/режима и
 * производные ряды через чистое ядро screener-bpif-history.
 */

import { computed, ref, watch } from "vue";
import { apiRequestJson } from "../api-client";
import {
  alignBpifHistory,
  computeBpifHistorySummary,
  pointByDateMap,
  toBpifHistoryChart,
  type BpifHistoryMode,
  type BpifHistoryRange,
  type BpifHistoryResponse,
} from "@shared/screener-bpif-history";
import type { ScreenerItem } from "@shared/screener-types";

const HISTORY_TIMEOUT_MS = 30_000;
const CLIENT_CACHE_LIMIT = 12;

interface CacheEntry { response: BpifHistoryResponse; ts: number }
const clientCache = new Map<string, CacheEntry>();

function cacheKey(item: ScreenerItem): string {
  const bpif = item.bpif;
  return `${item.secid}|${bpif?.inavId ?? "-"}|${bpif?.inavCurrency ?? "-"}|${bpif?.benchmarkId ?? "-"}`;
}

function remember(key: string, response: BpifHistoryResponse): void {
  clientCache.delete(key);
  clientCache.set(key, { response, ts: Date.now() });
  while (clientCache.size > CLIENT_CACHE_LIMIT) {
    const oldest = clientCache.keys().next().value;
    if (oldest === undefined) break;
    clientCache.delete(oldest);
  }
}

export function resetBpifHistoryClientCache(): void {
  clientCache.clear();
}

export function useBpifHistory(source: () => ScreenerItem | null) {
  const response = ref<BpifHistoryResponse | null>(null);
  const loading = ref(false);
  const errorText = ref("");
  const range = ref<BpifHistoryRange>("1y");
  const mode = ref<BpifHistoryMode>("price");
  const showBenchmark = ref(true);
  const collapsed = ref(false);
  let requestId = 0;

  const selectionKey = computed(() => {
    const item = source();
    return item === null ? "" : cacheKey(item);
  });

  async function load(refresh = false): Promise<void> {
    const item = source();
    if (item === null) {
      response.value = null;
      errorText.value = "";
      return;
    }
    const key = cacheKey(item);
    if (!refresh) {
      const hit = clientCache.get(key);
      if (hit !== undefined) {
        response.value = hit.response;
        errorText.value = "";
      }
    }
    const id = ++requestId;
    loading.value = true;
    errorText.value = "";
    try {
      const query = new URLSearchParams({ secid: item.secid });
      const bpif = item.bpif;
      if (bpif?.inavId) {
        query.set("inavId", bpif.inavId);
        query.set("inavCurrency", bpif.inavCurrency ?? "RUB");
      }
      if (bpif?.benchmarkId) query.set("benchmarkId", bpif.benchmarkId);
      if (refresh) query.set("refresh", "1");
      const data = await apiRequestJson<BpifHistoryResponse>(
        `/api/screener/bpif-history?${query.toString()}`,
        { timeoutMs: HISTORY_TIMEOUT_MS },
      );
      if (id !== requestId) return;
      response.value = data;
      remember(key, data);
    } catch (err) {
      if (id !== requestId) return;
      if (response.value === null) errorText.value = (err as Error).message;
    } finally {
      if (id === requestId) loading.value = false;
    }
  }

  watch(selectionKey, () => {
    response.value = null;
    errorText.value = "";
    void load(false);
  }, { immediate: true });

  const rows = computed(() => (response.value === null ? [] : alignBpifHistory(response.value, range.value)));
  const summary = computed(() => computeBpifHistorySummary(rows.value));
  const chartData = computed(() => toBpifHistoryChart(rows.value, mode.value));
  const pointByDate = computed(() => pointByDateMap(rows.value));
  const hasInav = computed(() => (response.value?.inav.length ?? 0) > 0);
  const hasBenchmark = computed(() =>
    response.value?.benchmarkId !== null && (response.value?.benchmark.length ?? 0) > 0);
  const isStale = computed(() => response.value?.stale === true);

  function refresh(): void {
    void load(true);
  }
  function toggleCollapsed(): void {
    collapsed.value = !collapsed.value;
  }
  function setRange(value: BpifHistoryRange): void {
    range.value = value;
  }
  function setMode(value: BpifHistoryMode): void {
    mode.value = value;
  }
  function toggleBenchmark(): void {
    showBenchmark.value = !showBenchmark.value;
  }

  return {
    response, loading, errorText, range, mode, showBenchmark, collapsed,
    rows, summary, chartData, pointByDate, hasInav, hasBenchmark, isStale,
    refresh, toggleCollapsed, setRange, setMode, toggleBenchmark,
  };
}
