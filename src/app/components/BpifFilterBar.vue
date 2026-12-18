<script setup lang="ts">
import { computed } from "vue";
import { BPIF_UI_TEXT, type BpifBenchmarkSummary, type BpifCategory } from "@shared/screener-bpif";
import type { ScreenerItem } from "@shared/screener-types";

const props = defineProps<{
  items: ScreenerItem[];
  benchmarks?: BpifBenchmarkSummary[];
}>();

const category = defineModel<BpifCategory | "all">("category", { required: true });
const anomaliesOnly = defineModel<boolean>("anomaliesOnly", { required: true });

const counts = computed<Record<BpifCategory, number>>(() => {
  const out: Record<BpifCategory, number> = {
    money_market: 0, bonds: 0, equities: 0, gold: 0, fx: 0, mixed: 0,
  };
  for (const item of props.items) {
    const cat = item.bpif?.category;
    if (cat) out[cat] += 1;
  }
  return out;
});

const categories = computed(() =>
  BPIF_UI_TEXT.CATEGORY_ORDER
    .filter((id) => counts.value[id] > 0)
    .map((id) => ({ id, label: BPIF_UI_TEXT.CATEGORY_LABEL[id], count: counts.value[id] })),
);

const anomalyCount = computed(() =>
  props.items.filter((item) => (item.bpif?.anomalies.length ?? 0) > 0).length,
);

const activeBenchmarks = computed<BpifBenchmarkSummary[]>(() => {
  if (category.value === "all") return [];
  const ids = new Set<string>();
  for (const item of props.items) {
    const bpif = item.bpif;
    if (bpif?.category === category.value && bpif.benchmarkId) ids.add(bpif.benchmarkId);
  }
  return (props.benchmarks ?? []).filter((bench) => ids.has(bench.id));
});

function fmtPct(value: number | null): string {
  if (value === null) return BPIF_UI_TEXT.KPI.NO_DATA;
  return `${value > 0 ? "+" : ""}${value.toFixed(2)} %`;
}
</script>

<template>
  <div class="bpif-bar">
    <div class="data-seg-group" role="group" :aria-label="BPIF_UI_TEXT.FILTER.CATEGORY_ARIA">
      <button type="button" class="data-seg-btn" :class="{ 'data-seg-active': category === 'all' }"
        :aria-pressed="category === 'all'" @click="category = 'all'">
        {{ BPIF_UI_TEXT.FILTER.ALL }} ({{ props.items.length }})
      </button>
      <button v-for="cat in categories" :key="cat.id" type="button" class="data-seg-btn"
        :class="{ 'data-seg-active': category === cat.id }" :aria-pressed="category === cat.id"
        @click="category = cat.id">
        {{ cat.label }} ({{ cat.count }})
      </button>
    </div>
    <button type="button" class="data-seg-btn" :class="{ 'data-seg-active': anomaliesOnly }"
      :aria-pressed="anomaliesOnly" @click="anomaliesOnly = !anomaliesOnly">
      {{ BPIF_UI_TEXT.FILTER.ANOMALIES }} ({{ anomalyCount }})
    </button>
    <div v-if="activeBenchmarks.length > 0" class="bpif-bench" role="status">
      <span v-for="bench in activeBenchmarks" :key="bench.id" class="bpif-bench-item">
        {{ BPIF_UI_TEXT.FILTER.BENCHMARK_PREFIX }} <strong>{{ bench.label }}</strong>:
        {{ BPIF_UI_TEXT.COLUMN.M1 }} {{ fmtPct(bench.return1mPct) }} ·
        {{ BPIF_UI_TEXT.COLUMN.M3 }} {{ fmtPct(bench.return3mPct) }} ·
        {{ BPIF_UI_TEXT.COLUMN.Y1 }} {{ fmtPct(bench.return1yPct) }}
        <span v-if="bench.asOfDate" class="bpif-bench-date">
          ({{ BPIF_UI_TEXT.FILTER.ON_DATE }} {{ bench.asOfDate }})
        </span>
      </span>
    </div>
  </div>
</template>
