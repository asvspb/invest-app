<script setup lang="ts">
import { computed } from "vue";
import {
  GLI_ABSTAIN_REASON_LABELS_RU, describeGliContourAlignment, formatUsdPrice,
} from "../../shared/gli-view-model";
import type { GliForecastPayload } from "../../shared/gli-model-types";
import { GLI_CONTOUR_LABELS_RU, type GliContourId } from "../../shared/gli-types";

const props = defineProps<{ payload: GliForecastPayload }>();

const CONTOUR_ROWS: Array<{ id: GliContourId; title: string }> = [
  { id: "market_short", title: `Краткосрочный · ${props.payload.contours.market_short.primaryHorizonDays}д` },
  { id: "intermarket_mid", title: `Среднесрочный · ${props.payload.contours.intermarket_mid.primaryHorizonDays}д` },
  { id: "macro_long", title: `Долгосрочный · ${props.payload.contours.macro_long.primaryHorizonDays}д` },
];

const SUBINDEX_ROWS: Array<{ id: keyof GliForecastPayload["descriptiveState"]["subindices"]; title: string }> = [
  { id: "dollar_pressure", title: "Доллар" },
  { id: "real_yield_pressure", title: "Реальные ставки" },
  { id: "liquidity_pulse", title: "Ликвидность" },
  { id: "risk_vol_regime", title: "Риск/вол." },
  { id: "physical_sovereign", title: "Физспрос" },
  { id: "positioning_cot", title: "COT" },
];

const ensemble = computed(() => props.payload.ensemble);
// P1-4 (ревью G3): биполярная шкала [-100..+100] с нулевой риской и маркером.
const gliPositionPct = computed(() =>
  ensemble.value.gliScore === null ? null : ((ensemble.value.gliScore + 100) * 50) / 100);
// P1-3 (ревью G3): детектор согласованности — SSOT из gli-view-model.
const alignment = computed(() => describeGliContourAlignment(props.payload.contours));
const alignmentClass = computed(() => `gli-align-${alignment.value.kind}`);
const alignmentText = computed(() => alignment.value.textRu);
const subindices = computed(() =>
  SUBINDEX_ROWS.map((r) => ({ ...r, value: props.payload.descriptiveState.subindices[r.id] })));
const sovereign = computed(() => props.payload.descriptiveState.sovereignPremium);

const STATUS_RU: Record<string, string> = {
  above_baseline: "Выше базы", below_baseline: "Ниже базы", neutral_abstain: "Нейтрально",
};
const statusRu = (c: { status: string; abstainReasons: string[] }): string =>
  c.abstainReasons.map((r) => GLI_ABSTAIN_REASON_LABELS_RU[r] ?? r).join(", ")
  || (STATUS_RU[c.status] ?? c.status);
</script>

<template>
  <section class="gli-card gli-contours">
    <h4 class="gli-card-title">Индекс GLI и контуры</h4>

    <div class="gli-index-row">
      <div class="gli-index-value" :class="{ 'gli-index-negative': (ensemble.gliScore ?? 0) < 0, 'gli-index-positive': (ensemble.gliScore ?? 0) > 0 }">
        {{ ensemble.gliScore ?? "—" }}
      </div>
      <div class="gli-index-meta">
        <span class="gli-zone-badge">{{ ensemble.zoneLabelRu }}</span>
        <span class="gli-price">XAU/USD: {{ formatUsdPrice(payload.lastCloseUsd) }} · {{ payload.asOf ?? "—" }}</span>
      </div>
    </div>
    <div v-if="gliPositionPct !== null" class="gli-bipolar-bar">
      <div class="gli-bipolar-zero" />
      <div class="gli-bipolar-marker" :style="{ left: gliPositionPct + '%' }" />
    </div>
    <div class="gli-bipolar-labels"><span>−100</span><span>0</span><span>+100</span></div>
    <div class="gli-alignment" :class="alignmentClass">{{ alignmentText }}</div>
    <div class="gli-table-wrap">
      <table class="gli-table">
        <thead>
          <tr><th>Контур</th><th>Статус</th><th>Факторы</th><th>DM t</th><th>BSS</th><th>Гейт</th></tr>
        </thead>
        <tbody>
          <tr v-for="row in CONTOUR_ROWS" :key="row.id">
            <td>{{ GLI_CONTOUR_LABELS_RU[row.id] }}</td>
            <td>{{ statusRu(payload.contours[row.id]) }}</td>
            <td>{{ payload.contours[row.id].admittedExogenousIds.join(", ") || "—" }}</td>
            <td>{{ payload.contours[row.id].oosPost2022.dmTStatVsAr.toFixed(2) }}</td>
            <td>{{ (payload.contours[row.id].oosPost2022.brierSkillScore * 100).toFixed(1) }}%</td>
            <td>{{ payload.contours[row.id].oosPost2022.gatePassed ? "да" : "нет" }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <div class="gli-subindex-grid">
      <div v-for="s in subindices" :key="s.id" class="gli-subindex-cell">
        <span class="gli-subindex-title">{{ s.title }}</span>
        <span class="gli-subindex-value">{{ s.value === null ? "—" : s.value.toFixed(2) }}</span>
      </div>
    </div>
    <div class="gli-sovereign">
      <span class="gli-sovereign-title">Суверенная премия золота</span>
      <span class="gli-sovereign-value">z = {{ sovereign.zScore === null ? "—" : sovereign.zScore.toFixed(2) }}</span>
      <span class="gli-sovereign-streak">серия {{ sovereign.ewmaStreakBars }} бар. · прогрев {{ sovereign.warmupComplete ? "завершён" : "идёт" }}</span>
    </div>
  </section>
</template>
