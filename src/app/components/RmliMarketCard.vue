<script setup lang="ts">
import { computed } from "vue";
import type { RmliMarketForecast } from "../../shared/rmli-model-types";
import {
  computeRangeBarGeometry, formatEffectiveN, formatExcessPct, formatPctValue, formatProbPct,
  RMLI_ABSTAIN_REASON_LABELS, RMLI_MARKET_LABELS, RMLI_STATUS_LABELS, RMLI_UI_TEXT,
} from "../../shared/rmli-view-model";

const props = defineProps<{
  forecast: RmliMarketForecast;
  diagnostic?: boolean;
}>();

const title = computed(() => RMLI_MARKET_LABELS[props.forecast.market]);
const statusLabel = computed(() => RMLI_STATUS_LABELS[props.forecast.status]);
const statusClass = computed(() => `rmli-badge rmli-badge--${props.forecast.status}`);
const geometry = computed(() =>
  computeRangeBarGeometry(props.forecast.p10ExcessLog, props.forecast.pointExcessLog, props.forecast.p90ExcessLog));
const oos = computed(() => props.forecast.oosPost2022);
const gateLabel = computed(() => (oos.value.gatePassed ? RMLI_UI_TEXT.oosGatePass : RMLI_UI_TEXT.oosGateHold));
</script>

<template>
  <article class="rmli-card" :class="{ 'rmli-card--diagnostic': diagnostic }">
    <header class="rmli-card__head">
      <h4 class="rmli-card__title">{{ title }}</h4>
      <span v-if="diagnostic" class="rmli-badge rmli-badge--diag">{{ RMLI_UI_TEXT.diagnosticsBadge }}</span>
      <span :class="statusClass">{{ statusLabel }}</span>
    </header>

    <div class="rmli-card__main">
      <div class="rmli-card__metric">
        <span class="rmli-card__metric-label">{{ RMLI_UI_TEXT.excessLabel }}</span>
        <span class="rmli-card__metric-value">{{ formatExcessPct(forecast.pointExcessLog) }}</span>
      </div>
      <div class="rmli-card__metric">
        <span class="rmli-card__metric-label">{{ RMLI_UI_TEXT.probLabel }}</span>
        <span class="rmli-card__metric-value">{{ formatProbPct(forecast.probAboveCash) }}</span>
      </div>
    </div>

    <div v-if="geometry" class="rmli-bar" :title="`P10 ${formatExcessPct(forecast.p10ExcessLog)} / P90 ${formatExcessPct(forecast.p90ExcessLog)}`">
      <div class="rmli-bar__track">
        <div class="rmli-bar__interval" :style="{ left: geometry.leftPct + '%', width: geometry.widthPct + '%' }"></div>
        <div class="rmli-bar__zero" :style="{ left: geometry.zeroPct + '%' }"></div>
        <div class="rmli-bar__point" :style="{ left: geometry.pointPct + '%' }"></div>
      </div>
      <div class="rmli-bar__labels">
        <span>P10 {{ formatExcessPct(forecast.p10ExcessLog) }}</span>
        <span>P90 {{ formatExcessPct(forecast.p90ExcessLog) }}</span>
      </div>
    </div>

    <ul v-if="forecast.status === 'abstain' && forecast.abstainReasons.length > 0" class="rmli-card__reasons">
      <li v-for="reason in forecast.abstainReasons" :key="reason">
        {{ RMLI_ABSTAIN_REASON_LABELS[reason] ?? reason }}
      </li>
    </ul>

    <div v-if="forecast.topDrivers.length > 0" class="rmli-card__drivers">
      <span class="rmli-card__metric-label">{{ RMLI_UI_TEXT.driversLabel }}</span>
      <div class="rmli-card__driver-list">
        <span v-for="driver in forecast.topDrivers.slice(0, 3)" :key="driver.factorId" class="rmli-driver">
          {{ driver.labelRu }}
          <b :class="driver.contributionLog >= 0 ? 'rmli-driver--pos' : 'rmli-driver--neg'">
            {{ formatExcessPct(driver.contributionLog) }}
          </b>
        </span>
      </div>
    </div>

    <footer class="rmli-card__oos">
      <span class="rmli-oos-gate" :class="{ 'rmli-oos-gate--pass': oos.gatePassed }">{{ gateLabel }}</span>
      <span>BSS {{ formatPctValue(oos.brierSkillScore) }}</span>
      <span>Net Ann {{ formatPctValue(oos.netExcessReturnAnn) }}</span>
      <span>Напр. {{ formatProbPct(oos.directionalHitRate) }}</span>
      <span>Покрытие 80% {{ formatProbPct(oos.conformalCoverage80) }}</span>
      <span>N_eff {{ formatEffectiveN(oos.effectiveN) }}</span>
    </footer>
  </article>
</template>
