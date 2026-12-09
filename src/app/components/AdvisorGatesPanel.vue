<script setup lang="ts">
import { ASSET_CLASSES } from "@shared/advisor-portfolio";
import type { AssetClassId } from "@shared/advisor-types";
import type { CanonicalStressReport, GateStatus, OptimizerResult } from "@shared/portfolio-types";
import { calcRealYieldPercent } from "@shared/advisor-tax";
import { DEFAULT_MU_INPUTS } from "@shared/portfolio-mu";

const props = defineProps<{
  report: CanonicalStressReport | null;
  options: OptimizerResult[];
  bootstrapLabel: string;
  busy: boolean;
  thresholds: { dCapacity: number; dTolerance: number; dTest: number } | null;
  historyLabel: string;
}>();
const emit = defineEmits<{ apply: [method: "ERC" | "HRP" | "CVAR"]; runFull: [] }>();

const METHOD_LABEL: Record<OptimizerResult["method"], string> = {
  ERC: "ERC",
  HRP: "HRP",
  CVAR: "CVaR",
};
const classes = Object.keys(ASSET_CLASSES) as AssetClassId[];
const statusClass = (status: GateStatus): string => `gates-status gates-status-${status.toLowerCase()}`;
const pct1 = (value: number): string => `${(value * 100).toFixed(1)} %`;
const pct2 = (value: number): string => `${(value * 100).toFixed(2)} %`;
/** Реальная доходность кандидата по Фишеру от μ_net (π модели — из DEFAULT_MU_INPUTS). */
const realNetOf = (expectedNetReturn: number): string =>
  `${calcRealYieldPercent(expectedNetReturn * 100, DEFAULT_MU_INPUTS.piRub).toFixed(1)} %`;
/** §7.4: доля классов, прижатых к границам l_i/u_i, — целые проценты. */
const pinnedPct = (value: number): string => `${Math.round(value * 100)} %`;
type Thresholds = { dCapacity: number; dTolerance: number; dTest: number };
const thresholdLine = (t: Thresholds): string => {
  const strict = t.dCapacity < t.dTolerance;
  const head = strict
    ? `D_cap = ${pct2(t.dCapacity)} < допуск ${pct2(t.dTolerance)} → порог D_test = ${pct2(t.dTest)} (строже допуска)`
    : `D_cap = ${pct2(t.dCapacity)} ≥ допуск ${pct2(t.dTolerance)} → порог D_test = ${pct2(t.dTest)}`;
  return head;
};
</script>

<template>
  <div class="gates-panel">
    <template v-if="props.report">
      <div class="gates-banner" :class="statusClass(props.report.overallStatus)">
        <strong>Гейты G1–G8: {{ props.report.overallStatus }}</strong>
        <span v-if="props.busy" class="gates-busy">пересчёт…</span>
      </div>
      <p v-if="props.thresholds" class="gates-thresholds">
        {{ thresholdLine(props.thresholds) }}
      </p>
      <p class="gates-thresholds">{{ props.historyLabel }}</p>
      <p class="gates-disclaimer">
        PASS — отсутствие опровержения в рамках модели, не гарантия доходности/устойчивости.
      </p>
      <p class="gates-express">
        {{ props.bootstrapLabel }}
        <button type="button" class="btn btn-secondary gates-full-btn"
          :disabled="props.busy" @click="emit('runFull')">Полный прогон (10 000)</button>
      </p>
    <div class="table-scroll">
      <table class="gates-table">
        <thead>
          <tr>
            <th>Гейт</th>
            <th>Статус</th>
            <th>Факт</th>
            <th>Порог</th>
            <th>Пояснение</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="gate in props.report.gates" :key="gate.id">
            <td class="gates-id" :title="gate.titleRu">{{ gate.id }}</td>
            <td><span :class="statusClass(gate.status)">{{ gate.status }}</span></td>
            <td class="gates-fact">{{ gate.actualRu }}</td>
            <td class="gates-threshold">{{ gate.thresholdRu }}</td>
            <td class="gates-detail">{{ gate.detailRu }}</td>
          </tr>
        </tbody>
      </table>
    </div>
      <p class="gates-note">{{ props.report.disclaimerRu }}</p>

      <h4 class="gates-subtitle">Кандидаты оптимизатора</h4>
      <div class="gates-candidates">
        <div v-for="option in props.options" :key="option.method" class="gates-candidate">
          <div class="gates-candidate-head">
            <strong>{{ METHOD_LABEL[option.method] }}</strong>
            <span class="gates-metric">μ_net {{ pct1(option.expectedNetReturn) }}</span>
            <span class="gates-metric" title="реальная доходность по Фишеру, π = 4.4 % [модель]">
              реал. {{ realNetOf(option.expectedNetReturn) }}</span>
            <span class="gates-metric">стресс {{ pct1(option.worstStressLoss) }}</span>
            <span class="gates-metric" title="доля классов на границах l_i/u_i (§7.4)">
              прижато {{ pinnedPct(option.pinnedShare) }}</span>
            <span v-if="option.cornered" class="gates-status gates-status-fail"
              title="> 50 % классов на границах: точка весов несёт мало информации (§7.4)">
              угловое решение</span>
            <span v-if="!option.feasible" class="gates-status gates-status-fail">несовместно</span>
            <button type="button" class="btn btn-primary gates-apply"
              :disabled="!option.feasible || props.busy"
              @click="emit('apply', option.method)">Подставить веса</button>
          </div>
          <div v-if="option.feasible" class="gates-weights-grid">
            <div v-for="id in classes" v-show="(option.weights[id] ?? 0) >= 0.005"
              :key="id" class="gates-weight-row">
              <span class="gates-weight-name">{{ ASSET_CLASSES[id].nameRu }}</span>
              <span class="gates-weight-val">
                <strong>{{ pct1(option.weights[id] ?? 0) }}</strong>
                <template v-if="option.method !== 'CVAR'">
                  <span class="gates-band">[{{ pct1(option.bandLow[id] ?? 0) }}–{{ pct1(option.bandHigh[id] ?? 0) }}]</span>
                </template>
              </span>
            </div>
          </div>
          <p v-if="option.violations.length" class="gates-violations">
            {{ option.violations.join("; ") }}
          </p>
        </div>
      </div>
    </template>
    <p v-else class="field-hint">Введите корректные входные данные, чтобы увидеть гейты G1–G8.</p>
  </div>
</template>
