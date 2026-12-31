<script setup lang="ts">
import { computed } from "vue";
import { GLI_ABSTAIN_REASON_LABELS_RU, formatUsdPrice } from "../../shared/gli-view-model";
import type { GliForecastPayload } from "../../shared/gli-model-types";
import type { GliContourId } from "../../shared/gli-types";

const props = defineProps<{ payload: GliForecastPayload }>();

const CONTOUR_ROWS: Array<{ id: GliContourId; title: string }> = [
  { id: "market_short", title: "Краткосрочный · 5д" },
  { id: "intermarket_mid", title: "Среднесрочный · 20д" },
  { id: "macro_long", title: "Долгосрочный · 20д" },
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
const gliPosition = computed(() =>
  ensemble.value.gliScore === null ? null : ((ensemble.value.gliScore + 100) / 2));
const alignmentClass = computed(() => {
  const active = Object.values(props.payload.contours)
    .filter((c) => c.status !== "neutral_abstain");
  if (active.length === 0) return "gli-align-abstain";
  return active.some((c) => c.status === "above_baseline") && active.some((c) => c.status === "below_baseline")
    ? "gli-align-conflict"
    : "gli-align-ok";
});
const alignmentText = computed(() => alignmentClass.value === "gli-align-conflict"
  ? "Конфликт контуров: горизонты направлены разнонаправленно"
  : alignmentClass.value === "gli-align-ok"
    ? "Согласованный режим активных контуров"
    : "Активных контуров нет — все в нейтральном режиме");
const subindices = computed(() =>
  SUBINDEX_ROWS.map((r) => ({ ...r, value: props.payload.descriptiveState.subindices[r.id] })));
const sovereign = computed(() => props.payload.descriptiveState.sovereignPremium);

const statusRu = (c: { status: string; abstainReasons: string[] }): string =>
  c.abstainReasons.map((r) => GLI_ABSTAIN_REASON_LABELS_RU[r] ?? r).join(", ")
  || (c.status === "above_baseline" ? "Выше базы" : c.status === "below_baseline" ? "Ниже базы" : "Нейтрально");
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
    <div class="gli-alignment" :class="alignmentClass">{{ alignmentText }}</div>
    <table class="gli-table">
      <thead>
        <tr><th>Контур</th><th>Статус</th><th>Факторы</th><th>DM t</th><th>BSS</th><th>Гейт</th></tr>
      </thead>
      <tbody>
        <tr v-for="row in CONTOUR_ROWS" :key="row.id">
          <td>{{ row.title }}</td>
          <td>{{ statusRu(payload.contours[row.id]) }}</td>
          <td>{{ payload.contours[row.id].admittedExogenousIds.join(", ") || "—" }}</td>
          <td>{{ payload.contours[row.id].oosPost2022.dmTStatVsAr.toFixed(2) }}</td>
          <td>{{ (payload.contours[row.id].oosPost2022.brierSkillScore * 100).toFixed(1) }}%</td>
          <td>{{ payload.contours[row.id].oosPost2022.gatePassed ? "да" : "нет" }}</td>
        </tr>
      </tbody>
    </table>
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
