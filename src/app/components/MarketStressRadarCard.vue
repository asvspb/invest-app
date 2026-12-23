<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from "vue";
import type { MarketStressSnapshot, StressAxis, StressLevel } from "@shared/systemic-stress";
import { openChartTicker } from "./chart-initial-ticker";
import SkeletonBlock from "./ui/SkeletonBlock.vue";

const props = defineProps<{
  refreshTick: number;
}>();

const FETCH_TIMEOUT_MS = 15_000;

const snapshot = ref<MarketStressSnapshot | null>(null);
const loading = ref(false);
const loadError = ref("");
let controller: AbortController | null = null;

const UI_TEXT = {
  title: "Радар системного стресса",
  loadFail: "не удалось загрузить радар системного стресса",
  timeout: (sec: number): string => `превышено время ожидания радара стресса (${sec} с)`,
  clickHint: "клик открывает «График»",
} as const;

const STATUS_LABELS: Record<StressLevel, string> = {
  calm: "Спокойно",
  elevated: "Повышенно",
  high: "Высоко",
  critical: "Критично",
  na: "Нет данных",
};

function badgeClass(level: StressLevel): string {
  if (level === "critical" || level === "high") return "ratio-badge-extreme";
  if (level === "elevated") return "ratio-badge-high";
  if (level === "calm") return "ratio-badge-normal";
  return "ratio-badge-muted";
}

function rowTitle(axis: StressAxis): string {
  return `${axis.labelRu}: ${axis.actualRu}\n${axis.detailRu}\n${UI_TEXT.clickHint}.`;
}

function openRow(axis: StressAxis): void {
  openChartTicker(axis.chartTicker);
}

async function load(force = false): Promise<void> {
  controller?.abort();
  const ctl = new AbortController();
  controller = ctl;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctl.abort();
  }, FETCH_TIMEOUT_MS);
  loading.value = true;
  loadError.value = "";
  try {
    const suffix = force ? "?refresh=true" : "";
    const resp = await fetch(`/api/market/stress${suffix}`, { signal: ctl.signal });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const body = (await resp.json()) as MarketStressSnapshot;
    if (controller !== ctl) return;
    snapshot.value = body;
  } catch (err) {
    if (controller !== ctl) return;
    const e = err as Error;
    if (timedOut) {
      loadError.value = UI_TEXT.timeout(FETCH_TIMEOUT_MS / 1000);
      console.error("Market stress load timed out");
    } else if (e.name !== "AbortError") {
      loadError.value = `${UI_TEXT.loadFail} (${e.message})`;
      console.error("Market stress load failed:", e.message);
    }
  } finally {
    clearTimeout(timer);
    if (controller === ctl) {
      loading.value = false;
      controller = null;
    }
  }
}

onMounted(() => { void load(false); });
onUnmounted(() => { controller?.abort(); });
watch(() => props.refreshTick, () => { void load(true); });
</script>

<template>
  <section class="data-section stress-radar" data-testid="market-stress-radar-card">
    <div class="data-section-head">
      <h3>{{ UI_TEXT.title }}</h3>
      <span v-if="snapshot?.asOf" class="data-section-sub">
        на {{ snapshot.asOf.slice(0, 10) }} · {{ UI_TEXT.clickHint }}
      </span>
    </div>
    <p v-if="loadError" class="data-empty">{{ loadError }}</p>
    <div v-else-if="!snapshot && loading" class="table-scroll">
      <SkeletonBlock variant="table" :rows="3" />
    </div>
    <template v-else-if="snapshot">
      <p class="stress-radar-overall">
        Сводный уровень:
        <span class="ratio-badge stress-radar-badge" :class="badgeClass(snapshot.overallLevel)">
          {{ snapshot.overallLabelRu }}
        </span>
      </p>
      <div class="table-scroll">
        <table class="data-table">
          <tbody>
            <tr v-for="axis in snapshot.axes" :key="axis.id"
              class="stress-radar-row" :title="rowTitle(axis)"
              tabindex="0" @click="openRow(axis)" @keydown.enter="openRow(axis)">
              <td>
                <span class="stress-radar-label">{{ axis.labelRu }}</span>
                <span class="stress-radar-actual">{{ axis.actualRu }}</span>
              </td>
              <td class="num">
                <span class="ratio-badge" :class="badgeClass(axis.status)">
                  {{ STATUS_LABELS[axis.status] }}
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="data-section-sub stress-radar-disclaimer">{{ snapshot.disclaimer }}</p>
    </template>
  </section>
</template>
