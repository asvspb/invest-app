<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { formatDecimal, formatInputNumber, formatNumber, parseFormattedNumber } from "@shared/format";
import { calculateRetailMetrics } from "@shared/retail-metrics";
import { calculateRetailTax, type NpdClientType } from "@shared/retail-tax";
import type { RetailMetrics, RetailTaxRegime, RetailTaxResult } from "@shared/types";

const DEBOUNCE_MS = 150;

interface RetailView {
  metrics: RetailMetrics;
  tax: RetailTaxResult;
  revenue: number;
  cost: number;
  expenses: number;
}

const revenue = ref("0");
const cost = ref("0");
const expenses = ref("0");
const period = ref("1");
const regime = ref<RetailTaxRegime>("osno");
const npdType = ref<NpdClientType>("individual");

const error = ref("");
const view = ref<RetailView | null>(null);

/** Templates cannot mutate a ref passed as an argument, so the handler returns the new value. */
function onDigits(event: Event): string {
  const input = event.target as HTMLInputElement;
  formatInputNumber(input);
  return input.value;
}

function onDigitsBlur(event: Event): string {
  const input = event.target as HTMLInputElement;
  return input.value === "" ? "0" : input.value;
}

function computeRetail(): RetailView | null {
  const revenueValue = parseFormattedNumber(revenue.value);
  const costValue = parseFormattedNumber(cost.value);
  const expensesValue = parseFormattedNumber(expenses.value);
  const periodValue = parseInt(period.value, 10) || 0;
  const invalid = revenue.value.trim() === "" || isNaN(revenueValue) || revenueValue < 0
    || cost.value.trim() === "" || isNaN(costValue) || costValue < 0
    || expenses.value.trim() === "" || isNaN(expensesValue) || expensesValue < 0
    || isNaN(periodValue) || periodValue <= 0;
  if (invalid) return null;
  return {
    metrics: calculateRetailMetrics(revenueValue, costValue, expensesValue, periodValue),
    tax: calculateRetailTax(regime.value, revenueValue, costValue, expensesValue, npdType.value),
    revenue: revenueValue,
    cost: costValue,
    expenses: expensesValue,
  };
}

/** Тихий автопересчёт: невалидные поля в процессе набора не мигают красной ошибкой. */
function recalculateSilent(): void {
  const next = computeRetail();
  view.value = next;
  if (next !== null) error.value = "";
}

function calculate(): void {
  error.value = "";
  view.value = null;
  const revenueEmpty = revenue.value.trim() === "";
  const costEmpty = cost.value.trim() === "";
  const expensesEmpty = expenses.value.trim() === "";
  const revenueValue = parseFormattedNumber(revenue.value);
  const costValue = parseFormattedNumber(cost.value);
  const expensesValue = parseFormattedNumber(expenses.value);
  const periodValue = parseInt(period.value, 10) || 0;

  if (revenueEmpty || isNaN(revenueValue) || revenueValue < 0) {
    error.value = "Введите корректную выручку";
    return;
  }
  if (costEmpty || isNaN(costValue) || costValue < 0) {
    error.value = "Введите корректную себестоимость";
    return;
  }
  if (expensesEmpty || isNaN(expensesValue) || expensesValue < 0) {
    error.value = "Введите корректные расходы";
    return;
  }
  if (isNaN(periodValue) || periodValue <= 0) {
    error.value = "Введите корректный период";
    return;
  }
  recalculateSilent();
}

function clear(): void {
  revenue.value = "0";
  cost.value = "0";
  expenses.value = "0";
  period.value = "1";
  regime.value = "osno";
  npdType.value = "individual";
  error.value = "";
  view.value = null;
}

let debounceTimer: ReturnType<typeof setTimeout> | null = null;
onMounted(() => {
  watch([revenue, cost, expenses, period, regime, npdType], () => {
    if (debounceTimer !== null) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(recalculateSilent, DEBOUNCE_MS);
  });
});
onUnmounted(() => {
  if (debounceTimer !== null) clearTimeout(debounceTimer);
});

const money = (value: number | undefined): string => formatNumber(value ?? 0) + " ₽";
const pct = (value: number | undefined): string => formatDecimal(value ?? 0) + " %";
const netProfit = computed(() =>
  view.value ? view.value.metrics.profit - view.value.tax.taxAmount : 0);

const detailRows = computed(() => {
  const v = view.value;
  if (!v) return [];
  return [
    { term: "Выручка", value: money(v.revenue) },
    { term: "Себестоимость", value: money(v.cost) },
    { term: "Расходы", value: money(v.expenses) },
    { term: "Прибыль до налога", value: money(v.metrics.profit) },
    { term: "Налоговая база", value: money(v.tax.taxableIncome) },
    { term: "Эффективная ставка", value: pct(v.tax.effectiveRatePct) },
    { term: `Налог (${v.tax.note})`, value: money(v.tax.taxAmount), strong: true },
    { term: "ИТОГО на руках (после налога)", value: money(netProfit.value), strong: true },
  ];
});
</script>

<template>
  <div class="calculator-container">
    <h2 class="calculator-title">Ретейл калькулятор</h2>
    <div class="calc-layout">
      <div class="calc-form">
        <div class="invest-retail">
          <form @submit.prevent>
            <div class="form-group">
              <label for="retail-revenue">Выручка</label>
              <div class="input-unit" data-unit="₽">
                <input id="retail-revenue" type="text" class="form-control" inputmode="numeric"
                  :value="revenue" @input="revenue = onDigits($event)"
                  @blur="revenue = onDigitsBlur($event)">
              </div>
            </div>

            <div class="form-group">
              <label for="retail-cost-price">Себестоимость</label>
              <div class="input-unit" data-unit="₽">
                <input id="retail-cost-price" type="text" class="form-control" inputmode="numeric"
                  :value="cost" @input="cost = onDigits($event)" @blur="cost = onDigitsBlur($event)">
              </div>
            </div>

            <div class="form-group">
              <label for="retail-expenses">Расходы</label>
              <div class="input-unit" data-unit="₽">
                <input id="retail-expenses" type="text" class="form-control" inputmode="numeric"
                  :value="expenses" @input="expenses = onDigits($event)"
                  @blur="expenses = onDigitsBlur($event)">
              </div>
              <small class="field-hint">Аренда, реклама, логистика и т.д.</small>
            </div>

            <div class="form-group">
              <label for="retail-regime">Режим налогообложения</label>
              <select id="retail-regime" class="form-control form-select" v-model="regime">
                <option value="osno">ОСНО (НДФЛ 13%/15%)</option>
                <option value="usn-income">УСН «доходы» 6%</option>
                <option value="usn-dr">УСН «доходы−расходы» 15%</option>
                <option value="npd">Самозанятость (НПД)</option>
              </select>
            </div>

            <div class="form-group" v-if="regime === 'npd'">
              <label for="retail-npd-client">Кому продаёте (для НПД)</label>
              <select id="retail-npd-client" class="form-control form-select" v-model="npdType">
                <option value="individual">Физлицам — 4%</option>
                <option value="business">Юрлицам и ИП — 6%</option>
              </select>
            </div>

            <div class="form-group">
              <label for="retail-period">Период</label>
              <div class="input-unit" data-unit="мес">
                <input id="retail-period" type="number" class="form-control" min="1" v-model="period">
              </div>
            </div>

            <div class="button-group">
              <button type="button" class="btn btn-primary" @click="calculate">Рассчитать</button>
              <button type="button" class="btn btn-secondary" @click="clear">Очистить</button>
            </div>
          </form>
        </div>
      </div>

      <div class="calc-result">
        <div class="result">
          <p v-if="error" class="form-error" role="alert">{{ error }}</p>

          <div v-if="view" class="calc-hero">
            <span class="calc-hero-label">Чистая прибыль</span>
            <span class="calc-hero-value"
              :class="netProfit >= 0 ? 'profit-positive' : 'profit-negative'">
              {{ money(netProfit) }}
            </span>
            <div class="calc-hero-metrics">
              <div class="calc-hero-metric">
                <span class="calc-hero-metric-label">Маржинальность</span>
                <span class="calc-hero-metric-value">{{ pct(view.metrics.margin) }}</span>
              </div>
              <div class="calc-hero-metric">
                <span class="calc-hero-metric-label">Рентабельность (ROI)</span>
                <span class="calc-hero-metric-value">{{ pct(view.metrics.roi) }}</span>
              </div>
              <div class="calc-hero-metric">
                <span class="calc-hero-metric-label">Налог</span>
                <span class="calc-hero-metric-value">{{ money(view.tax.taxAmount) }}</span>
              </div>
            </div>
          </div>

          <div v-else-if="!error" class="empty-state">
            <span class="empty-state-title">Расчёт ещё не выполнен</span>
            Заполните параметры слева, чтобы увидеть расчёт.
          </div>

          <template v-if="view">
            <dl class="calc-kv-list">
              <div v-for="row in detailRows" :key="row.term" class="calc-kv-row"
                :class="{ 'calc-kv-strong': row.strong }">
                <dt>{{ row.term }}</dt>
                <dd :class="row.strong ? 'profit-positive' : ''">{{ row.value }}</dd>
              </div>
            </dl>
            <p class="field-hint">Наценка: {{ pct(view.metrics.markup) }} ·
              Годовая доходность: {{ pct(view.metrics.yearlyYield) }}</p>
          </template>
        </div>
      </div>
    </div>
  </div>
</template>
