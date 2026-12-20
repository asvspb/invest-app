<script setup lang="ts">
import { computed, ref } from "vue";
import { showToast } from "../../ui/toast";
import { formatNumber } from "@shared/format";
import { buildSandboxOperationsReport } from "@shared/sandbox-report";
import {
  exportReportToCsv,
  exportReportToJson,
  exportReportToMarkdown,
} from "@shared/sandbox-report-export";
import type { SandboxOperationsReport, SandboxReportScope } from "@shared/sandbox-report-types";
import type { SandboxSimInput } from "@shared/sandbox-types";
import AppModal from "./ui/AppModal.vue";
import SandboxReportMonthlyTab from "./SandboxReportMonthlyTab.vue";
import SandboxReportOpsTab from "./SandboxReportOpsTab.vue";

type ReportTab = "summary" | "ops" | "monthly" | "reinvest";

const props = defineProps<{
  open: boolean;
  input: SandboxSimInput;
}>();

const emit = defineEmits<{
  close: [];
}>();

const activeTab = ref<ReportTab>("summary");
const opsScope = ref<SandboxReportScope>("all");

const TABS: { id: ReportTab; label: string }[] = [
  { id: "summary", label: "Сводка и сверка" },
  { id: "ops", label: "Журнал операций" },
  { id: "monthly", label: "Помесячный расчёт" },
  { id: "reinvest", label: "Реинвестирование" },
];

// Lazy calculation strictly when modal is open.
const report = computed<SandboxOperationsReport | null>(() => {
  if (!props.open) return null;
  return buildSandboxOperationsReport(props.input);
});

const hasMixedAccounts = computed<boolean>(() => {
  if (!report.value) return false;
  const accounts = new Set(report.value.initialAllocations.map((r) => r.account));
  return accounts.has("iis3") && accounts.has("bs");
});

const reinvestTotals = computed(() => {
  const items = report.value?.reinvestTrace ?? [];
  return items.reduce(
    (acc, item) => ({
      reinvested: acc.reinvested + item.netReinvestedRub,
      growth: acc.growth + item.growthToEndRub,
      endValue: acc.endValue + item.endValueRub,
    }),
    { reinvested: 0, growth: 0, endValue: 0 },
  );
});

const money = (n: number): string => formatNumber(Math.round(n));
const pct = (n: number): string => `${n.toFixed(2)}%`;

function downloadBlob(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const SOURCE_KIND_LABELS_RU: Record<string, string> = {
  coupon: "Купон",
  dividend: "Дивиденд",
  principal: "Погашение",
};

function onDownloadCsv(): void {
  if (!report.value) return;
  const csv = exportReportToCsv(report.value, opsScope.value);
  downloadBlob(csv, `sandbox-report-${report.value.asOfDate}.csv`, "text/csv;charset=utf-8");
  showToast("CSV-отчёт скачан", "success");
}

function onDownloadJson(): void {
  if (!report.value) return;
  const json = exportReportToJson(report.value);
  downloadBlob(json, `sandbox-report-${report.value.asOfDate}.json`, "application/json;charset=utf-8");
  showToast("JSON-отчёт скачан", "success");
}

async function onCopyMarkdown(): Promise<void> {
  if (!report.value) return;
  const md = exportReportToMarkdown(report.value, opsScope.value);
  try {
    if (!navigator.clipboard) throw new Error("Clipboard API недоступен");
    await navigator.clipboard.writeText(md);
    showToast("Markdown-отчёт скопирован в буфер", "success");
  } catch (err) {
    const msg = err instanceof Error ? err.message : "неизвестная ошибка";
    showToast(`Не удалось скопировать Markdown: ${msg}`, "error");
  }
}
</script>

<template>
  <AppModal :open="props.open" title="Пошаговый отчёт по операциям" :wide="true" @close="emit('close')">
    <template v-if="report">
      <div class="sbr-toolbar">
        <div class="sbr-tabs" role="tablist">
          <button
            v-for="tab in TABS"
            :key="tab.id"
            type="button"
            role="tab"
            :aria-selected="activeTab === tab.id"
            class="sbr-tab"
            :class="{ 'sbr-tab--active': activeTab === tab.id }"
            @click="activeTab = tab.id"
          >
            {{ tab.label }}
          </button>
        </div>
        <div class="sbr-export-bar">
          <button type="button" class="btn btn-secondary btn-sm" @click="onDownloadCsv">Скачать CSV</button>
          <button type="button" class="btn btn-secondary btn-sm" @click="onCopyMarkdown">Копировать MD</button>
          <button type="button" class="btn btn-secondary btn-sm" @click="onDownloadJson">Скачать JSON</button>
        </div>
      </div>

      <section v-if="activeTab === 'summary'">
        <div class="sbr-summary-head">
          <span class="pf-section-meta tabular-nums">
            Период: {{ report.asOfDate }} — {{ report.endDate }} ({{ report.horizonYears }} г.) ·
            Капитал: {{ money(report.capitalRub) }} ₽
          </span>
          <span class="sbr-badge" :class="report.reconciliation.isExactMatch ? 'sbr-badge--ok' : 'sbr-badge--err'">
            {{ report.reconciliation.isExactMatch ? "Сошлось 1:1" : "Расхождение" }}
          </span>
        </div>

        <div class="sbr-recon-grid">
          <div class="sbr-recon-card">
            <span class="sbr-recon-label">Инвестировано в бумаги</span>
            <span class="sbr-recon-val tabular-nums">{{ money(report.reconciliation.investedExactRub) }} ₽</span>
            <span class="sbr-recon-sub tabular-nums">Кэш-остаток: {{ money(report.reconciliation.uninvestedCashExactRub) }} ₽</span>
          </div>
          <div class="sbr-recon-card">
            <span class="sbr-recon-label">Купоны и дивиденды</span>
            <span class="sbr-recon-val tabular-nums">{{ money(report.reconciliation.couponsAndDivsExactRub) }} ₽</span>
            <span class="sbr-recon-sub tabular-nums">Выход/погашения: {{ money(report.reconciliation.terminalProceedsExactRub) }} ₽</span>
          </div>
          <div class="sbr-recon-card">
            <span class="sbr-recon-label">Доход реинвестирования</span>
            <span class="sbr-recon-val tabular-nums">{{ money(report.reconciliation.reinvestGainExactRub) }} ₽</span>
            <span class="sbr-recon-sub tabular-nums">НДФЛ: {{ money(report.reconciliation.totalTaxExactRub) }} ₽</span>
          </div>
          <div class="sbr-recon-card">
            <span class="sbr-recon-label">Итог нетто (точный)</span>
            <span class="sbr-recon-val tabular-nums">{{ money(report.reconciliation.netFinalExactRub) }} ₽</span>
            <span class="sbr-recon-sub tabular-nums">Δ к симулятору: {{ report.reconciliation.diffNetRub.toFixed(4) }} ₽</span>
          </div>
        </div>

        <p v-if="report.reconciliation.roundingDiffRub !== 0" class="sbr-note tabular-nums">
          Расхождение округления строк: {{ report.reconciliation.roundingDiffRub }} ₽.
        </p>

        <h3 class="sbr-section-title">Первоначальное распределение (t = 0)</h3>
        <div class="sbr-table-wrap">
          <table class="data-table sbx-table">
            <thead>
              <tr>
                <th>Тикер</th>
                <th>Счёт</th>
                <th class="num">Цель, %</th>
                <th class="num">Факт, %</th>
                <th class="num">Лоты t=0</th>
                <th class="num">На старте, ₽</th>
                <th class="num">В буфере, ₽</th>
                <th class="num">Остаток, ₽</th>
                <th>Примечание</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in report.initialAllocations" :key="`${r.secid}-${r.account}`">
                <td class="tabular-nums"><strong>{{ r.secid }}</strong></td>
                <td>{{ r.account === "iis3" ? "ИИС-3" : "БС" }}</td>
                <td class="num tabular-nums">{{ pct(r.targetWeightPercent) }}</td>
                <td class="num tabular-nums">{{ pct(r.actualWeightPercent) }}</td>
                <td class="num tabular-nums">{{ r.initialLots }}</td>
                <td class="num tabular-nums">{{ money(r.investedAtStartRub) }}</td>
                <td class="num tabular-nums">{{ r.parkedInBufferRub > 0 ? money(r.parkedInBufferRub) : "—" }}</td>
                <td class="num tabular-nums">{{ money(r.uninvestedCashRub) }}</td>
                <td>{{ r.noteRu }}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <ul v-if="report.warningsRu.length > 0" class="sbx-warnings">
          <li v-for="w in report.warningsRu" :key="w">{{ w }}</li>
        </ul>
      </section>

      <SandboxReportOpsTab
        v-else-if="activeTab === 'ops'"
        v-model:scope="opsScope"
        :operations="report.operations"
        :has-mixed-accounts="hasMixedAccounts"
      />

      <SandboxReportMonthlyTab
        v-else-if="activeTab === 'monthly'"
        :rows="report.monthlyTimeline"
      />

      <section v-else>
        <div class="sbr-recon-grid">
          <div class="sbr-recon-card">
            <span class="sbr-recon-label">Реинвестировано (нетто)</span>
            <span class="sbr-recon-val tabular-nums">{{ money(reinvestTotals.reinvested) }} ₽</span>
          </div>
          <div class="sbr-recon-card">
            <span class="sbr-recon-label">Прирост до endDate</span>
            <span class="sbr-recon-val tabular-nums">{{ money(reinvestTotals.growth) }} ₽</span>
          </div>
          <div class="sbr-recon-card">
            <span class="sbr-recon-label">Итоговая стоимость пула</span>
            <span class="sbr-recon-val tabular-nums">{{ money(reinvestTotals.endValue) }} ₽</span>
          </div>
        </div>

        <div class="sbr-table-wrap">
          <table class="data-table sbx-table">
            <thead>
              <tr>
                <th>Дата</th>
                <th>Тикер</th>
                <th>Счёт</th>
                <th>Источник</th>
                <th class="num">Нетто в пул, ₽</th>
                <th class="num">Ставка, %</th>
                <th class="num">Срок, лет</th>
                <th class="num">Прирост, ₽</th>
                <th class="num">Итог, ₽</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(item, idx) in report.reinvestTrace" :key="`${item.secid}-${item.sourceDate}-${idx}`">
                <td class="tabular-nums">{{ item.sourceDate }}</td>
                <td class="tabular-nums">{{ item.secid }}</td>
                <td>{{ item.account === "iis3" ? "ИИС-3" : "БС" }}</td>
                <td>{{ SOURCE_KIND_LABELS_RU[item.sourceKind] ?? item.sourceKind }}</td>
                <td class="num tabular-nums">{{ money(item.netReinvestedRub) }}</td>
                <td class="num tabular-nums">{{ pct(item.rateAnnualFraction * 100) }}</td>
                <td class="num tabular-nums">{{ item.horizonDeltaYears.toFixed(2) }}</td>
                <td class="num tabular-nums">{{ money(item.growthToEndRub) }}</td>
                <td class="num tabular-nums">{{ money(item.endValueRub) }}</td>
              </tr>
              <tr v-if="report.reinvestTrace.length === 0">
                <td colspan="9" class="pf-section-meta">События реинвестирования отсутствуют.</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </template>
  </AppModal>
</template>
