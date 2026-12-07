<script setup lang="ts">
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

const money = (value: number): string => value.toLocaleString("ru-RU", { maximumFractionDigits: 0 });
const classLabel = (id: string): string => {
  const entry = ASSET_CLASSES[id as keyof typeof ASSET_CLASSES];
  return entry?.nameRu ?? id;
};
const warnings = (order: PlanOrder): string => order.warnings.join(", ") || "—";
</script>

<template>
  <div class="result">
    <h3 class="tax-title">События</h3>
    <p v-if="props.events.length === 0" class="field-hint">Активных событий нет.</p>
    <ul class="portfolio-events">
      <li v-for="(item, index) in props.events" :key="index" :class="`portfolio-event-${item.severity}`">
        <strong>{{ item.titleRu }}</strong> — {{ item.detailRu }}
        <span class="field-hint">{{ item.date }}</span>
      </li>
    </ul>
  </div>

  <div class="result">
    <h3 class="tax-title">План ребалансировки</h3>
    <p v-if="props.errorText" class="adv-error">{{ props.errorText }}</p>
    <template v-if="props.plan">
      <p class="field-hint">
        Триггер: {{ props.plan.trigger }}; гейты после: {{ props.plan.gatesAfter?.overallStatus }} ;
        план {{ props.plan.feasible ? "исполним" : "не исполним" }}
      </p>
      <p v-if="props.plan.violations.length" class="adv-error">
        {{ props.plan.violations.join("; ") }}
      </p>
    <div class="table-scroll">
      <table class="gates-table">
        <thead>
          <tr><th>Сторона</th><th>Класс</th><th>Кол-во</th><th>Сумма, ₽</th><th>Налог, ₽</th><th>Флаги</th></tr>
        </thead>
        <tbody>
          <tr v-for="(order, index) in props.plan.orders" :key="index">
            <td>{{ order.side === "sell" ? "продажа" : "покупка" }}</td>
            <td>{{ classLabel(order.assetClass) }}</td>
            <td>{{ order.quantity > 0 ? order.quantity : "—" }}</td>
            <td>{{ money(order.amountRub) }}</td>
            <td>{{ money(order.estimatedTaxRub) }}</td>
            <td>{{ warnings(order) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
      <button type="button" class="btn btn-primary"
        :disabled="props.busy || !props.plan.feasible || props.plan.orders.length === 0"
        @click="emit('confirm')">Подтвердить план</button>
      <p v-if="props.message" class="field-hint">{{ props.message }}</p>
      <p class="field-hint">{{ props.plan.disclaimerRu }}</p>
    </template>
    <p v-else class="field-hint">Нет активной политики или план не требуется.</p>
  </div>
</template>
