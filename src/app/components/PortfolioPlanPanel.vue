<script setup lang="ts">
import { computed } from "vue";
import { ASSET_CLASSES } from "@shared/advisor-portfolio";
import type { PlanOrder, PortfolioEvent, RebalancePlan } from "./usePortfolioPlan";

const props = defineProps<{
  plan: RebalancePlan | null;
  events: PortfolioEvent[];
  busy: boolean;
  message: string;
  errorText: string;
}>();
const emit = defineEmits<{ confirm: [] }>();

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
      <template v-if="props.plan">
        <p class="pf-section-meta">
          Триггер: {{ props.plan.trigger }} ·
          Гейты после: {{ props.plan.gatesAfter?.overallStatus ?? "—" }} ·
          План: {{ props.plan.feasible ? "исполним" : "не исполним" }}
        </p>
        <p v-if="props.plan.violations.length" class="form-error" role="alert">
          {{ props.plan.violations.join("; ") }}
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
            :disabled="props.busy || !props.plan.feasible || props.plan.orders.length === 0"
            @click="emit('confirm')">Подтвердить план</button>
        </div>
        <p v-if="props.message" class="pf-section-meta">{{ props.message }}</p>
        <p class="pf-section-meta">{{ props.plan.disclaimerRu }}</p>
      </template>
      <p v-else class="pf-section-meta">Нет активной политики или план не требуется.</p>
    </section>
  </div>
</template>
