<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from "vue";
import { formatDecimal } from "@shared/format";
import { BREADTH_GUIDE_TEXT, BREADTH_STATUS_LABELS, type BreadthPoint, type BreadthStatus, type MarketBreadthSnapshot } from "@shared/market-breadth";
import { openChartTicker } from "./chart-initial-ticker";

const props = defineProps<{ refreshTick: number }>();

const UI_TEXT = {
  title: "Ширина рынка РФ",
  subtitle: "Корзина 25 бумаг TQBR · источник — SQLite-кэш",
  warming: "Прогрев кэша",
  refresh: "Обновить",
  refreshing: "Обновление…",
  error: "нет данных",
  exportLink: "Экспорт / Внутр. →",
  imoexLink: "IMOEX 60д →",
  guideTitle: "Как читать",
  noData: "Ширина ещё не рассчитана: ждём прогрева кэша.",
} as const;

const FETCH_TIMEOUT_MS = 15_000;
const WARM_RETRY_DELAYS_MS = [3000, 5000, 8000, 12000];
const TOTAL_TICKERS = 25;
const PERCENT_MAX = 100;

const latest = ref<BreadthPoint | null>(null);
const loadedTickers = ref(0);
const totalTickers = ref(TOTAL_TICKERS);
const warming = ref(false);
const loading = ref(false);
const loadError = ref("");
const guideOpen = ref(false);
let controller: AbortController | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retryAttempt = 0;
let timedOut = false;

const statusClass = (status: BreadthStatus | null): string => {
  if (status === null) return "breadth-badge-muted";
  if (status === "bearish_divergence" || status === "bullish_divergence") return "breadth-badge-divergence";
  if (status === "aligned_strong" || status === "aligned_weak") return "breadth-badge-aligned";
  return "breadth-badge-muted";
};

const pctText = (v: number | null): string => (v === null ? "—" : `${formatDecimal(v)} %`);
const barWidth = (v: number | null): string => (v === null ? "0%" : `${Math.max(0, Math.min(PERCENT_MAX, v))}%`);
const adText = (p: BreadthPoint): string => `${p.advances}↑ / ${p.declines}↓`;
const hlText = (p: BreadthPoint): string => `${p.newHighs52w}H / ${p.newLows52w}L`;
const imoexText = (p: BreadthPoint): string => (p.imoexPos60dPct === null ? "—" : `P${Math.round(p.imoexPos60dPct)}`);

async function fetchBreadth(withRefresh: boolean): Promise<void> {
  controller?.abort();
  controller = new AbortController();
  if (retryTimer !== null) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
  timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller?.abort();
  }, FETCH_TIMEOUT_MS);
  loading.value = true;
  loadError.value = "";
  try {
    const url = `/api/market/breadth${withRefresh ? "?refresh=true" : ""}`;
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = (await res.json()) as MarketBreadthSnapshot;
    latest.value = body.latest;
    loadedTickers.value = body.loadedTickers;
    totalTickers.value = body.totalTickers;
    warming.value = body.warming;
    if (body.warming) scheduleWarmRetry();
    else {
      retryAttempt = 0;
      if (retryTimer !== null) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
    }
  } catch (err) {
    if ((err as Error).name !== "AbortError") loadError.value = `${UI_TEXT.error}: ${(err as Error).message}`;
    else if (timedOut) loadError.value = `${UI_TEXT.error}: таймаут ${FETCH_TIMEOUT_MS / 1000} с`;
  } finally {
    clearTimeout(timeout);
    loading.value = false;
  }
}

function scheduleWarmRetry(): void {
  if (retryAttempt >= WARM_RETRY_DELAYS_MS.length) return;
  if (retryTimer) clearTimeout(retryTimer);
  const delay = WARM_RETRY_DELAYS_MS[retryAttempt];
  retryAttempt += 1;
  retryTimer = setTimeout(() => void fetchBreadth(false), delay);
}

const openExportChart = (): void => openChartTicker("SYN:EXPORT_DOMESTIC");
const openImoexChart = (): void => openChartTicker("IMOEX");

onMounted(() => void fetchBreadth(false));
onUnmounted(() => {
  controller?.abort();
  if (retryTimer) clearTimeout(retryTimer);
});
watch(() => props.refreshTick, () => {
  retryAttempt = 0;
  void fetchBreadth(true);
});
</script>

<template>
  <section class="data-section breadth-card">
    <div class="data-section-head">
      <h3>{{ UI_TEXT.title }}</h3>
      <span class="data-section-sub">{{ UI_TEXT.subtitle }}</span>
      <div class="breadth-head-actions">
        <span v-if="warming" class="breadth-warming" title="Кэш догружается в фоне, ≤2 запросов параллельно">
          {{ UI_TEXT.warming }}: {{ loadedTickers }} / {{ totalTickers }} бумаг…
        </span>
        <button type="button" class="btn btn-secondary btn-sm" :disabled="loading" @click="retryAttempt = 0; fetchBreadth(true)">
          {{ loading ? UI_TEXT.refreshing : UI_TEXT.refresh }}
        </button>
        <button type="button" class="breadth-guide-toggle" :aria-expanded="guideOpen" title="Как читать" @click="guideOpen = !guideOpen">?</button>
      </div>
    </div>

    <p v-if="loadError" class="data-empty">{{ loadError }}</p>
    <p v-else-if="!latest && !warming" class="data-empty">{{ UI_TEXT.noData }}</p>

    <div v-if="guideOpen" class="breadth-guide">{{ BREADTH_GUIDE_TEXT }}</div>

    <div v-if="latest" class="breadth-grid">
      <div class="breadth-kpi">
        <span class="breadth-kpi-label">&gt; SMA 200</span>
        <span class="breadth-kpi-value">{{ pctText(latest.pctAboveSma200) }}</span>
        <div class="breadth-bar"><div class="breadth-bar-fill" :style="{ width: barWidth(latest.pctAboveSma200) }" /></div>
      </div>
      <div class="breadth-kpi">
        <span class="breadth-kpi-label">&gt; SMA 50</span>
        <span class="breadth-kpi-value">{{ pctText(latest.pctAboveSma50) }}</span>
        <div class="breadth-bar"><div class="breadth-bar-fill" :style="{ width: barWidth(latest.pctAboveSma50) }" /></div>
      </div>
      <div class="breadth-kpi">
        <span class="breadth-kpi-label">A/D день · линия</span>
        <span class="breadth-kpi-value">{{ adText(latest) }} · {{ latest.adLine }}</span>
      </div>
      <div class="breadth-kpi">
        <span class="breadth-kpi-label">52W H/L · IMOEX 60д</span>
        <span class="breadth-kpi-value">{{ hlText(latest) }} · {{ imoexText(latest) }}</span>
      </div>
    </div>

    <div v-if="latest" class="breadth-footer">
      <span class="breadth-badge" :class="statusClass(latest.status)">{{ latest.statusLabel || BREADTH_STATUS_LABELS[latest.status] }}</span>
      <a href="#chart" class="breadth-link" @click="openExportChart">{{ UI_TEXT.exportLink }}</a>
      <a href="#chart" class="breadth-link" @click="openImoexChart">{{ UI_TEXT.imoexLink }}</a>
      <span class="breadth-asof">на {{ latest.date }} · бумаг с данными: {{ latest.activeCount }}</span>
    </div>
  </section>
</template>
