<script setup lang="ts">
import { computed, ref } from "vue";
import { formatNumber } from "@shared/format";
import AppModal from "./ui/AppModal.vue";
import SandboxEntrySchedulePanel from "./SandboxEntrySchedulePanel.vue";
import type { SandboxRowResult, SandboxSecuritySpec, SandboxSimResult } from "@shared/sandbox-types";

const props = defineProps<{
  sim: SandboxSimResult;
  specs: Record<string, SandboxSecuritySpec>;
  inflationPercent: number;
  transferBusy: boolean;
  entryCompare?: { deltaNetRub: number; deltaCagrPp: number } | null;
}>();

const emit = defineEmits<{
  transferConfirm: [];
}>();

const showLedger = ref(false);
const confirmOpen = ref(false);
const entryPlanOpen = ref(false);
const money = (n: number): string => formatNumber(Math.round(n));
const unitPrice = (n: number): string => (n < 100 ? n.toFixed(4).replace(".", ",") : money(n));

const transferableRows = computed<SandboxRowResult[]>(() =>
  props.sim.rows.filter((r) => (r.initialLots ?? r.lots) > 0 && props.specs[r.secid] !== undefined),
);
const deferredWarning = computed<string>(() => {
  const parked = props.sim.entryPlan?.parkedAtStartRub ?? 0;
  if (parked <= 0) return "";
  return "Переносятся только покупки на сегодня (t = 0). "
    + `Отложенные транши (сумма ${money(parked)} ₽ в парковочном буфере) выполняются по графику.`;
});

function confirmTransfer(): void {
  confirmOpen.value = false;
  emit("transferConfirm");
}
</script>

<template>
  <div class="sbx-summary-wrap">
    <div class="pf-kpi-grid">
      <div class="pf-kpi-card">
        <span class="pf-kpi-label">Вложено в лоты</span>
        <span class="pf-kpi-value tabular-nums">{{ money(props.sim.investedRub) }} ₽</span>
        <span class="pf-kpi-sub tabular-nums">
          Кэш-остаток: {{ money(props.sim.uninvestedCashRub) }} ₽ · поз. {{ transferableRows.length }}
        </span>
      </div>

      <div class="pf-kpi-card">
        <span class="pf-kpi-label">Итоговый капитал ({{ props.sim.horizonYears }} л., чистыми)</span>
        <span class="pf-kpi-value tabular-nums">{{ money(props.sim.netFinalRub) }} ₽</span>
        <span class="pf-kpi-sub tabular-nums" :class="props.sim.netProfitRub >= 0 ? 'profit-positive' : 'profit-negative'">
          Чистая прибыль: {{ props.sim.netProfitRub >= 0 ? "+" : "−" }}{{ money(Math.abs(props.sim.netProfitRub)) }} ₽
        </span>
        <span v-if="props.sim.checkpoints && props.sim.horizonYears !== 3" class="pf-kpi-sub tabular-nums">
          3 г.: {{ money(props.sim.checkpoints.point3y.netFinalRub) }} ₽
          ({{ props.sim.checkpoints.point3y.nominalCagrNetPercent.toFixed(2) }} %<template v-if="!props.sim.checkpoints.point3y.iisExempt">, досрочно ИИС</template>)
        </span>
        <span v-if="props.sim.checkpoints && props.sim.horizonYears !== 5" class="pf-kpi-sub tabular-nums">
          5 лет: {{ money(props.sim.checkpoints.point5y.netFinalRub) }} ₽
          ({{ props.sim.checkpoints.point5y.nominalCagrNetPercent.toFixed(2) }} %<template v-if="!props.sim.checkpoints.point5y.iisExempt">, досрочно ИИС</template>)
        </span>
      </div>

      <div class="pf-kpi-card">
        <span class="pf-kpi-label">Чистая доходность (CAGR / XIRR)</span>
        <span class="pf-kpi-value tabular-nums">{{ props.sim.nominalCagrNetPercent.toFixed(2) }} %</span>
        <span class="pf-kpi-sub tabular-nums">
          Реальная (инфл. {{ props.inflationPercent }}%): {{ props.sim.realCagrNetPercent.toFixed(2) }} %
          <template v-if="props.sim.xirrNetPercent !== null"> · XIRR {{ props.sim.xirrNetPercent.toFixed(2) }} %</template>
        </span>
      </div>

      <div class="pf-kpi-card">
        <span class="pf-kpi-label">Налоги и льготы за горизонт</span>
        <span class="pf-kpi-value tabular-nums">НДФЛ {{ money(props.sim.totalTaxRub) }} ₽</span>
        <span class="pf-kpi-sub tabular-nums">
          Сэкономлено льготами: {{ money(props.sim.taxSavedByExemptionsRub) }} ₽
        </span>
      </div>
    </div>

    <ul v-if="props.sim.warningsRu.length > 0" class="sbx-warnings" aria-label="Налоговые и брокерские примечания">
      <li v-for="w in props.sim.warningsRu" :key="w">{{ w }}</li>
    </ul>

    <div class="sbx-footer-actions">
      <button type="button" class="btn btn-secondary btn-sm" @click="showLedger = !showLedger">
        {{ showLedger ? "Скрыть погодовую ведомость" : "Показать погодовую ведомость (купоны и налоги)" }}
      </button>
      <button type="button" class="btn btn-secondary btn-sm" :disabled="!props.sim.entryPlan"
        :title="props.sim.entryPlan ? 'Открыть график входа по траншам' : 'Выберите режим «Вход в портфель», отличный от «Всё сразу»'"
        @click="entryPlanOpen = true">План входа в портфель</button>
      <button type="button" class="btn btn-primary" :disabled="transferableRows.length === 0 || props.transferBusy"
        @click="confirmOpen = true">
        {{ props.transferBusy ? "Перенос лотов…" : `Перенести в боевой портфель (${transferableRows.length})` }}
      </button>
    </div>

    <div v-if="showLedger" class="table-scroll sbx-ledger-wrap">
      <table class="data-table sbx-table">
        <thead>
          <tr>
            <th>Год</th>
            <th class="num">Купоны БС, ₽</th>
            <th class="num">Купоны ИИС-3, ₽</th>
            <th class="num">Дивиденды, ₽</th>
            <th class="num">Льготы (ЛДВ/217/ИИС), ₽</th>
            <th class="num">НДФЛ, ₽</th>
            <th class="num">Реинвест-пул ФДМ, ₽</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="y in props.sim.yearlyLedger" :key="y.yearIndex">
            <td class="tabular-nums">Год {{ y.yearIndex }}</td>
            <td class="num tabular-nums">{{ money(y.couponsBsRub) }}</td>
            <td class="num tabular-nums">{{ money(y.couponsIisRub) }}</td>
            <td class="num tabular-nums">{{ money(y.dividendsBsRub + y.dividendsIisRub) }}</td>
            <td class="num tabular-nums">{{ money(y.ldvDeductionUsedRub + y.art217ExemptGainRub + y.iisExemptGainRub) }}</td>
            <td class="num tabular-nums">{{ money(y.taxPaidRub) }}</td>
            <td class="num tabular-nums">{{ money(y.reinvestBalanceEndRub) }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <AppModal :open="entryPlanOpen" title="План входа в портфель" @close="entryPlanOpen = false">
      <SandboxEntrySchedulePanel v-if="props.sim.entryPlan" :plan="props.sim.entryPlan"
        :compare="props.entryCompare ?? null" />
      <div class="pf-modal-actions">
        <button type="button" class="btn btn-secondary" @click="entryPlanOpen = false">Закрыть</button>
      </div>
    </AppModal>

    <AppModal :open="confirmOpen" title="Перенос модельных лотов в боевой портфель" @close="confirmOpen = false">
      <p class="pf-section-meta">
        В SQLite-реестр боевого портфеля на дату {{ props.sim.asOfDate }} будут добавлены следующие целые лоты:
      </p>
      <p v-if="deferredWarning" class="sbx-preset-warn">{{ deferredWarning }}</p>
      <ul class="sbx-transfer-list">
        <li v-for="r in transferableRows" :key="r.secid" class="tabular-nums">
          <strong>{{ r.secid }}</strong> ({{ r.account === "iis3" ? "IIS3" : "BROKER" }}) —
          {{ r.initialQuantity ?? r.quantity }} шт. по цене ~{{ unitPrice(props.specs[r.secid]!.cleanPriceRub) }} ₽
        </li>
      </ul>
      <div class="pf-modal-actions">
        <button type="button" class="btn btn-secondary" @click="confirmOpen = false">Отмена</button>
        <button type="button" class="btn btn-primary" @click="confirmTransfer">Подтвердить перенос</button>
      </div>
    </AppModal>
  </div>
</template>
