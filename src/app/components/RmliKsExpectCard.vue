<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { apiFetchRaw } from "../api-client";
import type { Candle } from "../../shared/indicators";
import {
  buildRmliKsExpectSummary,
  RMLI_KS_UI_TEXT,
  type KsBlockTileInput,
} from "../../shared/rmli-ks-expect";
import { loadKsExpectDaily } from "./chart-fetch";

const props = defineProps<{ tiles: readonly KsBlockTileInput[] }>();

const FETCH_TIMEOUT_MS = 12_000;
const keyRate = ref<number | null>(null);
const ksCandles = ref<Candle[]>([]);
const loading = ref(false);

const summary = computed(() => buildRmliKsExpectSummary({
  keyRate: keyRate.value,
  ksCandles: ksCandles.value,
  blocks: props.tiles,
}));

function fmtPct(v: number | null, signed = false): string {
  if (v === null || !Number.isFinite(v)) return "—";
  const prefix = signed && v > 0 ? "+" : "";
  return `${prefix}${v.toFixed(2)}%`;
}

function fmtPp(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return "—";
  const prefix = v > 0 ? "+" : "";
  return `${prefix}${v.toFixed(2)} п.п.`;
}

async function load(): Promise<void> {
  loading.value = true;
  try {
    const [krRes, candles] = await Promise.all([
      apiFetchRaw<{ rate?: number }>("/api/cbr-key-rate", { timeoutMs: FETCH_TIMEOUT_MS }),
      loadKsExpectDaily(),
    ]);
    if (krRes.ok && typeof krRes.body?.rate === "number") keyRate.value = krRes.body.rate;
    if (Array.isArray(candles)) ksCandles.value = candles;
  } finally {
    loading.value = false;
  }
}

onMounted(() => void load());
</script>

<template>
  <div class="rmli-level1">
    <h3 class="rmli-title">{{ RMLI_KS_UI_TEXT.title }}</h3>
    <p v-if="loading" class="rmli-note rmli-note--info">{{ RMLI_KS_UI_TEXT.loading }}</p>
    <div v-else class="rmli-tiles">
      <div class="rmli-tile">
        <span class="rmli-tile__label">{{ RMLI_KS_UI_TEXT.keyRateLabel }}</span>
        <span class="rmli-tile__z">{{ fmtPct(summary.keyRate) }}</span>
      </div>
      <div class="rmli-tile">
        <span class="rmli-tile__label">{{ RMLI_KS_UI_TEXT.spreadLabel }}</span>
        <span class="rmli-tile__z">{{ fmtPp(summary.spreadPp) }}</span>
      </div>
      <div class="rmli-tile">
        <span class="rmli-tile__label">{{ RMLI_KS_UI_TEXT.impliedLabel }}</span>
        <span class="rmli-tile__z">{{ fmtPct(summary.impliedRate1y) }}</span>
      </div>
      <div class="rmli-tile">
        <span class="rmli-tile__label">{{ RMLI_KS_UI_TEXT.histLabel }}</span>
        <span class="rmli-tile__z">{{ fmtPp(summary.histPp) }}</span>
      </div>
      <div class="rmli-tile">
        <span class="rmli-tile__label">{{ RMLI_KS_UI_TEXT.regimeLabels[summary.regime] }}</span>
        <span class="rmli-tile__z">{{ summary.asOf ?? "—" }}</span>
      </div>
      <div class="rmli-tile">
        <span class="rmli-tile__label">{{ RMLI_KS_UI_TEXT.macroLabel }}</span>
        <span class="rmli-tile__z">{{ RMLI_KS_UI_TEXT.macroLabels[summary.macroBias] }}</span>
      </div>
    </div>
    <p class="rmli-disclaimer">{{ RMLI_KS_UI_TEXT.note }}</p>
  </div>
</template>
