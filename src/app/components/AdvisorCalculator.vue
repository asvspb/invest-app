<script setup lang="ts">
import { ref } from "vue";
import { formatNumber, parseFormattedNumber } from "@shared/format";
import AdvisorAllocationTable from "./AdvisorAllocationTable.vue";
import AdvisorAudit from "./AdvisorAudit.vue";
import AdvisorDeposit from "./AdvisorDeposit.vue";
import AdvisorGatesPanel from "./AdvisorGatesPanel.vue";
import AdvisorStopBinding from "./AdvisorStopBinding.vue";
import AdvisorStressGrid from "./AdvisorStressGrid.vue";
import AdvisorSummary from "./AdvisorSummary.vue";
import AdvisorTax from "./AdvisorTax.vue";
import AdvisorYield from "./AdvisorYield.vue";
import { useAdvisor } from "./useAdvisor";

const {
  ASSET_CLASSES,
  PRIORITY_CHAIN_RU,
  allocation,
  autobalance,
  capitalRaw,
  horizonRaw,
  stopRaw,
  keyRateRaw,
  maxKeyRateRaw,
  targetYieldRaw,
  targetCapitalRaw,
  withdrawalRaw,
  cushionRaw,
  iisRaw,
  preserveMode,
  rateLoading,
  copyLabel,
  inputs,
  mu,
  errorText,
  summary,
  audit,
  tax,
  stress,
  binding,
  ceiling,
  reframing,
  deposit,
  report,
  planLabel,
  onShareChange,
  applyPreset,
  applyCut,
  refreshRate,
  copyReport,
  canonicalReport,
  optimizerOptions,
  gatesBusy,
  bootstrapLabel,
  riskThresholds,
  historyLabel,
  policyMessage,
  approving,
  applyOptimizerWeights,
  runFullGates,
  approveCurrentPolicy,
} = useAdvisor();

const policyLabel = ref("v2.2");

void ASSET_CLASSES;

function onMoney(event: Event): string {
  const input = event.target as HTMLInputElement;
  input.value = formatNumber(parseFormattedNumber(input.value));
  return input.value;
}

function onDecimal(event: Event): string {
  const input = event.target as HTMLInputElement;
  input.value = input.value.replace(",", ".").replace(/[^\d.]/g, "");
  return input.value;
}
</script>

<template>
  <div class="calculator-container">
    <h2 class="calculator-title">Советник — Wealth Advisor v4.0</h2>
    <p class="adv-priority">Приоритеты §1: {{ PRIORITY_CHAIN_RU }}</p>
    <div class="calc-layout">
      <div class="calc-form">
        <div class="form-group">
          <label for="adv-capital">Капитал (₽)</label>
          <input id="adv-capital" type="text" class="form-control" inputmode="numeric"
            :value="capitalRaw" @change="capitalRaw = onMoney($event)">
        </div>
        <div class="form-row">
          <div class="form-group col-md-6">
            <label for="adv-horizon">Горизонт (лет)</label>
            <input id="adv-horizon" type="number" class="form-control" min="1" max="20"
              :value="horizonRaw" @change="horizonRaw = ($event.target as HTMLInputElement).value">
          </div>
          <div class="form-group col-md-6">
            <label for="adv-stop">Стоп-триггер (%)</label>
            <input id="adv-stop" type="text" class="form-control" inputmode="decimal"
              :value="stopRaw" @change="stopRaw = onDecimal($event)">
          </div>
        </div>
        <div class="form-row">
          <div class="form-group col-md-6">
            <label for="adv-withdrawal">Годовое изъятие (₽/год, номинал)</label>
            <input id="adv-withdrawal" type="text" class="form-control" inputmode="numeric"
              :value="withdrawalRaw" @change="withdrawalRaw = onMoney($event)">
            <small class="field-hint">Не индексируется; в режиме real инфляция учтена в требуемой доходности</small>
          </div>
          <div class="form-group col-md-6">
            <label for="adv-cushion">Внешняя подушка (₽)</label>
            <input id="adv-cushion" type="text" class="form-control" inputmode="numeric"
              :value="cushionRaw" @change="cushionRaw = onMoney($event)">
            <small class="field-hint">Уменьшает Контур А, из капитала не вычитается</small>
          </div>
        </div>
        <div class="form-group">
          <label for="adv-iis">На ИИС-3 (₽)</label>
          <input id="adv-iis" type="text" class="form-control" inputmode="numeric"
            :value="iisRaw" @change="iisRaw = onMoney($event)">
          <small class="field-hint">НДФЛ внутри ИИС-3 не удерживается; аллокация одна [модель]</small>
        </div>
        <div class="form-group">
          <label for="adv-preserve">Режим сохранения</label>
          <select id="adv-preserve" class="form-control" v-model="preserveMode">
            <option value="real">Сохранить реальную стоимость</option>
            <option value="nominal">Сохранить номинал</option>
            <option value="target">Максимум прибыли (по цели)</option>
          </select>
          <small v-if="preserveMode === 'target'" class="field-hint">
            Требуемая доходность = IRR к целевой сумме; цель выше потолка μ → «недостижимо».
            Стоп-триггер и лимиты риска действуют без послаблений
          </small>
        </div>
        <div class="form-row">
          <div class="form-group col-md-6">
            <label for="adv-keyrate">Ключевая ставка (%)</label>
            <div class="input-with-btn">
              <input id="adv-keyrate" type="text" class="form-control" inputmode="decimal"
                :value="keyRateRaw" @change="keyRateRaw = onDecimal($event)">
              <button type="button" class="btn btn-fetch" :class="{ loading: rateLoading }"
                @click="refreshRate">↻</button>
            </div>
          </div>
          <div class="form-group col-md-6">
            <label for="adv-maxkeyrate">Макс. ставка года (%)</label>
            <input id="adv-maxkeyrate" type="text" class="form-control" inputmode="decimal"
              :value="maxKeyRateRaw" @change="maxKeyRateRaw = onDecimal($event)">
            <small class="field-hint">Максимальная ключевая ставка года — льгота по вкладам (§10)</small>
          </div>
        </div>
        <div class="form-row">
          <div class="form-group col-md-6">
            <label for="adv-target-yield">Цель по доходности (%)</label>
            <input id="adv-target-yield" type="text" class="form-control" inputmode="decimal"
              :value="targetYieldRaw" @change="targetYieldRaw = onDecimal($event)">
          </div>
          <div class="form-group col-md-6">
            <label for="adv-target-capital">Целевая сумма (₽)</label>
            <input id="adv-target-capital" type="text" class="form-control" inputmode="numeric"
              :value="targetCapitalRaw" @change="targetCapitalRaw = onMoney($event)">
          </div>
        </div>
        <p class="adv-error">{{ errorText }}</p>
        <div class="adv-presets">
          <button type="button" class="btn btn-primary" @click="applyPreset('v2')">План v2</button>
          <button type="button" class="btn btn-secondary" @click="applyPreset('cautious')">Осторожный</button>
          <button type="button" class="btn btn-secondary" @click="applyPreset('maxyield')">Макс. доходность</button>
          <button type="button" class="btn btn-secondary" @click="applyPreset('minrisk')">Мин. риск</button>
        </div>
        <div class="form-check">
          <input id="adv-autobalance" type="checkbox" class="form-check-input" v-model="autobalance">
          <label class="form-check-label" for="adv-autobalance">Авто-балансировка долей к 100%</label>
        </div>
        <AdvisorAllocationTable :allocation="allocation" :capital-rub="inputs?.capitalRub ?? 0"
          :mu="mu" @share="onShareChange" />
      </div>

      <div class="calc-result adv-results">
        <div class="result" v-if="summary && tax">
          <h3 class="deposit-title">{{ planLabel }}</h3>
          <AdvisorSummary :summary="summary" :tax="tax"
            :external-cushion-rub="inputs?.externalCushionRub" />
        </div>
        <div class="result" v-if="binding">
          <h3 class="tax-title">Стоп-связка (§7)</h3>
          <AdvisorStopBinding :binding="binding" @cut="applyCut" />
        </div>
        <div class="result">
          <h3 class="tax-title">Канонические гейты (G1–G8)</h3>
          <AdvisorGatesPanel :report="canonicalReport" :options="optimizerOptions"
            :bootstrap-label="bootstrapLabel" :busy="gatesBusy" :thresholds="riskThresholds"
            :history-label="historyLabel"
            @apply="applyOptimizerWeights" @run-full="runFullGates" />
          <div class="form-group">
            <label for="adv-policy-label">Метка версии политики</label>
            <div class="input-with-btn">
              <input id="adv-policy-label" type="text" class="form-control" v-model="policyLabel">
              <button type="button" class="btn btn-secondary" :disabled="gatesBusy || approving"
                @click="approveCurrentPolicy(policyLabel)">Утвердить политику</button>
            </div>
            <small v-if="policyMessage" class="field-hint">{{ policyMessage }}</small>
          </div>
        </div>
        <div class="result" v-if="stress">
          <h3 class="tax-title">Стресс-сценарии (§9)</h3>
          <AdvisorStressGrid :stress="stress" />
        </div>
        <div class="result" v-if="ceiling && reframing && inputs">
          <h3 class="tax-title">Потолок доходности (§6)</h3>
          <AdvisorYield :ceiling="ceiling" :reframing="reframing" :inputs="inputs" />
        </div>
        <div class="result" v-if="tax">
          <h3 class="tax-title">Налоги (§10)</h3>
          <AdvisorTax :tax="tax" :horizon-years="inputs.horizonYears" />
        </div>
        <div class="result" v-if="deposit">
          <h3 class="tax-title">Вклады vs ОФЗ (§12)</h3>
          <AdvisorDeposit :deposit="deposit" />
        </div>
        <div class="result" v-if="report">
          <details class="adv-report">
            <summary>Канон-отчёт (§16)</summary>
            <button type="button" class="btn btn-secondary" @click="copyReport">{{ copyLabel }}</button>
            <pre>{{ report }}</pre>
          </details>
        </div>
        <AdvisorAudit v-if="audit" :audit="audit" />
        <p class="field-hint">Методика: docs/prompts/wealth-advisor-v4.md · перенос лучшего из finGuard</p>
      </div>
    </div>
  </div>
</template>
