<script setup lang="ts">
import { computed, ref } from "vue";
import { activateTab } from "../../ui/tabs";
import { showToast } from "../../ui/toast";
import { useSandboxStore } from "../sandbox-store";
import AdvisorAudit from "./AdvisorAudit.vue";
import AdvisorDeposit from "./AdvisorDeposit.vue";
import AdvisorDonut from "./AdvisorDonut.vue";
import AdvisorGatesPanel from "./AdvisorGatesPanel.vue";
import AdvisorRmliBridgeCard from "./AdvisorRmliBridgeCard.vue";
import AdvisorIis3Panel from "./AdvisorIis3Panel.vue";
import AdvisorParamsPanel from "./AdvisorParamsPanel.vue";
import AdvisorAllocationTable from "./AdvisorAllocationTable.vue";
import AdvisorStopBinding from "./AdvisorStopBinding.vue";
import AdvisorStressGrid from "./AdvisorStressGrid.vue";
import AdvisorSummary from "./AdvisorSummary.vue";
import AdvisorTax from "./AdvisorTax.vue";
import AdvisorYield from "./AdvisorYield.vue";
import { useAdvisor } from "./useAdvisor";

const {
  PRIORITY_CHAIN_RU, allocation, autobalance, capitalRaw, horizonRaw, stopRaw,
  keyRateRaw, maxKeyRateRaw, targetYieldRaw, targetCapitalRaw, withdrawalRaw,
  cushionRaw, iisRaw, iisOpenYearRaw, reinvestMode, yieldShiftPpRaw, projection,
  preserveMode, cushionNote, rateLoading, copyLabel, inputs, mu, errorText,
  summary, audit, tax, stress, binding, ceiling, reframing, deposit, report,
  planLabel, onShareChange, applyPreset, applyCut, refreshRate, copyReport,
  canonicalReport, optimizerOptions, gatesBusy, bootstrapLabel, riskThresholds,
  historyLabel, policyMessage, approving, canApprove, applyOptimizerWeights, runFullGates,
  approveCurrentPolicy,
} = useAdvisor();

const approveHint = computed(() => {
  if (canApprove.value) return "";
  if (gatesBusy.value) return "Идёт пересчёт гейтов — дождитесь результата";
  if (riskThresholds.value?.feasibility === "INFEASIBLE") return "Профиль INFEASIBLE: цель недостижима";
  if (canonicalReport.value?.overallStatus === "FAIL") return "Гейты G1–G8 терпят FAIL";
  return "Утверждение недоступно";
});

const policyLabel = ref("v2.2");
const activeTab = ref<"gates" | "stress" | "tax" | "iis3">("gates");

/** Локальный UI-стейт активного пресета; сбрасывается при ручных правках долей. */
const activePreset = ref<"v2" | "cautious" | "maxyield" | "minrisk" | null>("v2");
const PRESETS = [
  { id: "v2", label: "План v2" },
  { id: "cautious", label: "Осторожный" },
  { id: "maxyield", label: "Макс. доходность" },
  { id: "minrisk", label: "Мин. риск" },
] as const;
type PresetId = (typeof PRESETS)[number]["id"];

function pickPreset(kind: PresetId): void {
  activePreset.value = kind;
  applyPreset(kind);
}
function handleShare(id: Parameters<typeof onShareChange>[0], value: number): void {
  activePreset.value = null;
  onShareChange(id, value);
}
function handleCut(): void {
  activePreset.value = null;
  applyCut();
}
function handleApplyOptimizer(method: "ERC" | "HRP" | "CVAR"): void {
  activePreset.value = null;
  applyOptimizerWeights(method);
}

async function handleApprove(): Promise<void> {
  await approveCurrentPolicy(policyLabel.value);
  if (policyMessage.value.startsWith("Политика ")) {
    showToast("Политика утверждена", "success");
  }
}

const { syncFromAdvisor, setPortfolioMode } = useSandboxStore();

function openInSandbox(): void {
  if (!inputs.value) return;
  syncFromAdvisor({
    allocation: allocation.value,
    capitalRub: inputs.value.capitalRub,
    iisRub: inputs.value.iisRub,
    horizonYears: inputs.value.horizonYears,
    iisOpenYear: Number(iisOpenYearRaw.value) || 2026,
    reinvestMode: reinvestMode.value,
    keyRatePercent: inputs.value.keyRatePercent,
  });
  setPortfolioMode("sandbox");
  activateTab("portfolio");
}

function handleCopyReport(): void {
  copyReport();
  showToast("Отчёт скопирован в буфер", "info");
}

/** Вердикт гейтов в шапке — кликабельный, никогда «только цвет». */
const verdictClass = computed(() => {
  if (gatesBusy.value) return "";
  if (!canonicalReport.value) return "adv-verdict-empty";
  return `gates-status gates-status-${canonicalReport.value.overallStatus.toLowerCase()}`;
});
const verdictText = computed(() => {
  if (gatesBusy.value) return "Гейты G1–G8: пересчёт…";
  if (canonicalReport.value) return `Гейты G1–G8: ${canonicalReport.value.overallStatus}`;
  return "Гейты G1–G8: нет данных";
});
const TABS = computed(() => [
  { id: "gates" as const, label: canonicalReport.value
    ? `Гейты G1–G8 · ${canonicalReport.value.overallStatus}` : "Гейты G1–G8" },
  { id: "stress" as const, label: "Стресс и потолок" },
  { id: "tax" as const, label: "Налоги, вклады и отчёт" },
  { id: "iis3" as const, label: "Сценарии ИИС-3" },
]);
</script>

<template>
  <div class="adv-workspace">
    <div class="adv-header">
      <div>
        <h2 class="adv-title">Советник</h2>
        <p class="adv-priority">Приоритеты §1: {{ PRIORITY_CHAIN_RU }}</p>
      </div>
      <div class="adv-header-actions">
        <button type="button" class="adv-verdict-btn" :class="verdictClass"
          :disabled="!canonicalReport && !gatesBusy" @click="activeTab = 'gates'">
          {{ verdictText }}
        </button>
      </div>
    </div>

    <div class="adv-toolbar">
      <div class="adv-presets" role="group" aria-label="Пресеты распределения">
        <button v-for="preset in PRESETS" :key="preset.id" type="button" class="adv-preset"
          :class="{ 'adv-preset-active': activePreset === preset.id }"
          :aria-pressed="activePreset === preset.id"
          @click="pickPreset(preset.id)">{{ preset.label }}</button>
      </div>
      <span class="adv-plan-meta">{{ planLabel }}</span>
    </div>

    <div class="adv-grid">
      <div class="adv-params-card">
        <section class="adv-params-sec" aria-label="Распределение по классам активов">
          <div class="adv-alloc-head">
            <h3>Распределение по классам активов</h3>
            <div class="form-check">
              <input id="adv-autobalance" type="checkbox" class="form-check-input"
                v-model="autobalance" title="Авто-балансировка долей к 100%">
              <label class="form-check-label" for="adv-autobalance">Авто-балансировка к 100%</label>
            </div>
          </div>
          <AdvisorAllocationTable :allocation="allocation" :capital-rub="inputs?.capitalRub ?? 0"
            :mu="mu" @share="handleShare" />
        </section>
        <div class="adv-params-sec adv-donut-sec">
          <AdvisorDonut :allocation="allocation" />
        </div>
        <AdvisorParamsPanel v-model:capital-raw="capitalRaw" v-model:horizon-raw="horizonRaw"
          v-model:stop-raw="stopRaw" v-model:withdrawal-raw="withdrawalRaw"
          v-model:cushion-raw="cushionRaw" v-model:iis-raw="iisRaw"
          v-model:iis-open-year-raw="iisOpenYearRaw"
          v-model:reinvest-mode="reinvestMode" v-model:yield-shift-pp-raw="yieldShiftPpRaw"
          v-model:key-rate-raw="keyRateRaw" v-model:max-key-rate-raw="maxKeyRateRaw"
          v-model:target-yield-raw="targetYieldRaw" v-model:target-capital-raw="targetCapitalRaw"
          v-model:preserve-mode="preserveMode" v-model:autobalance="autobalance"
          :rate-loading="rateLoading" :error-text="errorText"
          @refresh-rate="refreshRate" />
      </div>

      <div class="adv-analytics">
        <p v-if="!inputs" class="form-error" role="alert">{{ errorText }}</p>
        <section v-if="summary && tax" class="adv-section adv-summary-sec">
          <div class="adv-section-head">
            <h3>Итоги портфеля</h3>
            <button v-if="inputs" type="button" class="btn btn-secondary btn-sm" @click="openInSandbox">
              Собрать в Конструкторе →
            </button>
          </div>
          <AdvisorSummary :summary="summary" :tax="tax" :projection="projection"
            :external-cushion-rub="inputs?.externalCushionRub"
            :external-cushion-note="cushionNote || undefined" />
          <AdvisorAudit v-if="audit" :audit="audit" />
        </section>
        <section v-if="binding" class="adv-section adv-summary-sec">
          <div class="adv-section-head"><h3>Стоп-связка (§7)</h3></div>
          <AdvisorStopBinding :binding="binding" @cut="handleCut" />
        </section>
        <div class="adv-tabs" role="tablist" aria-label="Разделы аналитики советника">
          <button v-for="tab in TABS" :key="tab.id" type="button" role="tab"
            :id="'adv-tab-' + tab.id" :aria-selected="activeTab === tab.id"
            :aria-controls="'adv-panel-' + tab.id" class="adv-tab"
            :class="{ 'adv-tab-active': activeTab === tab.id }"
            @click="activeTab = tab.id">{{ tab.label }}</button>
        </div>
        <div role="tabpanel" :id="'adv-panel-' + activeTab"
          :aria-labelledby="'adv-tab-' + activeTab" class="adv-tab-body">

          <template v-if="activeTab === 'gates'">
            <section class="adv-section">
              <div class="adv-section-head"><h3>Канонические гейты (G1–G8) и оптимизатор</h3></div>
              <AdvisorGatesPanel :report="canonicalReport" :options="optimizerOptions"
                :bootstrap-label="bootstrapLabel" :busy="gatesBusy" :thresholds="riskThresholds"
                :history-label="historyLabel"
                @apply="handleApplyOptimizer" @run-full="runFullGates" />
              <AdvisorRmliBridgeCard :mu="mu" />
              <div class="adv-policy-block">
                <div class="form-group">
                  <label for="adv-policy-label">Метка версии политики</label>
                  <div class="input-with-btn">
                    <input id="adv-policy-label" type="text" class="form-control" v-model="policyLabel">
                    <button type="button" class="btn btn-primary" :disabled="!canApprove"
                      :title="approveHint" @click="handleApprove">
                      {{ approving ? "Сохранение…" : "Утвердить политику" }}
                    </button>
                  </div>
                </div>
                <p v-if="policyMessage.startsWith('Политика ')" class="adv-status-ok" role="status">
                  {{ policyMessage }}
                </p>
                <p v-else-if="policyMessage" class="form-error" role="alert">{{ policyMessage }}</p>
              </div>
            </section>
          </template>

          <template v-else-if="activeTab === 'stress'">
            <section v-if="stress" class="adv-section">
              <div class="adv-section-head"><h3>Стресс-сценарии (§9)</h3></div>
              <AdvisorStressGrid :stress="stress" />
            </section>
            <section v-if="ceiling && reframing && inputs" class="adv-section">
              <div class="adv-section-head"><h3>Потолок доходности и цель (§6)</h3></div>
              <AdvisorYield :ceiling="ceiling" :reframing="reframing" :inputs="inputs" />
            </section>
          </template>

          <template v-else-if="activeTab === 'tax'">
            <section v-if="tax && inputs" class="adv-section">
              <div class="adv-section-head"><h3>Налоги (§10)</h3></div>
              <AdvisorTax :tax="tax" :horizon-years="inputs.horizonYears" />
            </section>
            <section v-if="deposit" class="adv-section">
              <div class="adv-section-head"><h3>Вклады vs ОФЗ (§12)</h3></div>
              <AdvisorDeposit :deposit="deposit" />
            </section>
            <section v-if="report" class="adv-section">
              <div class="adv-section-head">
                <h3>Канон-отчёт (§16)</h3>
                <button type="button" class="btn btn-secondary btn-sm" @click="handleCopyReport">
                  {{ copyLabel }}
                </button>
              </div>
              <details class="adv-report">
                <summary>Показать текст отчёта</summary>
                <pre>{{ report }}</pre>
              </details>
            </section>
          </template>

          <template v-else-if="activeTab === 'iis3'">
            <AdvisorIis3Panel />
          </template>

          <p class="adv-footnote">Методика: docs/prompts/wealth-advisor-v4.md</p>
        </div>
      </div>
    </div>
  </div>
</template>
