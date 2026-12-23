<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from "vue";
import { formatChartUnitValue, type SyntheticStatsPayload } from "@shared/synthetic-series";
import { getSyntheticGuide } from "@shared/synthetic-guide";
import { openChartTicker } from "./chart-initial-ticker";
import SkeletonBlock from "./ui/SkeletonBlock.vue";
import SyntheticGuideBody from "./SyntheticGuideBody.vue";

interface MarketRatioRow extends SyntheticStatsPayload {
  stale: boolean;
  revalidating: boolean;
  lagDays: number;
  error?: string;
}

const props = defineProps<{
  refreshTick: number;
}>();

const FETCH_TIMEOUT_MS = 15_000;

const items = ref<MarketRatioRow[]>([]);
const loading = ref(false);
const loadError = ref("");
const asOf = ref("");
let controller: AbortController | null = null;

function formatValue(row: MarketRatioRow): string {
  if (row.value === null) return "—";
  return formatChartUnitValue(row.value, row.unit, row.precision);
}

function formatZScore(z: number | null): string {
  if (z === null) return "—";
  const sign = z > 0 ? "+" : z < 0 ? "−" : "";
  return `${sign}${Math.abs(z).toFixed(2)}σ`;
}

function formatPct(p: number | null): string {
  if (p === null) return "—";
  return `P${Math.round(p)}`;
}

function badgeClass(row: MarketRatioRow): string {
  const r = row.regime;
  if (r === "extreme_low" || r === "extreme_high") return "ratio-badge-extreme";
  if (r === "low") return "ratio-badge-low";
  if (r === "high") return "ratio-badge-high";
  if (r === "normal") return "ratio-badge-normal";
  return "ratio-badge-muted";
}

function rowTitle(row: MarketRatioRow): string {
  if (row.error) return `${row.label}: ${row.error}`;
  const meta = `${row.shortLabel} (${row.formulaText}) · ${row.unitHint} · точек: ${row.sampleCount} (${row.windowYearsActual.toFixed(1)} г.)`;
  const level = row.levelLabel ? `\nУровень: ${row.levelLabel}` : "";
  return row.regimeNote
    ? `${meta}${level}\n${row.regimeNote}\nКлик — открыть на «Графике».`
    : `${meta}${level}\nКлик — открыть на «Графике».`;
}

function openRow(row: MarketRatioRow): void {
  openChartTicker(row.ticker);
}

/** Аккордеон памятки «как читать ↑ / ↓ / →»; открыт максимум один тикер. */
const openGuide = ref<string | null>(null);
function toggleGuide(ticker: string): void {
  openGuide.value = openGuide.value === ticker ? null : ticker;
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
    const resp = await fetch(`/api/market/ratios${suffix}`, { signal: ctl.signal });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const body = (await resp.json()) as { asOf?: string; items?: MarketRatioRow[] };
    if (controller !== ctl) return;
    items.value = body.items ?? [];
    asOf.value = body.asOf ? body.asOf.slice(0, 10) : "";
  } catch (err) {
    if (controller !== ctl) return;
    const e = err as Error;
    if (timedOut) {
      loadError.value = `превышено время ожидания макро-рацио (${FETCH_TIMEOUT_MS / 1000} с)`;
      console.error("Market ratios load timed out");
    } else if (e.name !== "AbortError") {
      loadError.value = `не удалось загрузить макро-рацио (${e.message})`;
      console.error("Market ratios load failed:", e.message);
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
  <section class="data-section" data-testid="market-ratios-card">
    <div class="data-section-head">
      <h3>Макро-рацио и индикаторы КС (5 лет)</h3>
      <span v-if="asOf" class="data-section-sub">на {{ asOf }} · клик открывает «График»</span>
    </div>
    <p v-if="loadError" class="data-empty">{{ loadError }}</p>
    <div v-else-if="items.length === 0 && loading" class="table-scroll">
      <SkeletonBlock variant="table" :rows="6" />
    </div>
    <div v-else class="table-scroll">
      <table class="data-table">
        <thead>
          <tr>
            <th>Инструмент</th>
            <th class="num">Значение</th>
            <th class="num">Перцентиль</th>
            <th class="num">Z-score</th>
            <th>Режим</th>
          </tr>
        </thead>
        <tbody>
          <template v-for="row in items" :key="row.ticker">
            <tr class="market-ratio-row"
              :title="rowTitle(row)" tabindex="0" @click="openRow(row)"
              @keydown.enter="openRow(row)">
              <td>
                <span class="market-ratio-head">
                  <span>
                    <span class="market-ratio-name">{{ row.shortLabel }}</span>
                    <span class="market-ratio-formula mono">{{ row.formulaText }}</span>
                  </span>
                  <button
                    v-if="getSyntheticGuide(row.ticker)"
                    type="button"
                    class="market-ratio-help"
                    :aria-expanded="openGuide === row.ticker"
                    :aria-label="`Как читать ${row.shortLabel}`"
                    title="Как читать движения ↑ / ↓ / →"
                    @click.stop="toggleGuide(row.ticker)"
                    @keydown.enter.stop
                    @keydown.space.stop
                  >?</button>
                </span>
              </td>
              <td class="num">
                <template v-if="row.value !== null">
                  {{ formatValue(row) }}
                  <span v-if="row.date" class="market-ratio-date">{{ row.date.slice(5) }}</span>
                </template>
                <span v-else class="data-empty">нет данных</span>
              </td>
              <td class="num">{{ formatPct(row.percentile) }}</td>
              <td class="num">{{ formatZScore(row.zScore) }}</td>
              <td>
                <span class="ratio-badge" :class="badgeClass(row)">{{ row.regimeLabel }}</span>
                <span v-if="row.levelLabel" class="market-ratio-level">{{ row.levelLabel }}</span>
              </td>
            </tr>
            <tr v-if="openGuide === row.ticker && getSyntheticGuide(row.ticker)"
              class="market-ratio-guide-row"
              data-testid="market-ratio-guide">
              <td colspan="5">
                <div class="market-ratio-guide-box">
                  <div class="market-ratio-guide-head">
                    <strong>Как читать: {{ row.shortLabel }}</strong>
                    <button type="button" class="market-ratio-guide-close"
                      aria-label="Свернуть памятку" @click="openGuide = null">×</button>
                  </div>
                  <SyntheticGuideBody
                    :guide="getSyntheticGuide(row.ticker)!"
                    :formula-text="row.formulaText"
                    :legs="row.legs"
                    :unit-hint="row.unitHint"
                  />
                </div>
              </td>
            </tr>
          </template>
        </tbody>
      </table>
    </div>
  </section>
</template>
