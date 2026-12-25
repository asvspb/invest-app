<script setup lang="ts">
import { computed } from "vue";
import { ASSET_CLASSES } from "@shared/advisor-portfolio";
import { formatMacroPassportSummary } from "@shared/macro-passport";
import type { PlanOrder, PortfolioEvent, RebalancePlan } from "./usePortfolioPlan";

const props = defineProps<{
  plan: RebalancePlan | null;
  events: PortfolioEvent[];
  busy: boolean;
  message: string;
  errorText: string;
  cashRub: string;
}>();
const emit = defineEmits<{
  confirm: [];
  recalc: [];
  "update:cashRub": [value: string];
}>();

const SEVERITY_LABEL: Record<PortfolioEvent["severity"], string> = {
  critical: "Критично",
  warning: "Внимание",
  info: "Инфо",
};

const money = (value: number): string => value.toLocaleString("ru-RU", { maximumFractionDigits: 0 });
const classLabel = (id: string): string => {
  const entry = ASSET_CLASSES[id as keyof typeof ASSET_CLASSES];
  return entry?.nameRu ?? id;
};
const sideLabel = (order: PlanOrder): string => (order.side === "sell" ? "Продажа" : "Покупка");
const sideClass = (order: PlanOrder): string => (order.side === "sell" ? "profit-negative" : "profit-positive");
const warnings = (order: PlanOrder): string => order.warnings.join(", ") || "—";

const ordersTotal = computed(() => props.plan?.orders.reduce((sum, order) => sum + order.amountRub, 0) ?? 0);
const taxTotal = computed(() => props.plan?.orders.reduce((sum, order) => sum + order.estimatedTaxRub, 0) ?? 0);
const canConfirm = computed(() => (
  !!props.plan
  && !props.busy
  && props.plan.feasible
  && props.plan.orders.length > 0
  && props.plan.gatesAfter?.overallStatus !== "FAIL"
));
</script>

<template>
  <div class="pf-plan-stack">
    <section class="pf-section">
      <div class="pf-section-head">
        <h3>События</h3>
      </div>
      <p v-if="props.events.length === 0" class="pf-section-meta">Активных событий нет.</p>
      <ul v-else class="portfolio-events">
        <li v-for="(item, index) in props.events" :key="index" :class="`portfolio-event-${item.severity}`">
          <span class="portfolio-event-severity">{{ SEVERITY_LABEL[item.severity] }}</span>
          <strong>{{ item.titleRu }}</strong> — {{ item.detailRu }}
          <span class="portfolio-event-date tabular-nums">{{ item.date }}</span>
        </li>
      </ul>
    </section>

    <section class="pf-section">
      <div class="pf-section-head">
        <h3>План ребалансировки</h3>
      </div>
      <p v-if="props.errorText" class="form-error" role="alert">{{ props.errorText }}</p>
      <div class="pf-plan-cash">
        <label for="pf-cash-rub">Свободный кэш для пополнения, ₽</label>
        <input id="pf-cash-rub" type="number" min="0" step="1000" class="form-control"
          :value="props.cashRub"
          @input="emit('update:cashRub', ($event.target as HTMLInputElement).value)"
          @keyup.enter="emit('recalc')">
        <button type="button" class="btn btn-secondary btn-sm" @click="emit('recalc')">Пересчитать</button>
      </div>
      <template v-if="props.plan">
        <p class="pf-section-meta">
          Триггер: {{ props.plan.trigger }} ·
          Гейты после: {{ props.plan.gatesAfter?.overallStatus ?? "—" }} ·
          План: {{ props.plan.feasible ? "исполним" : "не исполним" }}
        </p>
        <p v-if="props.plan.residualCashRub > 1" class="pf-section-meta">
          Остаток кэша после сделок: {{ money(props.plan.residualCashRub) }} ₽ (учтён в money_market)
        </p>
        <p v-if="props.plan.violations.length" class="form-error" role="alert">
          {{ props.plan.violations.join("; ") }}
        </p>
        <div v-if="props.plan.macroPassport" class="pf-plan-macro">
          <span class="pf-plan-macro-text">{{ formatMacroPassportSummary(props.plan.macroPassport) }}</span>
        </div>
        <p v-if="props.plan.macroPassport && props.plan.macroPassportNoteRu" class="pf-section-meta">
          {{ props.plan.macroPassportNoteRu }}
        </p>
        <div class="table-scroll">
          <table class="pf-table">
            <thead>
              <tr><th>Сторона</th><th class="pf-col-left">Класс</th><th>Кол-во</th><th>Сумма, ₽</th><th>Налог, ₽</th><th class="pf-col-left">Флаги</th></tr>
            </thead>
            <tbody>
              <tr v-for="(order, index) in props.plan.orders" :key="index">
                <td :class="sideClass(order)">{{ sideLabel(order) }}</td>
                <td class="pf-col-left">{{ classLabel(order.assetClass) }}</td>
                <td class="tabular-nums">{{ order.quantity > 0 ? order.quantity : "—" }}</td>
                <td class="tabular-nums">{{ money(order.amountRub) }}</td>
                <td class="tabular-nums">{{ money(order.estimatedTaxRub) }}</td>
                <td class="pf-col-left">{{ warnings(order) }}</td>
              </tr>
            </tbody>
            <tfoot>
              <tr>
                <td class="pf-col-left">Итого</td>
                <td>{{ props.plan.orders.length }} ордеров</td>
                <td></td>
                <td class="tabular-nums">{{ money(ordersTotal) }}</td>
                <td class="tabular-nums">{{ money(taxTotal) }}</td>
                <td></td>
              </tr>
            </tfoot>
          </table>
        </div>
        <div class="pf-plan-actions">
          <button type="button" class="btn btn-primary"
            :disabled="!canConfirm"
            @click="emit('confirm')">Подтвердить план</button>
        </div>
        <p v-if="props.message" class="pf-section-meta">{{ props.message }}</p>
        <p class="pf-section-meta">{{ props.plan.disclaimerRu }}</p>
      </template>
      <p v-else class="pf-section-meta">Нет активной политики или план не требуется.</p>
    </section>
  </div>
</template>
