/**
 * @fileoverview Chart data loading: one selected series per timeframe (+ the RS peer
 * for IMOEX/RGBI only) via GET /api/chart.
 */

import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { relativeStrength, type Candle } from "@shared/indicators";
import type { ChartTimeframe } from "@shared/candles-aggregate";
import { hasRsPane, rsPeer } from "./chart-tickers";

const FETCH_TIMEOUT_MS = 8_000;

/** Calendar days of daily history to request: enough bars for SMA-200 on every tf. */
const DAYS_BY_TF: Record<ChartTimeframe, number> = { D: 550, W: 1500, M: 2000, Y: 2000 };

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
}

async function fetchChart(
  ticker: string,
  tf: ChartTimeframe,
  force: boolean,
  signal: AbortSignal,
): Promise<ChartResponse> {
  const suffix = force ? "&refresh=true" : "";
  const resp = await fetch(
    `/api/chart?ticker=${ticker}&tf=${tf}&days=${DAYS_BY_TF[tf]}${suffix}`,
    { signal },
  );
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return (await resp.json()) as ChartResponse;
}

export function useChartData() {
  const ticker = ref("IMOEX");
  const tf = ref<ChartTimeframe>("D");
  const candles = ref<Candle[]>([]);
  /** The other index of the RS pair (loaded only for IMOEX/RGBI). */
  const peer = ref<Candle[]>([]);
  const loading = ref(false);
  const error = ref("");
  const rsError = ref("");
  const source = ref("");
  const cached = ref(false);
  const stale = ref(false);

  let controller: AbortController | null = null;
  let requestSeq = 0;

  function applyResponse(resp: ChartResponse, seq: number): void {
    if (seq !== requestSeq) return; // superseded by a newer request
    source.value = resp.source ?? "";
    cached.value = resp.cached === true;
    stale.value = resp.stale === true;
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
        fetchChart(ticker.value, tf.value, force, ctl.signal),
        withRs ? fetchChart(rsPeer(ticker.value), tf.value, force, ctl.signal) : Promise.resolve(null),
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

  watch([ticker, tf], () => {
    void refresh();
  });
  onMounted(() => {
    void refresh();
  });
  onUnmounted(() => {
    requestSeq += 1;
    controller?.abort();
  });

  return { ticker, tf, candles, loading, error, rsError, source, cached, stale, refresh, rsPoints };
}
