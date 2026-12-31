<script setup lang="ts">
import { computed } from "vue";
import {
  bipolarPosition, describeGliContourAlignment, formatUsdPrice,
  GLI_ABSTAIN_REASON_LABELS_RU, GLI_CONTOUR_TABLE_HEADERS_RU, GLI_STATUS_LABELS_RU,
  GLI_SUBINDEX_TITLES_RU, GLI_UI_TEXT,
} from "../../shared/gli-view-model";
import type { GliForecastPayload } from "../../shared/gli-model-types";
import { GLI_CONTOUR_LABELS_RU, type GliContourId } from "../../shared/gli-types";

const props = defineProps<{ payload: GliForecastPayload }>();

const CONTOUR_IDS: readonly GliContourId[] = ["market_short", "intermarket_mid", "macro_long"];
const SUBINDEX_IDS = [
  "dollar_pressure", "real_yield_pressure", "liquidity_pulse",
  "risk_vol_regime", "physical_sovereign", "positioning_cot",
] as const;

// P2-2 (ревью G3/G4): горизонт контура в заголовке строки, SSOT подписей.
const contourRows = computed(() => CONTOUR_IDS.map((id) => ({
  id,
  title: `${GLI_CONTOUR_LABELS_RU[id]} · ${props.payload.contours[id].primaryHorizonDays}д`,
})));
const subindices = computed(() => SUBINDEX_IDS.map((id) => ({
  id, title: GLI_SUBINDEX_TITLES_RU[id] ?? id, value: props.payload.descriptiveState.subindices[id],
})));
const ensemble = computed(() => props.payload.ensemble);
const gliPositionPct = computed(() => bipolarPosition(ensemble.value.gliScore));
const alignment = computed(() => describeGliContourAlignment(props.payload.contours));
const alignmentClass = computed(() => `gli-align-${alignment.value.kind}`);
const sovereign = computed(() => props.payload.descriptiveState.sovereignPremium);
const statusRu = (c: { status: string; abstainReasons: string[] }): string =>
  c.abstainReasons.map((r) => GLI_ABSTAIN_REASON_LABELS_RU[r] ?? r).join(", ")
  || (GLI_STATUS_LABELS_RU[c.status as keyof typeof GLI_STATUS_LABELS_RU] ?? c.status);
</script>

<template>
  <section class="gli-card gli-contours">
    <h4 class="gli-card-title">{{ GLI_UI_TEXT.contoursTitle }}</h4>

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
    <div class="gli-bipolar-labels"><span>{{ GLI_UI_TEXT.bipolarMin }}</span><span>{{ GLI_UI_TEXT.bipolarMid }}</span><span>{{ GLI_UI_TEXT.bipolarMax }}</span></div>
    <div class="gli-alignment" :class="alignmentClass">{{ alignment.textRu }}</div>
    <div class="gli-table-wrap">
      <table class="gli-table">
        <thead>
          <tr><th v-for="h in GLI_CONTOUR_TABLE_HEADERS_RU" :key="h">{{ h }}</th></tr>
        </thead>
        <tbody>
          <tr v-for="row in contourRows" :key="row.id">
            <td>{{ row.title }}</td>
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
      <span class="gli-sovereign-title">{{ GLI_UI_TEXT.sovereignTitle }}</span>
      <span class="gli-sovereign-value">z = {{ sovereign.zScore === null ? "—" : sovereign.zScore.toFixed(2) }}</span>
      <span class="gli-sovereign-streak">серия {{ sovereign.ewmaStreakBars }} бар. · прогрев {{ sovereign.warmupComplete ? "завершён" : "идёт" }}</span>
    </div>
  </section>
</template>
