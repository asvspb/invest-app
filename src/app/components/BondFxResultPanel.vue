<script setup lang="ts">
import { computed } from "vue";
import { formatDecimal } from "@shared/format";
import { BOND_FX_UI_TEXT } from "@shared/bond-fx";
import type { FxBondResult, FxScenarioRow } from "@shared/bond-fx";
import BondYearTaxTable from "./BondYearTaxTable.vue";

const props = defineProps<{ result: FxBondResult | null; scenarios: FxScenarioRow[] }>();
const emit = defineEmits<{ "open-details": [] }>();
const ui = BOND_FX_UI_TEXT;

const money = (v: number): string => `${formatDecimal(v)} ₽`;
const fxMoney = (v: number, unit: string): string => `${formatDecimal(v)} ${unit}`;
const percent = (v: number): string => `${formatDecimal(v)} %`;
const pp = (v: number): string => `${formatDecimal(v)} п.п.`;
const signedMoney = (v: number): string => `${v >= 0 ? "+" : ""}${money(v)}`;
const signedPct = (v: number): string => `${v >= 0 ? "+" : ""}${percent(v)}`;

const saved = computed(() => props.result !== null
  && (props.result.taxMode === "ldv" || props.result.taxMode === "iis3")
  && props.result.taxSavedVsRegularRub > 0);
const fxDrag = computed(() => props.result === null ? 0 : props.result.fxYieldDragPp);
</script>

<template>
  <div class="result fx-result">
    <div v-if="!props.result" class="empty-state">
      <span class="empty-state-title">{{ ui.ERR_EMPTY }}</span>
      {{ ui.ERR_EMPTY_HINT }}
    </div>
    <template v-else>
      <div class="fx-summary-grid">
        <div class="fx-block">
          <h3 class="calc-section-title">{{ ui.SECTION_FX }} ({{ props.result.faceUnit }})</h3>
          <dl class="calc-kv-list">
            <div class="calc-kv-row"><dt>{{ ui.INVESTED }}</dt><dd>{{ fxMoney(props.result.totalInvestedFx, props.result.faceUnit) }}</dd></div>
            <div class="calc-kv-row"><dt>{{ ui.COUPONS }}</dt><dd>{{ fxMoney(props.result.totalCouponsFx, props.result.faceUnit) }}</dd></div>
            <div class="calc-kv-row calc-kv-strong"><dt>{{ ui.NET_PROFIT }}</dt>
              <dd :class="props.result.netProfitFx >= 0 ? 'profit-positive' : 'profit-negative'">
                {{ fxMoney(props.result.netProfitFx, props.result.faceUnit) }}</dd></div>
            <div class="calc-kv-row"><dt>{{ ui.TOTAL }}</dt><dd>{{ fxMoney(props.result.finalAmountFx, props.result.faceUnit) }}</dd></div>
            <div class="calc-kv-row"><dt>{{ ui.ANNUAL_GROSS_FX }}</dt><dd>{{ percent(props.result.annualYieldBeforeTaxFxPct) }}</dd></div>
            <div class="calc-kv-row"><dt>{{ ui.ANNUAL_NET_FX }}</dt>
              <dd>{{ percent(props.result.annualYieldFxPct) }}
                <span v-if="fxDrag > 0.005" class="fx-drag">({{ ui.TAX_DRAG }} −{{ pp(fxDrag) }})</span></dd></div>
          </dl>
        </div>
        <div class="fx-block">
          <h3 class="calc-section-title">{{ ui.SECTION_RUB }}</h3>
          <dl class="calc-kv-list">
            <div class="calc-kv-row"><dt>{{ ui.INVESTED }}</dt><dd>{{ money(props.result.totalInvestedRub) }}</dd></div>
            <div class="calc-kv-row calc-kv-strong"><dt>{{ ui.NET_PROFIT }}</dt>
              <dd :class="props.result.netProfitRub >= 0 ? 'profit-positive' : 'profit-negative'">
                {{ money(props.result.netProfitRub) }}</dd></div>
            <div class="calc-kv-row"><dt>{{ ui.TOTAL }}</dt><dd>{{ money(props.result.finalAmountRub) }}</dd></div>
            <div class="calc-kv-row"><dt>{{ ui.ANNUAL_RUB }}</dt><dd>{{ percent(props.result.annualYieldRubPct) }}</dd></div>
            <div class="calc-kv-row"><dt>Доходность за период</dt><dd>{{ percent(props.result.periodYieldRubPct) }}</dd></div>
          </dl>
        </div>
      </div>

      <h3 class="calc-section-title">{{ ui.DECOMP_TITLE }}</h3>
      <dl class="calc-kv-list">
        <div class="calc-kv-row"><dt>{{ ui.DECOMP_BODY }}</dt><dd>{{ signedMoney(props.result.priceResultRub) }}</dd></div>
        <div class="calc-kv-row"><dt>{{ ui.DECOMP_COUPONS }}</dt><dd>{{ money(props.result.totalCouponsRub) }}</dd></div>
        <div class="calc-kv-row"><dt>{{ ui.DECOMP_REVAL }}</dt>
          <dd :class="props.result.decomposition.fxRevaluationRub >= 0 ? 'profit-positive' : 'profit-negative'">
            {{ signedMoney(props.result.decomposition.fxRevaluationRub) }}</dd></div>
        <div class="calc-kv-row"><dt>{{ ui.DECOMP_NKD_COMM }}</dt>
          <dd>{{ signedMoney(props.result.nkdResultRub - props.result.totalCommissionRub) }}</dd></div>
        <div class="calc-kv-row calc-kv-strong"><dt>Прибыль до НДФЛ</dt>
          <dd>{{ signedMoney(props.result.profitBeforeTaxRub) }}</dd></div>
      </dl>

      <h3 class="calc-section-title">{{ ui.TAX_TITLE }}</h3>
      <BondYearTaxTable :rows="props.result.yearTaxes" />
      <dl class="calc-kv-list">
        <div class="calc-kv-row calc-kv-strong"><dt>{{ ui.TAX_TOTAL }}</dt><dd>{{ money(props.result.taxAmountRub) }}</dd></div>
        <div class="calc-kv-row"><dt>{{ ui.TAX_REVAL }}</dt><dd>{{ money(props.result.revalTaxRub) }}</dd></div>
        <div v-if="saved" class="fx-saved">
          {{ ui.SAVED_PREFIX }} +{{ money(props.result.taxSavedVsRegularRub) }}
        </div>
        <div v-if="props.result.taxMode === 'ldv' && props.result.ldvExemptionUsedRub > 0" class="field-hint">
          {{ ui.LDV_USED_PREFIX }} {{ money(props.result.ldvExemptionUsedRub) }}
        </div>
      </dl>
      <ul v-if="props.result.taxWarnings.length > 0" class="bond-warnings">
        <li v-for="warning in props.result.taxWarnings" :key="warning">{{ warning }}</li>
      </ul>

      <h3 class="calc-section-title">{{ ui.SCENARIOS_TITLE }}</h3>
      <div class="fx-scenarios-scroll">
        <table class="fx-scenarios">
          <thead>
            <tr>
              <th>{{ ui.SCENARIO_COL }}</th>
              <th>{{ ui.RATE_COL }}</th>
              <th>{{ ui.TOTAL_COL }}</th>
              <th>{{ ui.ANNUAL_RUB_COL }}</th>
              <th>{{ ui.ANNUAL_FX_COL }} {{ props.result.faceUnit }}</th>
              <th>{{ ui.TAX_REVAL_COL }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in props.scenarios" :key="row.label"
              :class="{ 'fx-scenario-current': row.multiplier === 1 }">
              <td>{{ row.label }}</td>
              <td>{{ formatDecimal(row.sellFxRate) }}</td>
              <td>{{ money(row.finalAmountRub) }}</td>
              <td>{{ percent(row.annualYieldRubPct) }}</td>
              <td>{{ percent(row.annualYieldFxPct) }}</td>
              <td>{{ money(row.revalTaxRub) }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="calc-actions-bar">
        <button type="button" class="btn btn-secondary btn-sm" @click="emit('open-details')">
          {{ ui.DETAILS_OPEN }}</button>
      </div>
    </template>
  </div>
</template>

<style scoped>
.fx-summary-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 0.75rem; }
.fx-drag { font-size: 0.78rem; color: var(--color-warning); white-space: nowrap; }
.fx-saved { margin: 0.35rem 0; padding: 0.35rem 0.5rem; border: 1px solid var(--color-success-border); border-radius: var(--radius-sm); background: var(--color-success-light); color: var(--color-success); font-size: 0.84rem; font-weight: 600; }
.bond-warnings { margin: 0.5rem 0; padding-left: 1.1rem; color: var(--color-warning); font-size: 0.85rem; }
.fx-scenarios-scroll { overflow-x: auto; }
.fx-scenarios { width: 100%; border-collapse: collapse; font-size: 0.82rem; }
.fx-scenarios th, .fx-scenarios td { padding: 0.35rem 0.45rem; text-align: right; border-bottom: 1px solid var(--color-divider); white-space: nowrap; }
.fx-scenarios th:first-child, .fx-scenarios td:first-child { text-align: left; }
.fx-scenario-current { background: var(--color-surface-subtle); font-weight: 600; }
</style>
