/**
 * @fileoverview Chart data loading (IMOEX + RGBI, 550 days) and view slicing by period.
 */

import { computed, onMounted, ref } from "vue";
import type { Candle } from "@shared/indicators";

const FETCH_TIMEOUT_MS = 8_000;
const FETCH_DAYS = 550;
const DAYS_1Y = 365;
const DAYS_6M = 180;

interface ChartResponse {
  ticker: string;
  points: Candle[];
  cached?: boolean;
  stale?: boolean;
}

async function fetchSeries(ticker: string, refresh: boolean): Promise<Candle[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const suffix = refresh ? "&refresh=true" : "";
    const resp = await fetch(`/api/chart?ticker=${ticker}&days=${FETCH_DAYS}${suffix}`, {
      signal: controller.signal,
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = (await resp.json()) as ChartResponse;
    return data.points;
  } finally {
    clearTimeout(timer);
  }
}

export function useChartData() {
  const ticker = ref<"IMOEX" | "RGBI">("IMOEX");
  const period = ref<"1y" | "6m">("1y");
  const imoex = ref<Candle[]>([]);
  const rgbi = ref<Candle[]>([]);
  const loading = ref(false);
  const error = ref("");

  async function refresh(force = false): Promise<void> {
    loading.value = true;
    error.value = "";
    try {
      const [imoexResult, rgbiResult] = await Promise.allSettled([
        fetchSeries("IMOEX", force),
        fetchSeries("RGBI", force),
      ]);
      if (imoexResult.status === "fulfilled") imoex.value = imoexResult.value;
      else console.error("Chart IMOEX failed:", imoexResult.reason);
      if (rgbiResult.status === "fulfilled") rgbi.value = rgbiResult.value;
      else console.error("Chart RGBI failed:", rgbiResult.reason);
      if (imoexResult.status === "rejected" && rgbiResult.status === "rejected") {
        error.value = "не удалось загрузить данные графика";
      }
    } finally {
      loading.value = false;
    }
  }

  /** Slice by the selected period counted back from the last candle. */
  const slice = (points: Candle[]): Candle[] => {
    if (points.length === 0) return points;
    const last = points[points.length - 1];
    if (!last) return points;
    const days = period.value === "1y" ? DAYS_1Y : DAYS_6M;
    const cutoff = new Date(Date.parse(last.date) - days * 86_400_000)
      .toISOString()
      .slice(0, 10);
    return points.filter((p) => p.date >= cutoff);
  };

  const selectedSeries = computed(() => (ticker.value === "IMOEX" ? imoex.value : rgbi.value));
  const viewCandles = computed(() => slice(selectedSeries.value));
  const viewSmaSource = computed(() => selectedSeries.value);

  onMounted(() => {
    void refresh();
  });

  return { ticker, period, imoex, rgbi, loading, error, refresh, viewCandles, viewSmaSource };
}
