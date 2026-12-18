<script setup lang="ts">
import { computed, ref } from "vue";
import {
  BPIF_UI_TEXT,
  type BpifBenchmarkId,
  type BpifBenchmarkSummary,
  type BpifCategory,
} from "@shared/screener-bpif";
import type { ScreenerItem } from "@shared/screener-types";
import { activateTab } from "../../ui/tabs";
import { CHART_OPEN_TICKER_EVENT } from "./useChartData";

const props = defineProps<{
  items: ScreenerItem[];
  category: BpifCategory | "all";
  benchmarks?: BpifBenchmarkSummary[];
  selectedSecid?: string | null;
}>();
const emit = defineEmits<{
  inspect: [item: ScreenerItem];
  select: [item: ScreenerItem];
}>();
const UI = BPIF_UI_TEXT;

type SortKey = "fund" | "price" | "inav" | "premium" | "spread" | "volume" | "r1m" | "r3m" | "r1y" | "td" | "grade";
const sortKey = ref<SortKey>("volume");
const sortDir = ref<1 | -1>(-1);

function sortValue(item: ScreenerItem, key: SortKey): number | string | null {
  const bpif = item.bpif;
  switch (key) {
    case "fund": return item.secid;
    case "price": return item.priceRub ?? null;
    case "inav": return bpif?.inavRub ?? null;
    case "premium": return bpif?.premiumPct ?? null;
    case "spread": return bpif?.spreadPct ?? null;
    case "volume": return item.dailyVolumeRub;
    case "r1m": return bpif?.return1mPct ?? null;
    case "r3m": return bpif?.return3mPct ?? null;
    case "r1y": return bpif?.return1yPct ?? null;
    case "td": return bpif?.trackingDiff1yPp ?? null;
    case "grade": return item.score;
  }
}

function sortBy(key: SortKey): void {
  if (sortKey.value === key) {
    sortDir.value = sortDir.value === 1 ? -1 : 1;
    return;
  }
  sortKey.value = key;
  sortDir.value = key === "fund" ? 1 : -1;
}

const arrow = (key: SortKey): string => (sortKey.value !== key ? "" : sortDir.value === 1 ? " ↑" : " ↓");

const sortedItems = computed(() => {
  const key = sortKey.value;
  const dir = sortDir.value;
  return [...props.items].sort((a, b) => {
    const va = sortValue(a, key);
    const vb = sortValue(b, key);
    if (va === null && vb === null) return 0;
    if (va === null) return 1;
    if (vb === null) return -1;
    const cmp = typeof va === "string" ? va.localeCompare(vb as string) : (va as number) - (vb as number);
    return cmp * dir;
  });
});

const inavCount = computed(() => props.items.filter((item) => (item.bpif?.inavRub ?? null) !== null).length);
const anomalyCount = computed(() => props.items.filter((item) => (item.bpif?.anomalies.length ?? 0) > 0).length);
const medianPremium = computed<number | null>(() => {
  const values = props.items
    .map((item) => item.bpif?.premiumPct)
    .filter((v): v is number => v !== null && v !== undefined)
    .sort((a, b) => a - b);
  if (values.length === 0) return null;
  const mid = Math.floor(values.length / 2);
  if (values.length % 2 === 1) return values[mid] ?? null;
  return ((values[mid - 1] ?? 0) + (values[mid] ?? 0)) / 2;
});
const leader1y = computed(() => {
  let best: { secid: string; value: number } | null = null;
  for (const item of props.items) {
    const value = item.bpif?.return1yPct;
    if (value === null || value === undefined) continue;
    if (best === null || value > best.value) best = { secid: item.secid, value };
  }
  return best;
});

function fmtPrice(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return value >= 10 ? value.toFixed(2) : value.toFixed(4);
}
function fmtPct(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `${value > 0 ? "+" : ""}${value.toFixed(2)} %`;
}
const fmtSpread = (v: number | null | undefined): string => (v === null || v === undefined ? "—" : `${v.toFixed(2)} %`);
const fmtPp = (v: number | null | undefined): string => (v === null || v === undefined ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(2)} ${UI.PP}`);
const fmtVolume = (v: number | null | undefined): string => (v === null || v === undefined ? "—" : `${Math.round(v / 1_000_000)}`);
const signClass = (v: number | null | undefined): string => (v === null || v === undefined ? "" : v >= 0 ? "num-pos" : "num-neg");
function premiumClasses(item: ScreenerItem): string[] {
  const bpif = item.bpif;
  if (!bpif || bpif.premiumPct === null) return [];
  const classes = [bpif.premiumPct >= 0 ? "num-pos" : "num-neg"];
  const anomaly = bpif.anomalies.find((a) => a.kind === "premium_high" || a.kind === "discount_deep");
  if (anomaly?.severity === "danger") classes.push("bpif-danger");
  else if (anomaly?.severity === "warn") classes.push("bpif-warn");
  return classes;
}
function benchTitle(item: ScreenerItem): string {
  const id: BpifBenchmarkId | null | undefined = item.bpif?.benchmarkId;
  if (!id) return UI.KPI.NO_DATA;
  return props.benchmarks?.find((b) => b.id === id)?.label ?? UI.BENCHMARK_LABEL[id];
}
const gradeTitle = (item: ScreenerItem): string =>
  item.passedGates ? `${item.grade} · ${item.score}/100` : `${item.grade} · ${item.score}/100\n${item.rejectReasonsRu.join("\n")}`;
const CHART_TICKER_KEY = "chart-ticker";

function openChart(secid: string): void {
  const ticker = `${secid}.TQBR`;
  // «График» монтируется лениво при первом открытии вкладки: кладём тикер в его
  // хранилище до activateTab, а событие обновит уже смонтированный график.
  try { localStorage.setItem(CHART_TICKER_KEY, ticker); } catch { /* localStorage недоступен */ }
  document.dispatchEvent(new CustomEvent(CHART_OPEN_TICKER_EVENT, { detail: { ticker } }));
  activateTab("chart");
}
</script>

<template>
  <div class="bpif-monitor">
    <div class="data-kpi-grid bpif-kpi">
      <div class="data-kpi-card">
        <span class="data-kpi-label">{{ UI.KPI.SAMPLE }}</span>
        <span class="data-kpi-value bpif-kpi-value">{{ props.items.length }}</span>
        <span class="data-kpi-sub">{{ UI.KPI.WITH_INAV }}: {{ inavCount }}</span>
      </div>
      <div class="data-kpi-card" :class="{ 'bpif-kpi-alert': anomalyCount > 0 }">
        <span class="data-kpi-label">{{ UI.KPI.ANOMALIES }}</span>
        <span class="data-kpi-value bpif-kpi-value">{{ anomalyCount }}</span>
      </div>
      <div class="data-kpi-card">
        <span class="data-kpi-label">{{ UI.KPI.MEDIAN_PREMIUM }}</span>
        <span class="data-kpi-value bpif-kpi-value">{{ fmtPct(medianPremium) }}</span>
      </div>
      <div class="data-kpi-card">
        <span class="data-kpi-label">{{ UI.KPI.LEADER_1Y }} <span class="bpif-kpi-scope">{{ UI.KPI.LEADER_SCOPE }}</span></span>
        <span class="data-kpi-value bpif-kpi-value">
          {{ leader1y ? `${leader1y.secid} (${fmtPct(leader1y.value)})` : UI.KPI.NO_DATA }}
        </span>
      </div>
    </div>

    <div class="bpif-table-wrap">
      <table class="data-table bpif-table">
        <thead>
          <tr>
            <th class="scr-sortable" @click="sortBy('fund')">{{ UI.COLUMN.FUND }}{{ arrow("fund") }}</th>
            <th class="num scr-sortable" @click="sortBy('price')">{{ UI.COLUMN.PRICE }}{{ arrow("price") }}</th>
            <th class="num scr-sortable" @click="sortBy('inav')">{{ UI.COLUMN.INAV }}{{ arrow("inav") }}</th>
            <th class="num scr-sortable" @click="sortBy('premium')">{{ UI.COLUMN.PREMIUM }}{{ arrow("premium") }}</th>
            <th class="num scr-sortable" @click="sortBy('spread')">{{ UI.COLUMN.SPREAD }}{{ arrow("spread") }}</th>
            <th class="num scr-sortable" :title="UI.TITLE.VOLUME_MLN" @click="sortBy('volume')">{{ UI.COLUMN.VOLUME }}{{ arrow("volume") }}</th>
            <th class="num scr-sortable" @click="sortBy('r1m')">{{ UI.COLUMN.M1 }}{{ arrow("r1m") }}</th>
            <th class="num scr-sortable" @click="sortBy('r3m')">{{ UI.COLUMN.M3 }}{{ arrow("r3m") }}</th>
            <th class="num scr-sortable" @click="sortBy('r1y')">{{ UI.COLUMN.Y1 }}{{ arrow("r1y") }}</th>
            <th class="num scr-sortable" @click="sortBy('td')">{{ UI.COLUMN.VS_BENCH }}{{ arrow("td") }}</th>
            <th class="scr-sortable" :title="UI.TITLE.GRADE" @click="sortBy('grade')">{{ UI.COLUMN.GRADE }}{{ arrow("grade") }}</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="sortedItems.length === 0">
            <td colspan="12" class="data-empty">{{ UI.EMPTY }}</td>
          </tr>
          <tr v-for="item in sortedItems" :key="item.secid"
            :class="{ 'scr-row-reject': !item.passedGates, 'scr-row-selected': item.secid === props.selectedSecid }">
            <td>
              <div class="bpif-fund">
                <div class="bpif-fund-head">
                  <button type="button" class="bpif-secid bpif-secid-btn" :title="UI.TITLE.HISTORY"
                    :aria-pressed="item.secid === props.selectedSecid" @click="emit('select', item)">{{ item.secid }}</button>
                  <span v-if="item.bpif" class="bpif-cat">{{ UI.CATEGORY_LABEL[item.bpif.category] }}</span>
                  <span v-if="item.bpif?.anomalies.length" class="bpif-anoms">
                    <span v-for="a in item.bpif.anomalies" :key="a.kind" class="bpif-anom"
                      :class="`bpif-anom-${a.severity}`" :title="a.detail">{{ a.label }}</span>
                  </span>
                </div>
                <div class="scr-secid" :title="item.secName ?? item.shortName">{{ item.shortName }}</div>
              </div>
            </td>
            <td class="num">{{ fmtPrice(item.priceRub) }}</td>
            <td class="num">
              {{ fmtPrice(item.bpif?.inavRub) }}
              <span v-if="item.bpif?.inavFxConverted" class="bpif-fx-tag" :title="UI.TITLE.FX_CONVERTED">
                {{ item.bpif.inavCurrency }}{{ UI.FX_TAG_SUFFIX }}
              </span>
            </td>
            <td class="num" :class="premiumClasses(item)">{{ fmtPct(item.bpif?.premiumPct) }}</td>
            <td class="num">{{ fmtSpread(item.bpif?.spreadPct) }}</td>
            <td class="num">{{ fmtVolume(item.dailyVolumeRub) }}</td>
            <td class="num" :class="signClass(item.bpif?.return1mPct)">{{ fmtPct(item.bpif?.return1mPct) }}</td>
            <td class="num" :class="signClass(item.bpif?.return3mPct)">
              {{ fmtPct(item.bpif?.return3mPct) }}
              <span v-if="item.bpif?.annualized3mPct !== null && item.bpif?.annualized3mPct !== undefined" class="bpif-annual">
                {{ UI.ANNUAL_3M_PREFIX }}{{ item.bpif.annualized3mPct.toFixed(2) }}{{ UI.ANNUAL_3M_SUFFIX }}
              </span>
            </td>
            <td class="num" :class="signClass(item.bpif?.return1yPct)">{{ fmtPct(item.bpif?.return1yPct) }}</td>
            <td class="num" :class="signClass(item.bpif?.trackingDiff1yPp)" :title="benchTitle(item)">
              {{ fmtPp(item.bpif?.trackingDiff1yPp) }}
            </td>
            <td>
              <button type="button" class="scr-grade scr-grade-btn" :class="`scr-grade-${item.grade.toLowerCase()}`"
                :title="gradeTitle(item)" @click="emit('inspect', item)">{{ item.grade === "REJECT" ? "R" : item.grade }}</button>
            </td>
            <td class="bpif-chart-col">
              <button type="button" class="btn btn-secondary btn-sm scr-add-btn" :title="UI.TITLE.CHART"
                @click="openChart(item.secid)">↗</button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p class="bpif-hint">{{ UI.HINTS.FOOTNOTE }}</p>
  </div>
</template>
