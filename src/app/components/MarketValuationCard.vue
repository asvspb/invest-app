<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from "vue";
import { formatDecimal } from "@shared/format";
import {
  VALUATION_GUIDE_TEXT,
  type ErpSnapshot,
  type MarketValuationSnapshot,
} from "@shared/equity-risk-premium";
import { openChartTicker } from "./chart-initial-ticker";

const props = defineProps<{ refreshTick: number }>();

const UI_TEXT = {
  title: "Оценка рынка: ERP и реальная ставка",
  subtitle: "ERP из разрыва MCFTR/IMOEX · ОФЗ-ИН с TQOB",
  refresh: "Обновить",
  refreshing: "Обновление…",
  error: "нет данных",
  guideTitle: "Как читать",
  erpOfz: "ERP к ОФЗ 5Y",
  erpRusfar: "ERP к RUSFAR",
  divYield: "Див. доходность IMOEX 12M",
  ru05y: "RU05Y",
  percentile: "Процентиль 5Y",
  zScore: "zScore (5Y)",
  shortWindow: "окно < 5 лет",
  realYield: "Реальная ставка ОФЗ-ИН",
  breakeven: "Breakeven Фишера",
  cpi: "ИПЦ (Книга прогнозов)",
  linkersOpen: "Выпуски ОФЗ-ИН",
  noData: "нет данных",
  erpEmpty: "ERP: нет данных (контур недоступен)",
  realEmpty: "ОФЗ-ИН: нет данных (контур недоступен)",
  erpLink: "Акции vs облигации →",
  ru05yLink: "RU05Y →",
  methodology: "валовая 12M из разрыва MCFTR/IMOEX, до НДФЛ",
} as const;

const FETCH_TIMEOUT_MS = 15_000;

const erp = ref<ErpSnapshot | null>(null);
const realYield = ref<MarketValuationSnapshot["realYield"]>(null);
const loading = ref(false);
const loaded = ref(false);
const loadError = ref("");
const guideOpen = ref(false);
const linkersOpen = ref(false);
let controller: AbortController | null = null;
let timedOut = false;

const numText = (v: number | null): string => (v === null ? UI_TEXT.noData : `${formatDecimal(v)} %`);
const pctRank = (v: number | null): string => (v === null ? UI_TEXT.noData : `P${Math.round(v)}`);
const zText = (v: number | null): string => (v === null ? UI_TEXT.noData : formatDecimal(v));
const yearsText = (v: number): string => `${formatDecimal(v)} л.`;
const cpiText = (): string => {
  const ry = realYield.value;
  if (ry === null || ry.actualCpiPct === null) return UI_TEXT.noData;
  return `${formatDecimal(ry.actualCpiPct)} % · на ${ry.actualCpiDate ?? "—"} (${ry.cpiSource ?? "—"})`;
};
const regimeClass = (e: ErpSnapshot): string => {
  if (e.regime === "insufficient") return "mval-badge-muted";
  if (e.regime === "low" || e.regime === "extreme_low") return "mval-badge-low";
  if (e.regime === "high" || e.regime === "extreme_high") return "mval-badge-high";
  return "mval-badge-muted";
};

async function fetchValuation(withRefresh: boolean): Promise<void> {
  controller?.abort();
  controller = new AbortController();
  timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller?.abort();
  }, FETCH_TIMEOUT_MS);
  loading.value = true;
  loadError.value = "";
  try {
    const url = `/api/market/valuation${withRefresh ? "?refresh=true" : ""}`;
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = (await res.json()) as MarketValuationSnapshot;
    erp.value = body.erp;
    realYield.value = body.realYield;
    loaded.value = true;
  } catch (err) {
    if ((err as Error).name !== "AbortError") loadError.value = `${UI_TEXT.error}: ${(err as Error).message}`;
    else if (timedOut) loadError.value = `${UI_TEXT.error}: таймаут ${FETCH_TIMEOUT_MS / 1000} с`;
  } finally {
    clearTimeout(timeout);
    loading.value = false;
  }
}

const openErpChart = (): void => openChartTicker("SYN:EQ_BOND_TR");
const openRu05yChart = (): void => openChartTicker("RU05Y");

onMounted(() => void fetchValuation(false));
onUnmounted(() => controller?.abort());
watch(() => props.refreshTick, () => void fetchValuation(true));
</script>

<template>
  <section class="data-section mval-card" aria-label="Оценка рынка: ERP и реальная ставка">
    <div class="data-section-head">
      <h3>{{ UI_TEXT.title }}</h3>
      <span class="data-section-sub">{{ UI_TEXT.subtitle }}</span>
      <div class="mval-head-actions">
        <button type="button" class="btn btn-secondary btn-sm" :disabled="loading" @click="fetchValuation(true)">
          {{ loading ? UI_TEXT.refreshing : UI_TEXT.refresh }}
        </button>
        <button type="button" class="mval-guide-toggle" :aria-expanded="guideOpen" title="Как читать" @click="guideOpen = !guideOpen">?</button>
      </div>
    </div>

    <p v-if="loadError" class="data-empty">{{ loadError }}</p>

    <div v-if="guideOpen" class="mval-guide">{{ VALUATION_GUIDE_TEXT }}</div>

    <p v-if="loaded && !loadError && erp === null" class="data-empty">{{ UI_TEXT.erpEmpty }}</p>

    <div v-if="erp" class="mval-grid">
      <div class="mval-kpi">
        <span class="mval-kpi-label">{{ UI_TEXT.erpOfz }}</span>
        <span class="mval-kpi-value">{{ numText(erp.erpOfz5yPct) }}</span>
      </div>
      <div class="mval-kpi">
        <span class="mval-kpi-label">{{ UI_TEXT.percentile }}</span>
        <span class="mval-kpi-value">{{ pctRank(erp.percentile) }}</span>
        <span v-if="erp.shortWindow" class="mval-tag">{{ UI_TEXT.shortWindow }}</span>
      </div>
      <div class="mval-kpi">
        <span class="mval-kpi-label">{{ UI_TEXT.zScore }}</span>
        <span class="mval-kpi-value">{{ zText(erp.zScore) }}</span>
      </div>
      <div class="mval-kpi">
        <span class="mval-kpi-label">{{ UI_TEXT.erpRusfar }}</span>
        <span class="mval-kpi-value">{{ numText(erp.erpRusfarPct) }}</span>
      </div>
      <div class="mval-kpi">
        <span class="mval-kpi-label" :title="UI_TEXT.methodology">{{ UI_TEXT.divYield }}</span>
        <span class="mval-kpi-value">{{ numText(erp.divYield12mPct) }}</span>
      </div>
      <div class="mval-kpi">
        <span class="mval-kpi-label">{{ UI_TEXT.ru05y }}</span>
        <span class="mval-kpi-value">{{ numText(erp.ru05yPct) }}</span>
      </div>
    </div>

    <div v-if="erp" class="mval-footer">
      <span class="mval-badge" :class="regimeClass(erp)">{{ erp.regimeLabel }}</span>
      <a href="#chart" class="mval-link" @click="openErpChart">{{ UI_TEXT.erpLink }}</a>
      <a href="#chart" class="mval-link" @click="openRu05yChart">{{ UI_TEXT.ru05yLink }}</a>
      <span class="mval-asof" v-if="erp.asOf">на {{ erp.asOf }} · {{ erp.sampleCount }} точек 5Y</span>
    </div>

    <p v-if="loaded && !loadError && realYield === null" class="data-empty">{{ UI_TEXT.realEmpty }}</p>

    <div v-if="realYield" class="mval-real">
      <div class="mval-grid">
        <div class="mval-kpi">
          <span class="mval-kpi-label">{{ UI_TEXT.realYield }}</span>
          <span class="mval-kpi-value">{{ numText(realYield.medianRealYieldPct) }}</span>
        </div>
        <div class="mval-kpi">
          <span class="mval-kpi-label">{{ UI_TEXT.breakeven }}</span>
          <span class="mval-kpi-value">{{ numText(realYield.medianBreakevenPct) }}</span>
        </div>
        <div class="mval-kpi">
          <span class="mval-kpi-label">{{ UI_TEXT.cpi }}</span>
          <span class="mval-kpi-value mval-kpi-value--wrap">{{ cpiText() }}</span>
        </div>
      </div>
      <button type="button" class="mval-linkers-toggle" :aria-expanded="linkersOpen" @click="linkersOpen = !linkersOpen">
        {{ UI_TEXT.linkersOpen }} ({{ realYield.sampleCount }})
      </button>
      <div v-if="linkersOpen" class="table-scroll">
        <table class="data-table">
          <thead>
            <tr><th>Выпуск</th><th class="num">Срок</th><th class="num">Реальная, %</th><th class="num">Номинал КБД, %</th><th class="num">Breakeven, %</th></tr>
          </thead>
          <tbody>
            <tr v-for="q in realYield.linkers" :key="q.secid">
              <td class="mono">{{ q.secid }}</td>
              <td class="num">{{ yearsText(q.yearsToMaturity) }}</td>
              <td class="num">{{ numText(q.realYieldPct) }}</td>
              <td class="num">{{ numText(q.nominalZcycPct) }}</td>
              <td class="num">{{ numText(q.breakevenPct) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </section>
</template>
