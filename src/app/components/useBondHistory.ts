/**
 * @fileoverview Состояние карточки «Динамика тела облигации»: загрузка истории
 * (AbortController внутри api-client + requestId против гонок), сессионный
 * LRU-кеш, контролы графика и трансформы серий через чистое ядро.
 */

import { computed, ref, watch, type Ref } from "vue";
import { apiRequestJson } from "../api-client";
import type { BondIssDetails } from "@shared/bond-moex";
import {
  computeBondHistorySummary, computeRangeFromDate, toBondParSeries, toBondPriceSeries, toBondYtmSeries,
  type BondHistoryChartType, type BondHistoryRange, type BondHistoryResponse, type BondHistoryUnit,
} from "@shared/bond-history";

/** Холодный бэкфилл на сервере до 25 с (HISTORY_TOTAL_TIMEOUT_MS) — клиент ждёт дольше. */
const HISTORY_TIMEOUT_MS = 28_000;
const LRU_LIMIT = 20;

interface CacheEntry { response: BondHistoryResponse; ts: number }

const cache = new Map<string, CacheEntry>();

function cacheKey(secid: string, boardId: string | null): string {
  return `${secid}:${boardId ?? "auto"}`;
}

function remember(key: string, response: BondHistoryResponse): void {
  cache.delete(key);
  cache.set(key, { response, ts: Date.now() });
  while (cache.size > LRU_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/** Сброс клиентского кеша (тесты и «Обновить» с refresh). */
export function resetBondHistoryClientCache(): void {
  cache.clear();
}

export function useBondHistory(bond: Ref<BondIssDetails | null>) {
  const response = ref<BondHistoryResponse | null>(null);
  const loading = ref(false);
  const errorText = ref("");
  const unitMode = ref<BondHistoryUnit>("pct");
  const chartType = ref<BondHistoryChartType>("candles");
  const showYtm = ref(true);
  const rangePreset = ref<BondHistoryRange>("all");
  const isCollapsed = ref(false);
  let requestId = 0;

  const secid = computed(() => bond.value?.secid ?? "");
  const boardId = computed(() => bond.value?.boardId ?? null);
  const points = computed(() => response.value?.points ?? []);
  const priceSeries = computed(() => toBondPriceSeries(points.value, unitMode.value));
  const ytmSeries = computed(() => toBondYtmSeries(points.value));
  const parSeries = computed(() => toBondParSeries(points.value, unitMode.value === "rub" ? "rub" : "currency"));
  const summary = computed(() => computeBondHistorySummary(points.value, unitMode.value));
  const rangeFrom = computed(() => computeRangeFromDate(
    summary.value?.lastDate ?? "", rangePreset.value,
  ));
  const pointByDate = computed(() => {
    const map = new Map<string, (typeof points.value)[number]>();
    for (const point of points.value) map.set(point.date, point);
    return map;
  });
  const showParSeries = computed(() => (unitMode.value === "rub" && summary.value?.hasRubFx === true)
    || (unitMode.value === "currency" && summary.value?.faceValueChanged === true));
  const effectiveShowYtm = computed(() => showYtm.value && summary.value?.hasYtm === true);
  const isStale = computed(() => response.value?.stale === true);

  async function load(refresh = false): Promise<void> {
    const currentSecid = secid.value;
    if (currentSecid === "") {
      response.value = null;
      errorText.value = "";
      return;
    }
    const key = cacheKey(currentSecid, boardId.value);
    if (!refresh) {
      const hit = cache.get(key);
      if (hit !== undefined) {
        response.value = hit.response;
        errorText.value = "";
      }
    }
    const id = ++requestId;
    loading.value = true;
    errorText.value = "";
    try {
      const query = new URLSearchParams();
      if (boardId.value !== null) query.set("board", boardId.value);
      if (refresh) query.set("refresh", "true");
      const suffix = query.toString() === "" ? "" : `?${query.toString()}`;
      const data = await apiRequestJson<BondHistoryResponse>(
        `/api/bonds/${encodeURIComponent(currentSecid)}/history${suffix}`,
        { timeoutMs: HISTORY_TIMEOUT_MS },
      );
      if (id !== requestId) return;
      response.value = data;
      remember(key, data);
    } catch (err) {
      if (id !== requestId) return;
      // Сетевой сбой не должен затирать уже показанный кеш.
      if (response.value === null) errorText.value = (err as Error).message;
    } finally {
      if (id === requestId) loading.value = false;
    }
  }

  watch(secid, () => void load(false), { immediate: true });
  // Режим ₽ (ЦБ) доступен только валютной бумаге с курсами; иначе откат к %.
  watch(summary, (value) => {
    if (unitMode.value === "rub" && (value === null || !value.hasRubFx)) unitMode.value = "pct";
  });

  function refresh(): void {
    void load(true);
  }
  function toggleCollapsed(): void {
    isCollapsed.value = !isCollapsed.value;
  }
  function setUnitMode(mode: BondHistoryUnit): void {
    unitMode.value = mode;
  }
  function setChartType(type: BondHistoryChartType): void {
    chartType.value = type;
  }
  function setRange(preset: BondHistoryRange): void {
    rangePreset.value = preset;
  }
  function toggleYtm(): void {
    if (summary.value?.hasYtm !== true) return;
    showYtm.value = !showYtm.value;
  }

  return {
    response, loading, errorText, unitMode, chartType, showYtm, rangePreset, isCollapsed,
    points, priceSeries, ytmSeries, parSeries, summary, rangeFrom, pointByDate,
    showParSeries, effectiveShowYtm, isStale,
    load, refresh, toggleCollapsed, setUnitMode, setChartType, setRange, toggleYtm,
  };
}
